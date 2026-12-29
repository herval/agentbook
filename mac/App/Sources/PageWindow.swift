import AgentbookKit
import AppKit
import WebKit

/// A window of the app: the hub's page, in as many tabs as you open (PageTab.swift). The tab in front is what shows, and
/// the page draws them all, above its top bar. ⇧⌘N opens another window, with tabs of its own. Before this Mac is signed
/// in anywhere there's one, with the servers to pick from, or the page this Mac serves (Instead.signedOut).
@MainActor
final class PageWindow: NSObject, NSWindowDelegate {
    let window: NSWindow
    private var tabs: [PageTab] = []
    private var front: PageTab?
    /// The tab on screen: the one in front, or while that one has nothing to show yet, the one before it.
    private var up: PageTab?
    /// The tabs closed here, the last one first: what each showed, and where it was in the row.
    private var closed: [Closed] = []
    private struct Closed {
        let id, title, at: String
        let prefs: String?
        let i: Int
    }

    var showing: String { front?.showing ?? "" }
    #if DEBUG
    /// For a test (MenuBar.dump): the page in the window, or the words in place of it, after its tabs when it has some.
    var shown: String { (hasTabs ? "[\(tabs.map { $0 === front ? "*\($0.title)" : $0.title }.joined(separator: ", "))] " : "") + (front?.shown ?? "closed") }
    #endif
    var hasTabs: Bool { tabs.count > 1 }
    /// The tab in front shows a page, not what's said in place of one.
    var hasPage: Bool { !(front?.empty ?? true) }
    var canReopen: Bool { !closed.isEmpty }
    /// The page's own top bar is the window's: the close, minimize and zoom buttons are on it, and it moves the window.
    var barOnPage: Bool { !window.styleMask.contains(.fullScreen) }

    // MARK: The windows

    /// Every window, the one you used last first. The last one left stays when it's closed, its tabs as they were.
    private(set) static var all: [PageWindow] = [] { didSet { keep() } }
    /// Where a notification, the menu bar or the Dock opens the page: the window you used last. The first time after a
    /// launch, the others from before come back with it.
    static var last: PageWindow {
        if all.isEmpty { bringBack() }
        if let w = all.first { return w }
        let w = PageWindow()
        all = [w]
        return w
    }
    /// The one with the keyboard.
    static var key: PageWindow? { all.first { $0.window.isKeyWindow } }
    static var canAdd: Bool { Model.shared.hub != nil }
    /// One is open for you to pick a server or sign in.
    static var picking: Bool { Model.shared.hub == nil && all.contains { $0.window.isVisible } }

    /// Another window, on the feed.
    static func add() {
        guard let hub = Model.shared.hub, let last = all.first, last.window.isVisible || last.window.isMiniaturized else { return last.open() }
        let w = PageWindow(beside: last)
        w.add().prefs = last.front?.prefs
        all.insert(w, at: 0)
        w.show(hub, at: nil)
    }

    /// agentbook here started, stopped or moved, or there are other servers to pick from: what a window says of them
    /// follows.
    static func follow() { for w in all { w.follow() } }
    /// `hub` answers.
    static func answered(_ hub: Hub) { for w in all { for tab in w.tabs where tab.lost && tab.hub?.id == hub.id { tab.tryAgain() } } }
    /// The hub's page again, in each tab where it was. Another hub's takes their place: in every tab too with the `same`
    /// threads there, else in one, on the feed.
    static func reload(_ hub: Hub, same: Bool = false) { for w in all { w.reload(hub, same: same) } }
    /// A page is on screen.
    static var shows: Bool { all.contains { $0.window.isVisible && $0.tabs.contains { $0.drawn && !$0.lost } } }
    static func busy() async -> Bool {
        for tab in all.flatMap(\.tabs) where await tab.busy() { return true }
        return false
    }
    /// A new sign-in, made for one tab, is every tab's.
    static func signedIn(_ hub: Hub) { for w in all { for tab in w.tabs { tab.signedIn(hub) } } }
    /// Light or dark, as the page has it pinned.
    static var appearance: NSAppearance? { didSet { for w in all { w.window.appearance = appearance } } }

