import AgentbookKit
import AppKit

/// A menu made again each time it opens.
final class LiveMenu: NSMenu, NSMenuDelegate {
    private let fill: @MainActor (LiveMenu) -> Void

    @MainActor init(_ title: String = "", _ fill: @escaping @MainActor (LiveMenu) -> Void) {
        self.fill = fill
        super.init(title: title)
        delegate = self
        fill(self)
    }
    @available(*, unavailable) required init(coder _: NSCoder) { fatalError() }

    /// Also at each ⌘ key, as AppKit looks for its item.
    func menuNeedsUpdate(_: NSMenu) {
        removeAllItems()
        fill(self)
    }
    func menuWillOpen(_: NSMenu) { Task { await Servers.shared.refresh(after: 30) } }
}

/// What the menu bar's menu and the app's own both have: Server and This Mac.
@MainActor
enum Menus {
    static func server() -> NSMenuItem { item("Server", LiveMenu("Server", servers)) }
    static func thisMac() -> NSMenuItem { item("This Mac", LiveMenu("This Mac", runs)) }
    private static func item(_ title: String, _ menu: NSMenu) -> NSMenuItem {
        let i = NSMenuItem(title: title, action: nil, keyEquivalent: "")
        i.submenu = menu
        return i
    }

    /// Server, where the page's button for it was pressed.
    static func popUpServers() {
        let at = NSEvent.mouseLocation
        // Once the page has its answer: a menu keeps the app until it closes.
        DispatchQueue.main.async { LiveMenu("Server", servers).popUp(positioning: nil, at: at, in: nil) }
    }

    /// Your machines with a page, the one in use checked.
    private static func servers(_ menu: LiveMenu) {
        let (model, servers) = (Model.shared, Servers.shared)
        for server in servers.list {
            let i = menu.add(server.name) { Task { await servers.use(server) } }
            i.state = server.added != nil && server.added?.id == model.hub?.id ? .on : .off
            if !server.note.isEmpty { i.badge = NSMenuItemBadge(string: server.note) }
        }
        if menu.items.isEmpty { menu.add("No servers yet") }
        guard let hub = model.hub else { return }
        let name = servers.name(hub)
        menu.addItem(.separator())
        menu.add("Sign Out of \(name)") {
            let a = NSAlert()
            a.messageText = "Sign out of \(name)?"
            a.addButton(withTitle: "Sign Out")
            a.addButton(withTitle: "Cancel")
            NSApp.activate()
            if a.runModal() == .alertFirstButtonReturn { model.signOut(of: hub) }
        }
    }

    /// What runs here: the agentbook this app carries, a checkout of it, or none.
    private static func runs(_ menu: LiveMenu) {
        let runtime = Runtime.shared
        let on = runtime.state != .off
        let bundled = menu.add("Bundled agentbook", runtime.bundled == nil ? nil : { runtime.run(nil) })
        bundled.state = on && runtime.checkout == nil ? .on : .off
        if let version = runtime.bundled?.version { bundled.badge = NSMenuItemBadge(string: version) }
        let pick = {
            let p = NSOpenPanel()
            p.canChooseDirectories = true
            p.canChooseFiles = false
            NSApp.activate()
            guard p.runModal() == .OK, let dir = p.url?.path else { return }
            if Runtime.isCheckout(dir) { runtime.run(dir) } else { Model.shared.alert("No agentbook at \(dir).") }
        }
        if let known = runtime.known {
            menu.add((known as NSString).abbreviatingWithTildeInPath) { runtime.run(known) }.state = on && runtime.checkout != nil ? .on : .off
            // Another, with ⌥.
            let other = menu.add("Checkout…", pick)
            other.isAlternate = true
            other.keyEquivalentModifierMask = .option
        } else {
            menu.add("Checkout…", pick)
        }
        menu.add("Off") { Task { await runtime.turnOff() } }.state = on ? .off : .on
        menu.addItem(.separator())
        if runtime.state == .stopped {
            menu.add("Start") { Task { await runtime.start() } }
        } else {
            menu.add("Restart", on ? { Task { await runtime.restart() } } : nil)
        }
        menu.add("Show Log") { runtime.showLog() }
    }
}

extension NSMenu {
    /// An item that runs `run`; with none, one that only says something.
    @discardableResult
    @MainActor func add(_ title: String, key: String = "", _ run: (() -> Void)? = nil) -> NSMenuItem {
        let i = NSMenuItem(title: title, action: run == nil ? nil : #selector(Action.fire(_:)), keyEquivalent: key)
        if let run {
            let a = Action(run)
            i.target = a
            i.representedObject = a
        }
        i.isEnabled = run != nil
        addItem(i)
        return i
    }
}

/// A menu item's closure, kept by the item.
private final class Action: NSObject {
    let run: () -> Void
    init(_ run: @escaping () -> Void) { self.run = run }
    @objc func fire(_: Any?) { run() }
}
