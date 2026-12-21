import AgentbookKit
import UserNotifications

/// A push says only "agentbook: New activity". What it's about is sealed for this Mac: this opens it and puts it in,
/// with its buttons, as the iPhone app's extension does. One that doesn't open stays as it came.
final class NotificationService: UNNotificationServiceExtension {
    private struct Box: @unchecked Sendable {
        var content: UNMutableNotificationContent
        var done: (UNNotificationContent) -> Void
        var category: UNNotificationCategory?
    }
    private var box: Box?

    override func didReceive(_ request: UNNotificationRequest, withContentHandler done: @escaping (UNNotificationContent) -> Void) {
        let content = request.content.mutableCopy() as! UNMutableNotificationContent
        box = Box(content: content, done: done)
        let store = HubStore.mac
        guard let (hub, note) = Note.open(content.userInfo, hubs: store.hubs) else { return done(content) }
        guard let category = NoteContent.fill(content, note, hub: hub, canAnswer: store.canAnswer(hub)) else { return done(content) }
        let ready = Box(content: content, done: done, category: category)
        Task { [ready] in
            if let c = ready.category { await NoteContent.register(c) }
            ready.done(ready.content)
        }
    }

    override func serviceExtensionTimeWillExpire() {
        if let box { box.done(box.content) }
    }
}