    static func forget(_ hub: Hub) {
        for w in all { w.forget(hub) }
        if kept?.hub == hub.id { UserDefaults.standard.removeObject(forKey: keptName) }
        dropData(hub)
    }
    /// What its page kept here.
    static func dropData(_ hub: Hub) {
        Task {
            try? await Task.sleep(for: .seconds(2))
            try? await WKWebsiteDataStore.remove(forIdentifier: hub.id)
        }
    }

    // MARK: From one launch to the next

    /// The windows on a hub, in the order of `all`: where each is, and its tabs.
    private struct Kept: Codable {
        struct Tab: Codable {
            var at, title: String
            /// None from an app before tabs had any.
            var prefs: String?
        }
        struct Window: Codable {
            var frame: String
            var tabs: [Tab]
            var front: Int
        }
        var hub: UUID
        var windows: [Window]
    }
    private static let keptName = "windows"
    private static var kept: Kept? { UserDefaults.standard.data(forKey: keptName).flatMap { try? JSONDecoder().decode(Kept.self, from: $0) } }
    private static var keeping = false

    /// Something about a window changed: they're kept as they are once it's all done. Not only as the app quits, so a
    /// crash loses none.
    static func keep() {
        guard !keeping else { return }
        keeping = true
        DispatchQueue.main.async {
            keeping = false
            guard let hub = Model.shared.hub else { return }
            let windows = all.compactMap { $0.asKept(on: hub) }
            guard !windows.isEmpty, let data = try? JSONEncoder().encode(Kept(hub: hub.id, windows: windows)) else { return }
            UserDefaults.standard.set(data, forKey: keptName)
        }
    }

    private func asKept(on hub: Hub) -> Kept.Window? {
        guard !tabs.isEmpty, tabs.allSatisfy({ $0.hub?.id == hub.id }) else { return nil }
        return .init(frame: beforeFull ?? window.frameDescriptor, tabs: tabs.map { .init(at: $0.showing, title: $0.title, prefs: $0.prefs) }, front: tabs.firstIndex { $0 === front } ?? 0)
    }

    /// The windows from before, all on screen but the one used last: `last` is for showing that one, over the others.
    private static func bringBack() {
        guard let hub = Model.shared.hub, let kept, kept.hub == hub.id else { return }
        all = kept.windows.filter { !$0.tabs.isEmpty }.map { PageWindow($0, on: hub) }
        for w in all.dropFirst().reversed() {
            w.fill(hub, at: nil)
            w.window.orderFront(nil)
        }
    }

    private convenience init(_ kept: Kept.Window, on hub: Hub) {
        self.init()
        window.setFrame(from: kept.frame)
        for t in kept.tabs {
            let tab = add()
            tab.prefs = t.prefs
            tab.wait(hub, at: t.at, title: t.title)
        }
        let tab = tabs[min(max(kept.front, 0), tabs.count - 1)]
        front = tab
        put(up: tab)
    }

    // MARK: This one

    private static let frameName = "agentbook page"
    /// Where the window was before full screen, while it's there or on its way: that size isn't one to open at.
    private var beforeFull: String?
    private var full: Bool { beforeFull != nil }

    private init(beside other: PageWindow? = nil) {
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
        window.appearance = Self.appearance
        if !window.setFrameUsingName(Self.frameName) { window.center() }
        if let other, !other.full { window.setFrame(Self.frame(beside: other.window), display: false) }
        window.delegate = self
    }

    /// Down and to the right of `other`, as macOS cascades windows, and no further than the screen goes.
    private static func frame(beside other: NSWindow) -> NSRect {
        let at = other.cascadeTopLeft(from: .zero)
        let f = NSRect(x: at.x, y: at.y - other.frame.height, width: other.frame.width, height: other.frame.height)
        guard let screen = other.screen?.visibleFrame else { return f }
        let fits = f.intersection(screen)
        return fits.width >= 480 && fits.height >= 360 ? fits : other.frame
    }

    /// The next window opens where one was last put.
    private func moved() {
        if !full, window.isVisible { window.saveFrame(usingName: Self.frameName) }
        Self.keep()
    }

    /// The hub's page, at `hash` (the address after the #) or where it was.
    func show(_ hub: Hub, at hash: String?) {
        fill(hub, at: hash)
        Windows.show(window)
    }

    private func fill(_ hub: Hub, at hash: String?) {
        let tab = front ?? add()
        if tab.hub?.id != hub.id { only(tab).show(hub, at: hash) } else if tab.empty { tab.show(hub, at: hash ?? tab.place) } else if let hash { tab.go(hash) }
        told()
    }

