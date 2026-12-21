import AgentbookKit
import AppKit
import WebKit

/// The app's window: the hub's page, in as many tabs as you open (PageTab.swift). Before this Mac is paired, one, with
/// the page this Mac serves, signed out: its Sign in is the sheet that adds this Mac (AddMac.swift).
@MainActor
final class PageWindow {
    static let shared = PageWindow()
    /// The last one closed stays here, its page as you left it, for the next time the window opens.
    private var tabs: [PageTab] = []
    /// The tab in front, or the last one that was.
    private weak var last: PageTab?
    private var current: PageTab? { last ?? tabs.last }

    var window: NSWindow? { current?.window }
    var isKey: Bool { window?.isKeyWindow ?? false }
    var showing: String { current?.showing ?? "" }
    var canAddTab: Bool { Model.shared.hub != nil }

    /// The hub's page, at `hash` (the address after the #) or where it was.
    func show(_ hub: Hub, at hash: String?) {
        let tab = current ?? add()
        if tab.hub?.id != hub.id || tab.empty { only(tab).show(hub, at: hash) } else if let hash { tab.go(hash) }
        Windows.show(tab.window)
    }

    /// The window: the hub's page, or before this Mac is paired, the one it serves.
    func open() {
        if let hub = Model.shared.hub { return show(hub, at: nil) }
        let tab = current ?? add()
        if tab.hub != nil || tab.empty || tab.origin != localOrigin { only(tab).showLocal() }
        Windows.show(tab.window)
    }

    /// Another tab beside the one in front, at `hash` or the feed. `behind`: it stays behind the one in front.
    func newTab(at hash: String? = nil, behind: Bool = false) {
        guard let hub = Model.shared.hub else { return open() }
        guard let front = current, front.window.isVisible, front.hub?.id == hub.id else { return show(hub, at: hash) }
        let tab = add()
        tab.show(hub, at: hash)
        front.window.addTabbedWindow(tab.window, ordered: .above)
        if !behind {
            last = tab
            Windows.show(tab.window)
        }
    }

    /// agentbook started, stopped or moved: the page before pairing follows.
    func runtimeChanged() {
        guard let tab = current, tab.hub == nil, tab.window.isVisible, Model.shared.hub == nil else { return }
        if tab.origin != localOrigin { tab.showLocal() }
    }

    /// The hub's page again, in each tab where it was; another hub's page takes the place of them all.
    func reload(_ hub: Hub) {
        guard let current, !current.empty else { return }
        if current.hub?.id != hub.id { return only(current).show(hub, at: nil) }
        for tab in tabs where !tab.empty { tab.show(hub, at: tab.showing.isEmpty ? nil : tab.showing) }
    }

    func forget(_ hub: Hub) {
        if let tab = current, tab.hub?.id == hub.id {
            only(tab).clear()
            tab.window.close()
        }
        Task {
            try? await Task.sleep(for: .seconds(2))
            try? await WKWebsiteDataStore.remove(forIdentifier: hub.id)
        }
    }

    /// A new sign-in, made for one tab, is every tab's.
    func signedIn(_ hub: Hub) {
        for tab in tabs { tab.signedIn(hub) }
    }

    func used(_ tab: PageTab) { last = tab }

    func closed(_ tab: PageTab) {
        guard tabs.count > 1 else { return }
        tabs.removeAll { $0 === tab }
        if last === tab { last = nil }
        // Once macOS is done closing the window.
        DispatchQueue.main.async { tab.clear() }
    }

    private var localOrigin: String? { Runtime.shared.localPage.flatMap(Site.init)?.origin }

    private func add() -> PageTab {
        let tab = PageTab()
        tabs.append(tab)
        return tab
    }

    /// `tab`, with the others closed.
    private func only(_ tab: PageTab) -> PageTab {
        for t in tabs where t !== tab { t.window.close() }
        return tab
    }
}

/// A tab's window: its tabs' bar has a +, and it keeps the last press of the mouse, for the page to move the window with.
final class TabWindow: NSWindow {
    private(set) var down: NSEvent?

    override func sendEvent(_ event: NSEvent) {
        if event.type == .leftMouseDown { down = event }
        super.sendEvent(event)
    }

    override func newWindowForTab(_: Any?) { PageWindow.shared.newTab() }
}

/// The app is in the menu bar, with no Dock icon, until one of its windows is open.
@MainActor
enum Windows {
    static func show(_ w: NSWindow) {
        NSApp.setActivationPolicy(.regular)
        w.makeKeyAndOrderFront(nil)
        NSApp.activate()
    }

    static func closed() {
        DispatchQueue.main.async {
            if !NSApp.windows.contains(where: { $0.isVisible && $0.styleMask.contains(.titled) }) { NSApp.setActivationPolicy(.accessory) }
        }
    }
}
