import AgentbookKit
import AppKit
import Foundation

/// The hubs this Mac is paired with (the first is the one in use), and what waits on you there: the menu's list, from
/// the hub's GET /api/phones/waiting, looked at every 15 seconds, as the menu opens, and as a notification comes.
@MainActor
final class Model {
    static let shared = Model()

    let store = HubStore.mac
    private(set) var hubs: [Hub] = []
    var hub: Hub? { hubs.first }
    /// What waits, newest first.
    private(set) var waiting: [Note] = []
    private(set) var badge = 0
    /// The hub turned the sign-in down: Touch ID signs in again (Sign In in the menu, or the page).
    private(set) var signedOut = false
    /// Out of reach, and why, as things are now.
    var away: String? { failed.flatMap { e in e is URLError ? hub.map { Servers.shared.away($0) } : e.localizedDescription } }
    /// What came of the last look, when it wasn't the list.
    private var failed: (any Error)?
    /// How many looks in a row got no answer.
    private var missed = 0
    var changed: (() -> Void)?
    private var timer: Timer?
    /// Your theme on the hub (agentbook's themes: plugin/shared/themes.ts), for the menu bar and Dock icons. Kept for the
    /// next launch.
    private(set) var theme = UserDefaults.standard.string(forKey: "theme") ?? "cutout"

    /// From the hub's list, and from the page as you change the theme there.
    func use(theme: String?) {
        guard let theme, !theme.isEmpty, theme != self.theme else { return }
        self.theme = theme
        UserDefaults.standard.set(theme, forKey: "theme")
        Self.dock(theme)
        changed?()
    }

    /// The Dock shows the theme's icon, the iPhone app's in a Mac's shape (scripts/mac-icons.ts in agentbook), while a
    /// window puts agentbook there.
    static func dock(_ theme: String) {
        NSApp.applicationIconImage = NSImage(named: "dock-\(theme)") ?? NSImage(named: "dock-cutout")
    }

    private init() {
        hubs = store.hubs
        #if DEBUG
        if Self.sample { sampleUp() }
        #endif
    }

    #if DEBUG
    /// For a screenshot (AGENTBOOK_MAC_SAMPLE=1): a hub that isn't there, with three made-up things waiting, in the
    /// theme AGENTBOOK_MAC_THEME names. AGENTBOOK_MAC_SAMPLE=open opens the menu too, after 12 seconds.
    static let sample = ["1", "open"].contains(ProcessInfo.processInfo.environment["AGENTBOOK_MAC_SAMPLE"])
    private func sampleUp() {
        hubs = [Hub(id: UUID(), url: URL(string: "http://localhost:4310")!, name: "brick", user: "", phone: "", key: "", session: "", expires: "", secret: Data())]
        let now = ISO8601DateFormatter().string(from: .now)
        let notes: [[String: Any]] = [
            ["v": 1, "kind": "question", "key": "q1", "title": "Merge the Mac app?", "subtitle": "Claude conure 4", "body": "Tests pass on brick.", "hash": "/", "at": now, "question": ["id": "q1", "options": [["value": "yes", "label": "Merge"], ["value": "no", "label": "Not yet"]]]],
            ["v": 1, "kind": "needs", "key": "n1", "title": "Build the setup wizard", "subtitle": "Claude abclaude 37", "body": "Wants to run npm install", "hash": "/", "at": now],
            ["v": 1, "kind": "news", "key": "w1", "title": "Opened PR #1290", "subtitle": "Claude sunbird 5", "hash": "/", "at": now],
        ]
        waiting = notes.compactMap { try? JSONDecoder().decode(Note.self, from: JSONSerialization.data(withJSONObject: $0)) }
        badge = 2
        if let t = ProcessInfo.processInfo.environment["AGENTBOOK_MAC_THEME"] { theme = t }
        if ProcessInfo.processInfo.environment["AGENTBOOK_MAC_SAMPLE"] == "open" {
            Timer.scheduledTimer(withTimeInterval: 12, repeats: false) { _ in MainActor.assumeIsolated { MenuBar.shared.open() } }
        }
    }
    #endif