    /// The window: the hub's page, or before this Mac is signed in anywhere, what there is to sign in to.
    func open() {
        if let hub = Model.shared.hub { return show(hub, at: nil) }
        let tab = front ?? add()
        if tab.hub != nil || tab.instead != .signedOut { only(tab).showSignedOut() }
        told()
        Windows.show(window)
    }

    /// Another tab at `hash` or the feed: after the one in front, or `i`th in the row. `behind`: the one in front stays
    /// there. `prefs`: the new one's mode, filters and sort, else those of the one in front.
    func newTab(at hash: String? = nil, to i: Int? = nil, behind: Bool = false, prefs: String? = nil) {
        guard let hub = Model.shared.hub else { return open() }
        guard window.isVisible, let front, front.hub?.id == hub.id, !front.empty else { return show(hub, at: hash) }
        let tab = add(at: i ?? tabs.firstIndex { $0 === front }.map { $0 + 1 })
        tab.prefs = prefs ?? front.prefs
        tab.show(hub, at: hash)
        if behind { told() } else { bring(tab) }
    }

    /// A new thread, in the tab in front. A hub's page from before that has another window instead, as ⌘N was.
    func newThread() {
        guard window.isVisible, let front, !front.empty else { return open() }
        open()
        Task { if await !front.newThread() { Self.add() } }
    }

    /// Find on the page in front: 0 opens its bar, 1 and -1 go to the next place and the one before.
    func find(_ by: Int) { front?.find(by) }

    func pick(_ id: String) { if let tab = tabs.first(where: { $0.id == id }) { bring(tab) } }

    /// The `n`th tab from 1, or with 9 the last one, as in a browser.
    func pick(_ n: Int) {
        guard hasTabs, let tab = n == 9 ? tabs.last : tabs.dropFirst(n - 1).first else { return }
        bring(tab)
    }

    /// The tab is `i`th in the row.
    func move(_ id: String, to i: Int) {
        guard let from = tabs.firstIndex(where: { $0.id == id }) else { return }
        let tab = tabs.remove(at: from)
        tabs.insert(tab, at: min(max(i, 0), tabs.count))
        told()
    }

    /// The next tab, or with -1 the one before, round and round.
    func step(_ by: Int) {
        guard hasTabs, let i = tabs.firstIndex(where: { $0 === front }) else { return }
        bring(tabs[(i + by + tabs.count) % tabs.count])
    }

    /// The last one stays, its page as you left it: that's the window's to close.
    func close(_ id: String? = nil) {
        guard hasTabs, let i = tabs.firstIndex(where: { id == nil ? $0 === front : $0.id == id }) else { return }
        let tab = tabs.remove(at: i)
        closed.insert(.init(id: tab.id, title: tab.title, at: tab.showing, prefs: tab.prefs, i: i), at: 0)
        if closed.count > 20 { closed.removeLast() }
        if tab === front { bring(tabs[min(i, tabs.count - 1)]) } else { told() }
        if tab === up, let front { put(up: front) }
        drop(tab)
    }

    /// A closed tab again, where it was and with its name: the last one, or the one with that id.
    func reopen(_ id: String? = nil) {
        guard let hub = Model.shared.hub, let i = id == nil ? closed.indices.first : closed.firstIndex(where: { $0.id == id }) else { return }
        let was = closed.remove(at: i)
        let tab = add(at: was.i)
        tab.prefs = was.prefs
        tab.wait(hub, at: was.at, title: was.title)
        bring(tab)
    }

    private func follow() {
        // Before this Mac is signed in: not under the sign-in sheet, which can start agentbook again.
        if Model.shared.hub == nil, !window.isVisible || AddMac.shared.going { return }
        for tab in tabs { tab.follow() }
    }

    private func reload(_ hub: Hub, same: Bool) {
        guard let front else { return }
        let other = front.hub?.id != hub.id
        if other, !same {
            if !front.empty || window.isVisible { only(front).show(hub, at: nil) }
            return told()
        }
        for tab in tabs {
            // One with no page loads as it comes to the front, and from another hub so do all but the one there now.
            if tab === front ? window.isVisible || !tab.empty : !other && !tab.empty { tab.show(hub, at: tab.place) } else if other { tab.wait(hub, at: tab.showing, title: tab.title) }
        }
        if window.isKeyWindow { front.focus() }
        told()
    }

