import AppKit

/// The menus at the top of the screen while a window is open. The page's ⌘C and ⌘V are here too: a web view copies and
/// pastes only through a menu.
@MainActor
final class MainMenu: NSObject, NSMenuItemValidation {
    static let shared = MainMenu()

    func start() {
        let main = NSMenu()
        func menu(_ title: String, _ items: [NSMenuItem]) -> NSMenu {
            let m = NSMenu(title: title)
            m.items = items
            let i = NSMenuItem(title: title, action: nil, keyEquivalent: "")
            i.submenu = m
            main.addItem(i)
            return m
        }
        func item(_ title: String, _ action: Selector, _ key: String = "", _ mask: NSEvent.ModifierFlags = .command, to target: AnyObject? = nil) -> NSMenuItem {
            let i = NSMenuItem(title: title, action: action, keyEquivalent: key)
            i.keyEquivalentModifierMask = mask
            i.target = target
            return i
        }
        func also(_ i: NSMenuItem) -> NSMenuItem {
            i.isHidden = true
            i.allowsKeyEquivalentWhenHidden = true
            return i
        }
        _ = menu("agentbook", [
            item("About agentbook", #selector(NSApplication.orderFrontStandardAboutPanel(_:))),
            .separator(),
            Menus.server(),
            Menus.thisMac(),
            .separator(),
            item("Hide agentbook", #selector(NSApplication.hide(_:)), "h"),
            item("Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]),
            item("Show All", #selector(NSApplication.unhideAllApplications(_:))),
            .separator(),
            item("Quit agentbook", #selector(NSApplication.terminate(_:)), "q"),
        ])
        _ = menu("File", [
            item("New Thread", #selector(newThread), "n", to: self),
            item("New Window", #selector(newWindow), "n", [.command, .shift], to: self),
            item("New Tab", #selector(newTab), "t", to: self),
            item("Reopen Closed Tab", #selector(reopenTab), "t", [.command, .shift], to: self),
            .separator(),
            item("Close Tab", #selector(closeTab), "w", to: self),
            item("Close Window", #selector(NSWindow.performClose(_:)), "w", [.command, .shift]),
        ])
        _ = menu("Edit", [
            item("Undo", Selector(("undo:")), "z"),
            item("Redo", Selector(("redo:")), "z", [.command, .shift]),
            .separator(),
            item("Cut", #selector(NSText.cut(_:)), "x"),
            item("Copy", #selector(NSText.copy(_:)), "c"),
            item("Paste", #selector(NSText.paste(_:)), "v"),
            item("Paste and Match Style", #selector(NSTextView.pasteAsPlainText(_:)), "v", [.command, .option, .shift]),
            item("Select All", #selector(NSText.selectAll(_:)), "a"),
            .separator(),
            item("Find…", #selector(find), "f", to: self),
            item("Find Next", #selector(findNext), "g", to: self),
            item("Find Previous", #selector(findPrevious), "g", [.command, .shift], to: self),
        ])
        _ = menu("View", [
            item("Back", Selector(("goBack:")), "["),
            item("Forward", Selector(("goForward:")), "]"),
            item("Reload", Selector(("reload:")), "r"),
        ])
        NSApp.windowsMenu = menu("Window", [
            item("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"),
            item("Zoom", #selector(NSWindow.performZoom(_:))),
            .separator(),
            item("Show Next Tab", #selector(nextTab), "}", to: self),
            item("Show Previous Tab", #selector(previousTab), "{", to: self),
            // ⌃⇥ and ⌃⇧⇥ too: an item has one shortcut, so these have items that don't show.
            also(item("Show Next Tab", #selector(nextTab), "\t", .control, to: self)),
            also(item("Show Previous Tab", #selector(previousTab), "\u{19}", [.control, .shift], to: self)),
        ] + (1...9).map { n in
            let i = also(item("Show Tab \(n)", #selector(showTab), "\(n)", to: self))
            i.tag = n
            return i
        })
        NSApp.mainMenu = main
    }

    @objc private func newThread() { PageWindow.last.newThread() }
    @objc private func newWindow() { PageWindow.add() }
    @objc private func newTab() { PageWindow.last.newTab() }
    @objc private func reopenTab() { PageWindow.key?.reopen() }
    @objc private func find() { PageWindow.key?.find(0) }
    @objc private func findNext() { PageWindow.key?.find(1) }
    @objc private func findPrevious() { PageWindow.key?.find(-1) }
    @objc private func nextTab() { PageWindow.key?.step(1) }
    @objc private func showTab(_ i: NSMenuItem) { PageWindow.key?.pick(i.tag) }
    @objc private func previousTab() { PageWindow.key?.step(-1) }
    /// The tab in front, or with one left, or another window in front, the window.
    @objc private func closeTab() {
        if let w = PageWindow.key, w.hasTabs { w.close() } else { NSApp.keyWindow?.performClose(nil) }
    }

    func validateMenuItem(_ i: NSMenuItem) -> Bool {
        switch i.action {
        case #selector(newThread), #selector(newWindow), #selector(newTab): PageWindow.canAdd
        case #selector(reopenTab): PageWindow.key?.canReopen ?? false
        case #selector(find), #selector(findNext), #selector(findPrevious): PageWindow.key?.hasPage ?? false
        case #selector(nextTab), #selector(previousTab), #selector(showTab): PageWindow.key?.hasTabs ?? false
        default: true
        }
    }
}
