import AgentbookKit
import AppKit
import ServiceManagement

/// The menu bar: the count of what waits on you, and the menu, made again each time it opens.
@MainActor
final class MenuBar: NSObject, NSMenuDelegate {
    static let shared = MenuBar()
    private var item: NSStatusItem?

    func start() {
        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        let menu = NSMenu()
        menu.delegate = self
        item.menu = menu
        self.item = item
        update()
    }

    func update() {
        guard let button = item?.button else { return }
        let n = Model.shared.badge
        // Your theme's mark (scripts/mac-icons.ts in agentbook), in the menu bar's own color.
        let image = NSImage(named: "menubar-\(Model.shared.theme)") ?? NSImage(named: "menubar-cutout")
        image?.isTemplate = true
        image?.accessibilityDescription = "agentbook"
        button.image = image
        button.imagePosition = .imageLeading
        button.title = n > 0 ? " \(n)" : ""
        button.appearsDisabled = Model.shared.hub != nil && (Model.shared.signedOut || Model.shared.away != nil)
    }

    func open() { item?.button?.performClick(nil) }

    #if DEBUG
    /// For a test: the menu as it would open, every 2 seconds, into the file AGENTBOOK_MAC_MENU names (one item a line,
    /// a submenu's indented; "-" an item that's off, "*" one that's checked), and what the window shows.
    func dump(to file: String) {
        Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { _ in
            MainActor.assumeIsolated {
                let menu = NSMenu()
                MenuBar.shared.build(menu)
                func lines(_ m: NSMenu, _ indent: String) -> [String] {
                    m.items.flatMap { i -> [String] in
                        if i.isSeparatorItem { return [indent + "---"] }
                        let mark = i.state == .on ? "* " : !i.isEnabled ? "- " : ""
                        return [indent + mark + i.title + (i.subtitle.map { " | \($0)" } ?? "")] + (i.submenu.map { lines($0, indent + "  ") } ?? [])
                    }
                }
                let title = MenuBar.shared.item?.button?.title ?? ""
                try? (["[\(title)]"] + lines(menu, "") + ["Window: \(PageWindow.shared.shown)"]).joined(separator: "\n").write(toFile: file, atomically: true, encoding: .utf8)
            }
        }
    }
    #endif

    func menuNeedsUpdate(_ menu: NSMenu) {
        Task { await Model.shared.look() }
        build(menu)
    }

