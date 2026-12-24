import AgentbookKit
import AppKit
import UserNotifications

/// agentbook for Mac (docs/mac.md in agentbook): agentbook itself, which it carries and keeps running, and in the
/// menu bar what waits on you there, with notifications, the page in a window and a shortcut for a message.
@main
@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    static let delegate = AppDelegate()

    static func main() {
        let app = NSApplication.shared
        app.delegate = delegate
        app.setActivationPolicy(.accessory)
        app.run()
    }

    /// Opened as you log in (Open at Login in the menu), as the Apple event that opened it says.
    private var atLogin = false

    func applicationWillFinishLaunching(_: Notification) {
        let e = NSAppleEventManager.shared().currentAppleEvent
        atLogin = e?.eventID == kAEOpenApplication && e?.paramDescriptor(forKeyword: keyAEPropData)?.enumCodeValue == keyAELaunchedAsLogInItem
    }

    func applicationDidFinishLaunching(_: Notification) {
        Runtime.shared.changed = {
            MenuBar.shared.update()
            Task {
                // With no server in use yet, your machines first: a window doesn't show this Mac's page on the way to a
                // list of them.
                if Model.shared.hub == nil { await Servers.shared.refresh() } else { Task { await Servers.shared.refresh() } }
                PageWindow.follow()
                await Model.shared.look()
            }
        }
        Model.shared.changed = { MenuBar.shared.update() }
        MainMenu.shared.start()
        MenuBar.shared.start()
        Notifier.shared.start()
        Composer.shared.start()
        Updater.shared.start()
        Model.shared.start()
        Model.dock(Model.shared.theme)
        #if DEBUG
        if let file = ProcessInfo.processInfo.environment["AGENTBOOK_MAC_MENU"] { MenuBar.shared.dump(to: file) }
        #endif
        NotificationCenter.default.addObserver(forName: NSWindow.willCloseNotification, object: nil, queue: .main) { _ in MainActor.assumeIsolated { Windows.closed() } }
        // The page, as an app opens on its window. Not when the Mac opens agentbook as you log in, once it's paired.
        if !atLogin || Model.shared.hub == nil { PageWindow.last.open() }
        Task {
            await Runtime.shared.launch()
            await Model.shared.look()
        }
        Timer.scheduledTimer(withTimeInterval: 10, repeats: true) { _ in
            Task { @MainActor in
                await Runtime.shared.refresh(keep: true)
                // More often while there's a server to pick: this Mac may just have joined your account.
                await Servers.shared.refresh(after: PageWindow.picking ? 30 : 600)
            }
        }
    }

    /// agentbook://pair#…, from the page's Add this Mac.
    func application(_: NSApplication, open urls: [URL]) {
        for url in urls {
            if let link = PairLink(url.absoluteString) { Pairing.shared.open(link) }
        }
    }

    /// The Dock icon, or agentbook opened again from the Finder: the page.
    func applicationShouldHandleReopen(_: NSApplication, hasVisibleWindows: Bool) -> Bool {
        if !hasVisibleWindows { PageWindow.last.open() }
        return true
    }

    func applicationShouldTerminateAfterLastWindowClosed(_: NSApplication) -> Bool { false }

    func application(_: NSApplication, didRegisterForRemoteNotificationsWithDeviceToken token: Data) {
        Notifier.shared.registered(token.map { String(format: "%02x", $0) }.joined())
    }

    func application(_: NSApplication, didFailToRegisterForRemoteNotificationsWithError error: any Error) {
        Notifier.shared.failed(error)
    }

    func application(_: NSApplication, didReceiveRemoteNotification info: [String: Any]) {
        Notifier.shared.pushed(info)
    }
}
