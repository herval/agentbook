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
    /// Out of reach, and why.
    private(set) var away: String?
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
        guard let hub else {
            waiting = []
            badge = 0
            return changed?() ?? ()
        }
        do {
            let a = try await HubClient(hub).get("/api/phones/waiting")
            if a.status == 401 {
                signedOut = true
            } else if a.ok {
                signedOut = false
                away = nil
                badge = a.json["badge"]?.int ?? 0
                use(theme: a.json["theme"]?.string)
                waiting = (a.json["waiting"]?.array ?? []).compactMap(Self.note)
                Notifier.shared.saw(waiting, badge: badge, from: hub)
            } else {
                away = a.error
            }
        } catch {
            away = (error as? URLError).map { _ in "\(hub.site.host) is out of reach." } ?? error.localizedDescription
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

    func added(_ hub: Hub) {
        do {
            try store.save(hub, first: true)
            hubs = store.hubs
            signedOut = false
            AddMac.shared.close()
            Notifier.shared.ask()
            PageWindow.shared.show(hub, at: nil)
            Task { await look() }
        } catch {
            alert(error.localizedDescription)
        }
    }

    func use(_ hub: Hub) {
        guard hub.id != self.hub?.id else { return }
        let was = self.hub
        try? store.save(hub, first: true)
        hubs = store.hubs
        // Notifications come from the hub in use: each hub has every thread, so two would tell of each twice.
        if let was { Task { try? await HubClient(was).setPush(token: nil, environment: "", topic: "", secret: was.secret) } }
        Notifier.shared.refresh(force: true)
        PageWindow.shared.reload(hub)
        Task { await look() }
    }

    /// Off this Mac. The hub keeps the Mac in its list until it's removed there.
    func remove(_ hub: Hub) {
        Task { try? await HubClient(hub).setPush(token: nil, environment: "", topic: "", secret: hub.secret) }
        try? store.remove(hub.id)
        PageWindow.shared.forget(hub)
        hubs = store.hubs
        Notifier.shared.refresh(force: true)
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
            do { PageWindow.shared.reload(try await signIn(hub)) } catch { alert(error.localizedDescription) }
        }
    }

    /// An answer, or words for a thread, from a notification, the menu or the composer. Touch ID when it takes one:
    /// you're at this Mac.
    func send(_ said: HubStore.Said) async throws {
        guard let hub else { throw Trouble("This Mac isn't paired with a hub.") }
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
