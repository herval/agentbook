import AgentbookKit
import AppKit
import UserNotifications

/// Notifications, as the iPhone app has them: what an agent asks, with its buttons, a thread that stopped on you, the
/// bell's news. From Apple (APNs, sealed for this Mac, opened by the notification extension) when the app is signed
/// with the team's profile; else made here from the hub's list the menu looks at (Model.look), which needs no Apple.
/// Not held back while you're at a browser: a Mac is where you are (server/phone-push.ts in agentbook).
@MainActor
final class Notifier: NSObject, UNUserNotificationCenterDelegate {
    static let shared = Notifier()
    private let center = UNUserNotificationCenter.current()
    private var told = ""
    /// Apple's, for this install.
    private(set) var token: String?
    /// Apple's pushes come: the hub took the token.
    private(set) var pushes = false
    /// Made here from the list: what's up, by key, and when this started (what waited before isn't news).
    private var shown = Set<String>()
    private let since = Date.now.addingTimeInterval(-60)

    func start() {
        center.delegate = self
        if Model.shared.hub != nil { ask() }
    }

    /// Once there's a hub to hear from, not before.
    func ask() {
        #if DEBUG
        if Model.sample { return }
        #endif
        Task {
            _ = try? await center.requestAuthorization(options: [.alert, .sound, .badge])
            refresh(force: true)
        }
    }

    func refresh(force: Bool = false) {
        if force { told = "" }
        NSApp.registerForRemoteNotifications()
        tellHub()
    }

    func registered(_ token: String) {
        self.token = token
        tellHub()
    }

    /// No push for a build signed to run here alone: the list's own, then.
    func failed(_ error: any Error) {
        token = nil
        pushes = false
        print("agentbook: no notifications from Apple (\(error.localizedDescription)): made from the hub's list")
    }

    private func tellHub() {
        Task {
            let on = [.authorized, .provisional].contains(await center.notificationSettings().authorizationStatus)
            guard let hub = Model.shared.hub, let token else { return }
            let say = "\(hub.id)|\(hub.session)|\(on ? token : "off")"
            guard say != told else { return }
            #if DEBUG
            let environment = "sandbox"
            #else
            let environment = "production"
            #endif
            do {
                try await HubClient(hub).setPush(token: on ? token : nil, environment: environment, topic: Bundle.main.bundleIdentifier!, secret: hub.secret)
                told = say
                pushes = on
            } catch {
                pushes = false
                print("agentbook: notifications not set up: \(error.localizedDescription)")
            }
        }
    }

    func settings() {
        Task {
            if await center.notificationSettings().authorizationStatus == .notDetermined { return ask() }
            NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.Notifications-Settings.extension?id=\(Bundle.main.bundleIdentifier!)")!)
        }
    }

    func badge(_ n: Int) {
        NSApp.dockTile.badgeLabel = n > 0 ? String(n) : nil
        MenuBar.shared.update()
    }

    // MARK: Made from the list

    /// What the hub's list says waits now. Without Apple's pushes: what's new is shown, what's gone is taken down.
    func saw(_ waiting: [Note], badge n: Int, from hub: Hub) {
        badge(n)
        guard !pushes else { return }
        let keys = Set(waiting.map(\.key))
        for note in waiting where !shown.contains(note.key) {
            shown.insert(note.key)
            if (Date(iso: note.at) ?? .distantPast) > since { Task { await show(note, from: hub) } }
        }
        let gone = shown.subtracting(keys)
        shown.subtract(gone)
        if !gone.isEmpty { Task { await clear(gone, badge: nil) } }
    }

    private func show(_ note: Note, from hub: Hub) async {
        let c = UNMutableNotificationContent()
        c.sound = .default
        if let category = NoteContent.fill(c, note, hub: hub, canAnswer: Model.shared.store.canAnswer(hub)) { await NoteContent.register(category) }
        try? await center.add(UNNotificationRequest(identifier: note.key, content: c, trigger: nil))
    }

    func clear(_ keys: Set<String>, badge n: Int?) async {
        let up = await center.deliveredNotifications()
        let hubs = Model.shared.store.hubs
        center.removeDeliveredNotifications(withIdentifiers: up.filter { NoteContent.read($0.request.content.userInfo, hubs: hubs).map { keys.contains($0.note.key) } ?? false }.map(\.request.identifier))
        if let n { badge(n) }
    }

    /// A quiet push: what was seen to elsewhere, to take down here.
    func pushed(_ info: [AnyHashable: Any]) {
        guard let (_, note) = Note.open(info, hubs: Model.shared.store.hubs) else { return }
        if note.kind == .clear { Task { await clear(Set(note.keys ?? []), badge: note.badge) } }
        Task { await Model.shared.look() }
    }

    // MARK: UNUserNotificationCenterDelegate

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent n: UNNotification, withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void) {
        nonisolated(unsafe) let (n, done) = (n, done)
        Task { @MainActor in done(await present(n)) }
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive r: UNNotificationResponse, withCompletionHandler done: @escaping () -> Void) {
        nonisolated(unsafe) let (r, done) = (r, done)
        Task { @MainActor in
            await received(r)
            done()
        }
    }

    /// Shown, unless the page is in front at that thread.
    private func present(_ n: UNNotification) async -> UNNotificationPresentationOptions {
        let info = n.request.content.userInfo
        if info["note"] == nil, let (hub, note) = Note.open(info, hubs: Model.shared.store.hubs) {
            // Still sealed: shown again, opened.
            await show(note, from: hub)
            return []
        }
        Task { await Model.shared.look() }
        if let read = NoteContent.read(info), let hash = read.note.hash, read.hub == Model.shared.hub?.id, PageWindow.shared.isKey, PageWindow.shared.showing.hasPrefix(hash) { return [] }
        return [.banner, .list, .sound]
    }

    private func received(_ r: UNNotificationResponse) async {
        let model = Model.shared
        guard let (id, note) = NoteContent.read(r.notification.request.content.userInfo, hubs: model.store.hubs) else { return }
        let text = (r as? UNTextInputNotificationResponse)?.userText
        guard let said = NoteContent.said(r.actionIdentifier, text: text, note: note) else {
            if r.actionIdentifier == NoteContent.openAction, let hub = model.hubs.first(where: { $0.id == id }) { PageWindow.shared.show(hub, at: note.hash ?? "/") }
            return
        }
        do {
            try await model.send(said)
            await clear([note.key], badge: nil)
        } catch {
            model.alert("Not sent: \(error.localizedDescription)")
        }
    }
}
