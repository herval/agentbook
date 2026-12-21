import AgentbookKit
import AppKit
import Carbon.HIToolbox
import SwiftUI

/// ⌃⌥⌘A from anywhere: a message for one of your threads, without opening the page. The threads are the ones on top of
/// your feed (HubStore.threads); the message goes as one typed on the page does, signed when its machine wants it.
@MainActor
final class Composer: ObservableObject {
    static let shared = Composer()
    static let shortcut = "⌃⌥⌘A"
    @Published var threads: [ThreadRow] = []
    @Published var thread: String?
    @Published var text = ""
    @Published var error: String?
    @Published var sending = false
    private var panel: NSPanel?
    private var hotKey: HotKey?

    func start() {
        hotKey = HotKey(key: UInt32(kVK_ANSI_A), modifiers: UInt32(cmdKey | optionKey | controlKey)) { Task { @MainActor in Composer.shared.open() } }
    }

    func open() {
        guard let hub = Model.shared.hub else { return MenuBar.shared.open() }
        if panel == nil {
            let p = NSPanel(contentRect: NSRect(x: 0, y: 0, width: 520, height: 220), styleMask: [.titled, .closable, .fullSizeContentView, .nonactivatingPanel], backing: .buffered, defer: false)
            p.title = "New message"
            p.isFloatingPanel = true
            p.level = .floating
            p.hidesOnDeactivate = false
            p.isReleasedWhenClosed = false
            p.contentViewController = NSHostingController(rootView: ComposerView(composer: self))
            p.center()
            panel = p
        }
        error = nil
        panel?.makeKeyAndOrderFront(nil)
        NSApp.activate()
        Task {
            do {
                threads = try await Model.shared.store.threads(hub, ask: true)
                if thread == nil || !threads.contains(where: { $0.id == thread }) { thread = threads.first?.id }
            } catch { self.error = error.localizedDescription }
        }
    }

    func send() {
        let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let thread, !words.isEmpty, !sending else { return }
        sending = true
        Task {
            defer { sending = false }
            do {
                try await Model.shared.send(.words(thread: thread, text: words))
                text = ""
                panel?.close()
            } catch { self.error = error.localizedDescription }
        }
    }

    func close() { panel?.close() }
}

private struct ComposerView: View {
    @ObservedObject var composer: Composer

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Picker("Thread", selection: $composer.thread) {
                ForEach(composer.threads) { t in Text(t.agent.isEmpty ? t.title : "\(t.title) · \(t.agent)").tag(Optional(t.id)) }
            }
            .labelsHidden()
            TextEditor(text: $composer.text)
                .font(.body)
                .frame(minHeight: 90)
                .scrollContentBackground(.hidden)
                .padding(6)
                .background(.quaternary.opacity(0.5), in: .rect(cornerRadius: 6))
            HStack {
                if let error = composer.error { Text(error).foregroundStyle(.red).lineLimit(2) }
                Spacer()
                Button("Send") { composer.send() }
                    .keyboardShortcut(.return, modifiers: .command)
                    .disabled(composer.thread == nil || composer.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || composer.sending)
            }
        }
        .padding(16)
        .padding(.top, 12)
        .frame(width: 520)
        .onExitCommand { composer.close() }
    }
}

/// A shortcut for the whole Mac (Carbon's: it needs no Accessibility permission).
final class HotKey {
    private var ref: EventHotKeyRef?
    private static var actions: [UInt32: () -> Void] = [:]
    private static var installed = false
    private static var next: UInt32 = 1

    init(key: UInt32, modifiers: UInt32, action: @escaping () -> Void) {
        if !Self.installed {
            var spec = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
            InstallEventHandler(GetApplicationEventTarget(), { _, event, _ in
                var id = EventHotKeyID()
                GetEventParameter(event, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID), nil, MemoryLayout<EventHotKeyID>.size, nil, &id)
                HotKey.actions[id.id]?()
                return noErr
            }, 1, &spec, nil, nil)
            Self.installed = true
        }
        let id = Self.next
        Self.next += 1
        Self.actions[id] = action
        RegisterEventHotKey(key, modifiers, EventHotKeyID(signature: OSType(0x6162_6B31), id: id), GetApplicationEventTarget(), 0, &ref)
    }

    deinit { if let ref { UnregisterEventHotKey(ref) } }
}
