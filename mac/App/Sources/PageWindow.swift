import AgentbookKit
import AppKit
import WebKit

/// The app's window: the hub's page, in as many tabs as you open (PageTab.swift). The tab in front is what shows, and
/// the page draws them all, under its top bar. Before this Mac is paired, one, with the page this Mac serves, signed
/// out: its Sign in is the sheet that adds this Mac (AddMac.swift).
@MainActor
final class PageWindow: NSObject, NSWindowDelegate {
    static let shared = PageWindow()
    let window: NSWindow
    private var tabs: [PageTab] = []
    private var front: PageTab?
    private static let frameName = "agentbook page"

    var isKey: Bool { window.isKeyWindow }
    var showing: String { front?.showing ?? "" }
    #if DEBUG
    /// For a test (MenuBar.dump): the page in the window, or the words in place of it.
    var shown: String { front?.shown ?? "closed" }
    #endif
    var canAddTab: Bool { Model.shared.hub != nil }
    var hasTabs: Bool { tabs.count > 1 }
    /// The page's own top bar is the window's: the close, minimize and zoom buttons are on it, and it moves the window.
    var barOnPage: Bool { !window.styleMask.contains(.fullScreen) }

    private override init() {
        window = PageNSWindow(contentRect: NSRect(x: 0, y: 0, width: 1100, height: 780), styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
        super.init()
        window.titlebarAppearsTransparent = true
        window.titleVisibility = .hidden
        // An empty toolbar makes the title bar as tall as the page's top bar, so the buttons are in its middle.
        window.toolbarStyle = .unified
        window.toolbar = NSToolbar()
        window.isReleasedWhenClosed = false
        window.tabbingMode = .disallowed
        window.contentView = NSView()
        window.setFrameAutosaveName(Self.frameName)
        if !window.setFrameUsingName(Self.frameName) { window.center() }
        window.delegate = self
    }

    /// The hub's page, at `hash` (the address after the #) or where it was.
    func show(_ hub: Hub, at hash: String?) {
        let tab = front ?? add()
        if tab.hub?.id != hub.id { only(tab).show(hub, at: hash) } else if tab.empty { tab.show(hub, at: hash ?? tab.place) } else if let hash { tab.go(hash) }
        told()
        Windows.show(window)
    }

    /// The window: the hub's page, or before this Mac is paired, the one it serves.
    func open() {
        if let hub = Model.shared.hub { return show(hub, at: nil) }
        let tab = front ?? add()
        if tab.hub != nil || tab.empty || tab.origin != localOrigin { only(tab).showLocal() }
        told()
        Windows.show(window)
    }

    /// Another tab after the one in front, at `hash` or the feed. `behind`: the one in front stays there.
    func newTab(at hash: String? = nil, behind: Bool = false) {
        guard let hub = Model.shared.hub else { return open() }
        guard window.isVisible, let front, front.hub?.id == hub.id, !front.empty else { return show(hub, at: hash) }
        let tab = add(after: front)
        tab.show(hub, at: hash)
        if behind { told() } else { bring(tab) }
    }

    func pick(_ id: String) { if let tab = tabs.first(where: { $0.id == id }) { bring(tab) } }

    /// The next tab, or with -1 the one before, round and round.
    func step(_ by: Int) {
        guard hasTabs, let i = tabs.firstIndex(where: { $0 === front }) else { return }
        bring(tabs[(i + by + tabs.count) % tabs.count])
    }

    /// The last one stays, its page as you left it: that's the window's to close.
    func close(_ id: String? = nil) {
        guard hasTabs, let i = tabs.firstIndex(where: { id == nil ? $0 === front : $0.id == id }) else { return }
        let tab = tabs.remove(at: i)
        if tab === front { bring(tabs[min(i, tabs.count - 1)]) } else { told() }
        drop(tab)
    }

    /// agentbook started, stopped or moved: the page before pairing follows.
    func runtimeChanged() {
        guard let front, front.hub == nil, window.isVisible, Model.shared.hub == nil else { return }
        if front.origin != localOrigin { front.showLocal() }
    }

    /// The hub's page again, in each tab where it was; another hub's page takes the place of them all.
    func reload(_ hub: Hub) {
        guard let front, !front.empty || window.isVisible else { return }
        if front.hub?.id != hub.id { only(front).show(hub, at: nil) } else {
            for tab in tabs { tab.show(hub, at: tab.place) }
        }
        told()
    }

    func forget(_ hub: Hub) {
        if let front, front.hub?.id == hub.id {
            only(front).clear()
            window.close()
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

    /// The tabs changed, or one's name: each page draws them all.
    func told() {
        window.title = front?.title ?? "agentbook"
        for tab in tabs { tab.say(tabs: list) }
    }

    var list: JSON { .array(tabs.map { .object(["id": .string($0.id), "title": .string($0.title), "on": .bool($0 === front)]) }) }

    private var localOrigin: String? { Runtime.shared.page.flatMap(Site.init)?.origin }

    private func bring(_ tab: PageTab) {
        front = tab
        told()
        for t in tabs { t.view.isHidden = t !== tab }
        tab.focus()
    }

    private func add(after: PageTab? = nil) -> PageTab {
        let tab = PageTab()
        let i = after.flatMap { a in tabs.firstIndex { $0 === a } }.map { $0 + 1 } ?? tabs.count
        tabs.insert(tab, at: i)
        tab.view.frame = window.contentView!.bounds
        tab.view.autoresizingMask = [.width, .height]
        tab.view.isHidden = front != nil
        window.contentView!.addSubview(tab.view)
        if front == nil { front = tab }
        return tab
    }

    private func drop(_ tab: PageTab) {
        tab.view.removeFromSuperview()
        // Not while the page is still asking for it.
        DispatchQueue.main.async { tab.clear() }
    }

    /// `tab`, with the others closed.
    private func only(_ tab: PageTab) -> PageTab {
        let others = tabs.filter { $0 !== tab }
        tabs = [tab]
        front = tab
        tab.view.isHidden = false
        others.forEach(drop)
        return tab
    }

    // In full screen macOS would show the toolbar as a bar of its own.
    func windowWillEnterFullScreen(_: Notification) { window.toolbar = nil }
    func windowDidEnterFullScreen(_: Notification) { tabs.forEach { $0.mark() } }
    func windowDidExitFullScreen(_: Notification) {
        window.toolbar = NSToolbar()
        tabs.forEach { $0.mark() }
    }
    func windowWillClose(_: Notification) { Windows.closed() }
}

/// The app's window, which keeps the last press of the mouse, for the page to move the window with.
final class PageNSWindow: NSWindow {
    private(set) var down: NSEvent?

    override func sendEvent(_ event: NSEvent) {
        if event.type == .leftMouseDown { down = event }
        super.sendEvent(event)
    }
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