    private func add(_ menu: NSMenu, _ title: String, key: String = "", _ run: (() -> Void)? = nil) -> NSMenuItem {
        let i = NSMenuItem(title: title, action: run == nil ? nil : #selector(Action.fire(_:)), keyEquivalent: key)
        if let run {
            let a = Action(run)
            i.target = a
            i.representedObject = a
        }
        i.isEnabled = run != nil
        menu.addItem(i)
        return i
    }

    private func build(_ menu: NSMenu) {
        menu.removeAllItems()
        let model = Model.shared
        let runtime = Runtime.shared

        if let hub = model.hub {
            for note in model.waiting.prefix(12) {
                let i = add(menu, note.title ?? "agentbook") { PageWindow.shared.show(hub, at: note.hash ?? "/") }
                i.subtitle = [note.subtitle, note.body?.split(separator: "\n").first.map(String.init)].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
                i.image = NSImage(systemSymbolName: note.kind == .question ? "questionmark.bubble" : note.kind == .needs ? "hand.raised" : "bell", accessibilityDescription: nil)
                if let q = note.question, !q.options.isEmpty {
                    let answers = NSMenu()
                    for o in q.options {
                        _ = add(answers, o.label) {
                            Task {
                                do { try await model.send(.option(question: q.id, value: o.value)) } catch { model.alert("Not sent: \(error.localizedDescription)") }
                            }
                        }
                    }
                    i.submenu = answers
                }
            }
            if model.waiting.count > 12 { _ = add(menu, "\(model.waiting.count - 12) more") { PageWindow.shared.show(hub, at: "/") } }
            if !model.waiting.isEmpty { menu.addItem(.separator()) }
            if model.signedOut {
                _ = add(menu, "Sign In to \(hub.name)") { model.signIn() }
            } else if let away = model.away {
                _ = add(menu, away)
            }
            _ = add(menu, "Open agentbook", key: "o") { PageWindow.shared.show(hub, at: nil) }
            let compose = add(menu, "New Message") { Composer.shared.open() }
            compose.keyEquivalent = "a"
            compose.keyEquivalentModifierMask = [.command, .option, .control]
        } else {
            // Signing in and pairing, in a sheet on the window (AddMac.swift): Google signs nobody in in an app's web view.
            _ = add(menu, "Open agentbook", key: "o") { PageWindow.shared.open() }
            _ = add(menu, "Add This Mac", runtime.page == nil ? nil : { AddMac.shared.start() })
        }
        menu.addItem(.separator())

        switch runtime.state {
        case .starting: _ = add(menu, "Starting agentbook…")
        case .running(let version, _): _ = add(menu, "agentbook \(version)\(runtime.checkout == nil ? "" : " · checkout")")
        case .stopped: _ = add(menu, "agentbook isn't running")
        case .waiting(let why), .trouble(let why):
            // A whole log line can be in it: cut, and whole in the tooltip.
            let i = add(menu, why.count > 90 ? why.prefix(89) + "…" : why)
            if why.count > 90 { i.toolTip = why }
        }
        if case .stopped = runtime.state {
            _ = add(menu, "Start agentbook") { Task { await runtime.start() } }
        } else {
            _ = add(menu, "Restart agentbook") { Task { await runtime.restart() } }
            _ = add(menu, "Stop agentbook") { Task { await runtime.stop() } }
        }
        _ = add(menu, "Show Log") { runtime.showLog() }
        menu.addItem(.separator())

        let login = add(menu, "Open at Login") {
            do {
                if SMAppService.mainApp.status == .enabled { try SMAppService.mainApp.unregister() } else { try SMAppService.mainApp.register() }
            } catch { model.alert("Couldn't change Open at Login: \(error.localizedDescription)") }
        }
        login.state = SMAppService.mainApp.status == .enabled ? .on : .off
        if Updater.shared.can { _ = add(menu, "Check for Updates…") { Updater.shared.check() } }

        let more = NSMenu()
        for hub in model.hubs {
            let i = add(more, hub.name) { model.use(hub) }
            i.state = hub.id == model.hub?.id ? .on : .off
        }
        if let hub = model.hub {
            _ = add(more, "Remove \(hub.name)") {
                let a = NSAlert()
                a.messageText = "Remove \(hub.name) from this Mac?"
                a.informativeText = "Pair again from the page to undo."
                a.addButton(withTitle: "Remove")
                a.addButton(withTitle: "Cancel")
                NSApp.activate()
                if a.runModal() == .alertFirstButtonReturn { model.remove(hub) }
            }
        }
        if !model.hubs.isEmpty { more.addItem(.separator()) }
        let fromCheckout = add(more, "Run from Checkout…") {
            if runtime.checkout != nil { return runtime.checkout = nil }
            let p = NSOpenPanel()
            p.canChooseDirectories = true
            p.canChooseFiles = false
            NSApp.activate()
            if p.runModal() == .OK, let dir = p.url?.path { runtime.checkout = dir }
        }
        fromCheckout.state = runtime.checkout == nil ? .off : .on
        let hubs = NSMenuItem(title: "Settings", action: nil, keyEquivalent: "")
        hubs.submenu = more
        menu.addItem(hubs)
        menu.addItem(.separator())
        _ = add(menu, "Quit", key: "q") { NSApp.terminate(nil) }
    }
}

/// A menu item's closure, kept by the item.
private final class Action: NSObject {
    let run: () -> Void
    init(_ run: @escaping () -> Void) { self.run = run }
    @objc func fire(_: Any?) { run() }
}