    func start() {
        timer = Timer.scheduledTimer(withTimeInterval: 15, repeats: true) { _ in Task { @MainActor in await Model.shared.look() } }
        NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.didWakeNotification, object: nil, queue: .main) { _ in Task { @MainActor in await Model.shared.look() } }
        Task { await look() }
    }

    func look() async {
        #if DEBUG
        if Self.sample { return changed?() ?? () }
        #endif
        Task { await move() }
        guard let hub else {
            waiting = []
            badge = 0
            return changed?() ?? ()
        }
        do {
            let a = try await HubClient(hub).get("/api/phones/waiting")
            // Another server was picked meanwhile.
            guard hub.id == self.hub?.id else { return }
            // It answers: what was out of reach loads.
            missed = 0
            PageWindow.answered(hub)
            if Servers.shared.server(hub)?.here ?? false { own = hub.id.uuidString }
            if a.status == 401 {
                signedOut = true
            } else if a.ok {
                signedOut = false
                failed = nil
                badge = a.json["badge"]?.int ?? 0
                use(theme: a.json["theme"]?.string)
                waiting = (a.json["waiting"]?.array ?? []).compactMap(Self.note)
                Notifier.shared.saw(waiting, badge: badge, from: hub)
            } else {
                failed = Trouble(a.error)
            }
        } catch {
            guard hub.id == self.hub?.id else { return }
            failed = error
            missed += 1
            // This Mac's page is at localhost all the same when its other address doesn't answer (Tailscale is off, or the
            // phone's address is). With a page on screen, not the first time: it can be back in a moment.
            if isHere(hub), missed > 1 || !PageWindow.shows, await move(hub, to: Runtime.shared.localPage) { return await look() }
        }
        changed?()
    }

    /// One of the list as a notification has it (PhoneNote, v 1).
    private static func note(_ j: JSON) -> Note? {
        guard case .object(var o) = j else { return nil }
        o["v"] = .number("1")
        return try? JSONDecoder().decode(Note.self, from: Data(JSON.object(o).canonical.utf8))
    }

    // MARK: Hubs

    /// This Mac's own hub, by its id: it can be at an address this Mac's agentbook doesn't have any more.
    private var own = UserDefaults.standard.string(forKey: "own") { didSet { if own != oldValue { UserDefaults.standard.set(own, forKey: "own") } } }
    func isHere(_ hub: Hub) -> Bool { hub.site.host == "localhost" || hub.id.uuidString == own }

    private var moving = false
    /// A machine of yours with agentbook 0.8.2 or earlier takes only what's signed at one address of a page. So this Mac's
    /// hub goes on from localhost at the address you use once its agentbook has one (Runtime.page), and at your phone's
    /// once one of them takes what's signed there. Not while one takes what's signed at localhost, as each does from 0.8.3.
    private func move() async {
        guard let was = hub, was.site.host == "localhost", let to = [Runtime.shared.page, Runtime.shared.phonePage].compactMap({ $0 }).first(where: { $0.scheme == "https" }) else { return }
        guard let a = try? await HubClient(was).get("/api/passkeys"), a.ok, let machines = a.json["machines"]?.array else { return }
        let signed = machines.compactMap { $0["origin"]?.string }
        guard !signed.contains(was.site.origin), to == Runtime.shared.page || signed.contains(where: { $0 == Site(to)?.origin }) else { return }
        _ = await move(was, to: to)
    }

    /// `was` goes on at another of its addresses. The Mac's key and sign-in are the same at each, and an address taking the
    /// sign-in says the hub there is this one. Its pages load again there, so not while that would lose something.
    private func move(_ was: Hub, to page: URL?) async -> Bool {
        guard !moving, let site = page.flatMap(Site.init), site != was.site, let url = URL(string: site.origin) else { return false }
        moving = true
        defer { moving = false }
        var moved = was
        moved.url = url
        guard let a = try? await HubClient(moved).get("/api/passkeys"), a.ok, await !PageWindow.busy(), hub == was else { return false }
        do {
            try store.save(moved)
            // The key it signed for a while was signed at the address before.
            try store.endSession(moved)
        } catch { return false }
        hubs = store.hubs
        missed = 0
        PageWindow.reload(moved)
        return true
    }

    /// This Mac was added to `hub`, which is the one in use from now on.
    func added(_ hub: Hub) {
        let was = self.hub
        do {
            try store.save(hub, first: true)
            // Added there again: the one from before goes.
            for old in store.hubs where old.id != hub.id && (old.site == hub.site || isHere(old) && isHere(hub)) {
                try? store.remove(old.id)
                PageWindow.dropData(old)
            }
            hubs = store.hubs
            AddMac.shared.close()
            Notifier.shared.ask()
            switched(from: was)
            PageWindow.last.show(hub, at: nil)
        } catch {
            alert(error.localizedDescription)
        }
    }

    func use(_ hub: Hub) {
        guard hub.id != self.hub?.id else { return }
        let was = self.hub
        try? store.save(hub, first: true)
        hubs = store.hubs
        Notifier.shared.refresh(force: true)
        switched(from: was)
    }

    /// The hub in use is another than it was: the windows follow, and what waits is asked for there.
    private func switched(from was: Hub?) {
        guard let hub else { return }
        (waiting, badge, signedOut, failed) = ([], 0, false, nil)
        changed?()
        if let was {
            // Notifications come from the hub in use: each hub has every thread, so two would tell of each twice.
            Task { try? await HubClient(was).setPush(token: nil, environment: "", topic: "", secret: was.secret) }
            PageWindow.reload(hub, same: Servers.shared.same(was, hub))
        }
        Task { await look() }
    }

    /// What a notification names: at the server in use, when that has it too.
    func open(_ hash: String?, from hub: Hub) {
        if let now = self.hub, now.id != hub.id, !Servers.shared.same(now, hub) { use(hub) }
        PageWindow.last.show(self.hub ?? hub, at: hash)
    }

    /// The one in use, off this Mac, its key too: the next one signed in to, if there is one, is picked. The hub keeps the
    /// Mac in its list until it's removed there.
    func signOut(of hub: Hub) {
        if let next = hubs.first(where: { $0.id != hub.id }) {
            use(next)
            try? store.remove(hub.id)
            hubs = store.hubs
            return PageWindow.dropData(hub)
        }
        Task { try? await HubClient(hub).setPush(token: nil, environment: "", topic: "", secret: hub.secret) }
        try? store.remove(hub.id)
        hubs = store.hubs
        PageWindow.forget(hub)
        (waiting, badge, signedOut, failed) = ([], 0, false, nil)
        Notifier.shared.refresh(force: true)
        PageWindow.last.open()
        Task { await look() }
    }

    /// Touch ID, and a new sign-in at the hub.
    func signIn(_ hub: Hub) async throws -> Hub {
        let fresh = try await HubClient.signIn(hub, passkey: store.passkey(hub))
        try store.save(fresh)
        hubs = store.hubs
        signedOut = false
        Notifier.shared.refresh(force: true)
        Task { await look() }
        return fresh
    }

    func signIn() {
        guard let hub else { return }
        Task {
            do { PageWindow.reload(try await signIn(hub)) } catch { alert(error.localizedDescription) }
        }
    }

    /// An answer, or words for a thread, from a notification, the menu or the composer. Touch ID when it takes one:
    /// you're at this Mac. `asked`: the hub whose notification is answered. The answer goes there, or to the one in use
    /// when both have the same threads (as in `open`): `asked` can be asleep by now.
    func send(_ said: HubStore.Said, asked: Hub? = nil) async throws {
        guard let now = hub else { throw Trouble("This Mac isn't paired with a hub.") }
        let hub = asked.map { Servers.shared.same(now, $0) ? now : $0 } ?? now
        try await store.send(said, hub: hub, ask: true)
        Task { await look() }
    }

    func alert(_ text: String) {
        let a = NSAlert()
        a.messageText = text
        NSApp.activate()
        a.runModal()
    }
}