    private func forget(_ hub: Hub) {
        guard let front, front.hub?.id == hub.id else { return }
        only(front).clear()
        window.close()
    }

    /// The tabs changed, or one's name: each page draws them all.
    func told() {
        window.title = front?.title ?? "agentbook"
        // The window's buttons are in the middle of the tabs' row, which is lower than the top bar they're on without one.
        let style: NSWindow.ToolbarStyle = hasTabs ? .unifiedCompact : .unified
        if window.toolbarStyle != style { window.toolbarStyle = style }
        for tab in tabs { tab.say(tabs: list) }
        Self.keep()
    }

    var list: JSON { .array(tabs.map { .object(["id": .string($0.id), "title": .string($0.title), "at": .string($0.showing), "prefs": $0.prefs.map(JSON.string) ?? .null, "on": .bool($0 === front)]) }) }
    var closedList: JSON { .array(closed.map { .object(["id": .string($0.id), "title": .string($0.title), "at": .string($0.at)]) }) }

    /// `tab` in front. A page takes a moment to load, and is blank until then: the tab before it stays on screen, with
    /// the new one already in its row of tabs, and the keyboard goes to the new one. It loads under the other, not
    /// hidden, as WebKit draws nothing hidden.
    private func bring(_ tab: PageTab) {
        front = tab
        if tab.empty, let hub = Model.shared.hub, tab.hub?.id == hub.id { tab.show(hub, at: tab.place) }
        told()
        if tab.drawn || up == nil { put(up: tab) } else if tab !== up {
            window.contentView!.addSubview(tab.view, positioned: .below, relativeTo: up!.view)
            for t in tabs { t.view.isHidden = t !== tab && t !== up }
        }
        tab.focus()
    }

    private func put(up tab: PageTab) {
        up = tab
        for t in tabs { t.view.isHidden = t !== tab }
    }

    /// `tab` has something to show.
    func drew(_ tab: PageTab) {
        if tab === front, tab !== up { put(up: tab) }
    }

    /// A new tab, `i`th in the row or at its end.
    private func add(at i: Int? = nil) -> PageTab {
        let tab = PageTab(in: self)
        tabs.insert(tab, at: min(max(i ?? tabs.count, 0), tabs.count))
        tab.view.frame = window.contentView!.bounds
        tab.view.autoresizingMask = [.width, .height]
        tab.view.isHidden = front != nil
        window.contentView!.addSubview(tab.view)
        if front == nil {
            front = tab
            up = tab
        }
        return tab
    }

    private func drop(_ tab: PageTab) {
        tab.view.removeFromSuperview()
        // Not while the page is still asking for it.
        DispatchQueue.main.async { tab.clear() }
    }

    /// `tab`, with the others closed: for another hub, where what was closed here isn't.
    private func only(_ tab: PageTab) -> PageTab {
        // Its filters name what's on the hub it leaves.
        if tab.hub != nil { tab.prefs = nil }
        let others = tabs.filter { $0 !== tab }
        tabs = [tab]
        closed = []
        front = tab
        put(up: tab)
        others.forEach(drop)
        return tab
    }

    func windowDidBecomeKey(_: Notification) {
        guard let i = Self.all.firstIndex(where: { $0 === self }), i > 0 else { return }
        Self.all.insert(Self.all.remove(at: i), at: 0)
    }
    func windowDidMove(_: Notification) { moved() }
    func windowDidResize(_: Notification) { moved() }
    // In full screen macOS would show the toolbar as a bar of its own.
    func windowWillEnterFullScreen(_: Notification) {
        beforeFull = window.frameDescriptor
        window.toolbar = nil
    }
    func windowDidEnterFullScreen(_: Notification) { tabs.forEach { $0.mark() } }
    func windowDidExitFullScreen(_: Notification) {
        beforeFull = nil
        window.toolbar = NSToolbar()
        tabs.forEach { $0.mark() }
    }
    func windowWillClose(_: Notification) {
        if Self.all.count > 1 {
            Self.all.removeAll { $0 === self }
            let gone = tabs
            tabs = []
            front = nil
            gone.forEach(drop)
        }
        Windows.closed()
    }
}

/// A window of the app, which keeps the last press of the mouse, for the page to move the window with.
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
