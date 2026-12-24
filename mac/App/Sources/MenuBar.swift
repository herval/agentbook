import AgentbookKit
import AppKit
import ServiceManagement

/// The menu bar: the count of what waits on you, and the menu.
@MainActor
final class MenuBar {
    static let shared = MenuBar()
    private var item: NSStatusItem?

    func start() {
        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        item.menu = LiveMenu { menu in
            Task { await Model.shared.look() }
            Self.build(menu)
        }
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
    /// what it says beside its name in brackets, a submenu's indented; "-" an item that's off, "*" one that's checked),
    /// and what each window shows.
    func dump(to file: String) {
        Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { _ in
            MainActor.assumeIsolated {
                let menu = NSMenu()
                Self.build(menu)
                func lines(_ m: NSMenu, _ indent: String) -> [String] {
                    m.items.flatMap { i -> [String] in
                        if i.isSeparatorItem { return [indent + "---"] }
                        let mark = i.state == .on ? "* " : !i.isEnabled ? "- " : ""
                        return [indent + mark + i.title + (i.badge?.stringValue.map { " [\($0)]" } ?? "") + (i.subtitle.map { " | \($0)" } ?? "")] + (i.submenu.map { lines($0, indent + "  ") } ?? [])
                    }
                }
                let title = MenuBar.shared.item?.button?.title ?? ""
                try? (["[\(title)]"] + lines(menu, "") + PageWindow.all.map { "Window: \($0.shown)" }).joined(separator: "\n").write(toFile: file, atomically: true, encoding: .utf8)
            }
        }
    }
    #endif

    private static func build(_ menu: NSMenu) {
        let model = Model.shared
        let runtime = Runtime.shared

        if let hub = model.hub {
            for note in model.waiting.prefix(12) {
                let i = menu.add(note.title ?? "agentbook") { PageWindow.last.show(hub, at: note.hash ?? "/") }
                i.subtitle = [note.subtitle, note.body?.split(separator: "\n").first.map(String.init)].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
                i.image = NSImage(systemSymbolName: note.kind == .question ? "questionmark.bubble" : note.kind == .needs ? "hand.raised" : "bell", accessibilityDescription: nil)
                if let q = note.question, !q.options.isEmpty {
                    let answers = NSMenu()
                    for o in q.options {
                        answers.add(o.label) {
                            Task {
                                do { try await model.send(.option(question: q.id, value: o.value)) } catch { model.alert("Not sent: \(error.localizedDescription)") }
                            }
                        }
                    }
                    i.submenu = answers
                }
            }
            if model.waiting.count > 12 { menu.add("\(model.waiting.count - 12) more") { PageWindow.last.show(hub, at: "/") } }
            if !model.waiting.isEmpty { menu.addItem(.separator()) }
            if model.signedOut {
                menu.add("Sign In to \(Servers.shared.name(hub))") { model.signIn() }
            } else if let away = model.away {
                menu.add(away)
            }
            menu.add("Open agentbook", key: "o") { PageWindow.last.show(hub, at: nil) }
            let compose = menu.add("New Message") { Composer.shared.open() }
            compose.keyEquivalent = "a"
            compose.keyEquivalentModifierMask = [.command, .option, .control]
        } else {
            menu.add("Open agentbook", key: "o") { PageWindow.last.open() }
        }
        menu.addItem(.separator())

        // Off is in This Mac, and what the server in use says is above.
        if let says = runtime.says, runtime.state != .off, says != model.away {
            // A whole log line can be in it: cut, and whole in the tooltip.
            let i = menu.add(says.count > 90 ? says.prefix(89) + "…" : says)
            if says.count > 90 { i.toolTip = says }
        }
        menu.addItem(Menus.server())
        menu.addItem(Menus.thisMac())
        menu.addItem(.separator())

        let login = menu.add("Open at Login") {
            do {
                if SMAppService.mainApp.status == .enabled { try SMAppService.mainApp.unregister() } else { try SMAppService.mainApp.register() }
            } catch { model.alert("Couldn't change Open at Login: \(error.localizedDescription)") }
        }
        login.state = SMAppService.mainApp.status == .enabled ? .on : .off
        if Updater.shared.can { menu.add("Check for Updates…") { Updater.shared.check() } }
        menu.addItem(.separator())
        menu.add("Quit", key: "q") { NSApp.terminate(nil) }
    }
}
