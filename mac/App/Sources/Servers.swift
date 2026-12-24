import AgentbookKit
import AppKit
import SwiftUI

/// The servers this Mac can use, for Server in the menu: each of your machines with a page, as this Mac's agentbook
/// lists them (`agentbook-cli machines`, plugin/cli/machines.ts in agentbook), then any hub this Mac was added to that
/// isn't one of them. The one in use is Model.hub. The list is kept, as agentbook can be off here.
@MainActor
final class Servers {
    static let shared = Servers()

    /// As agentbook-cli says one.
    private struct Machine: Codable, Equatable {
        var id, name, page: String
        var here, hub, primary: Bool
    }

    struct Server: Equatable {
        /// The machine's id on your account; none for a hub that isn't on it.
        var id: String?
        var name: String
        var page: URL
        var here = false
        /// Its page has every machine's threads, not its own alone.
        var whole = true
        /// This Mac there, once you've signed in.
        var added: Hub?
        /// What to say beside the name.
        var note = ""
    }

    private static let name = "machines"
    private var machines = UserDefaults.standard.data(forKey: name).flatMap { try? JSONDecoder().decode([Machine].self, from: $0) } ?? []
    private var asked = Date.distantPast
    private var asking: Task<Void, Never>?

    /// Your primary first, then the other hubs, then the machines whose page has only their own threads.
    var list: [Server] {
        var hubs = Model.shared.hubs
        func added(at page: URL, here: Bool) -> Hub? {
            guard let i = hubs.firstIndex(where: { $0.site == Site(page) || here && $0.site.host == "localhost" }) else { return nil }
            return hubs.remove(at: i)
        }
        let own = Runtime.shared.page
        var all = machines.compactMap { m -> Server? in
            // A page a passkey can't sign at (plain http, but for this Mac's own) adds no Mac.
            guard let page = m.here ? own ?? Runtime.local(m.page) : URL(string: m.page), Site(page) != nil else { return nil }
            let says = [m.primary ? "Primary" : nil, m.here ? Self.thisMac : nil, m.hub ? nil : "Own threads only"]
            return Server(id: m.id, name: m.name, page: page, here: m.here, whole: m.hub, added: added(at: page, here: m.here), note: says.compactMap { $0 }.joined(separator: " · "))
        }
        // Before this Mac is on your account.
        if let own, Site(own) != nil, !all.contains(where: \.here) {
            let hub = added(at: own, here: true)
            all.append(Server(name: hub?.name ?? Host.current().localizedName ?? own.host()!, page: own, here: true, added: hub, note: Self.thisMac))
        }
        return all + hubs.map { Server(name: $0.name, page: $0.url, added: $0) }
    }
    private static var thisMac: String {
        switch Runtime.shared.state {
        case .off: "This Mac · Off"
        case .starting: "This Mac · Starting…"
        default: "This Mac"
        }
    }

    func server(_ hub: Hub) -> Server? { list.first { $0.added?.id == hub.id } }
    /// A hub by its machine's name on your account.
    func name(_ hub: Hub) -> String { server(hub)?.name ?? hub.name }

    /// Whether the two have the same threads: the same page, or both are hubs of yours.
    func same(_ a: Hub, _ b: Hub) -> Bool {
        a.site == b.site || [a, b].allSatisfy { hub in server(hub).map { $0.id != nil && $0.whole } ?? false }
    }

    /// The one to offer while `hub` is out of reach: one you're signed in to, or else this Mac's. One that's off, last.
    func other(than hub: Hub) -> Server? {
        let others = list.filter { $0.added?.id != hub.id }
        let on = others.filter { !$0.here || Runtime.shared.state != .off }
        return on.first { $0.added != nil } ?? on.first { $0.here } ?? on.first ?? others.first
    }

    /// Why `hub` can't be reached, as far as this Mac knows.
    func away(_ hub: Hub) -> String {
        if server(hub)?.here ?? false, let says = Runtime.shared.says, Runtime.shared.down { return says }
        return "Can't reach \(name(hub))."
    }

    /// Asked again once the list is `age` seconds old: it takes a moment, as agentbook-cli starts for it.
    func refresh(after age: TimeInterval = 0) async {
        let since = Date.now.addingTimeInterval(-age)
        // An answer on its way can be from before what changed: waited for, then asked again.
        while let asking { await asking.value }
        guard !Runtime.shared.down, asked <= since else { return }
        asked = .now
        let ask = Task {
            defer { asking = nil }
            struct Said: Codable { var machines: [Machine] }
            // An older agentbook doesn't have the command: the list stays as it was.
            let out = try? await Runtime.shared.agentbook(["machines", "--json"])
            guard let line = out?.split(separator: "\n").last, let said = try? JSONDecoder().decode(Said.self, from: Data(line.utf8)), said.machines != machines else { return }
            machines = said.machines
            UserDefaults.standard.set(try? JSONEncoder().encode(machines), forKey: Self.name)
            PageWindow.follow()
        }
        asking = ask
        await ask.value
    }

    /// Picked: in use at once where you're signed in, else once its page signs you in. This Mac's agentbook starts for
    /// it when nothing runs here.
    func use(_ server: Server) async {
        if let hub = server.added {
            Model.shared.use(hub)
            PageWindow.last.open()
        }
        if server.here, await !Runtime.shared.up() { return PageWindow.last.open() }
        if server.added == nil { await AddMac.shared.start(server) }
    }
}

/// The servers to pick from, in the window before this Mac is signed in to one.
struct ServerList: View {
    let servers: [Servers.Server]
    /// Asked whether it's there, for the moment that takes.
    @State private var picked: Int?

    var body: some View {
        VStack(spacing: 20) {
            Text("Server").font(.title.weight(.semibold))
            VStack(spacing: 0) {
                ForEach(Array(servers.enumerated()), id: \.offset) { i, server in
                    if i > 0 { Divider() }
                    Button {
                        picked = i
                        Task {
                            await Servers.shared.use(server)
                            picked = nil
                        }
                    } label: {
                        HStack(spacing: 10) {
                            Text(server.name)
                            Spacer()
                            Text(server.note).foregroundStyle(.secondary)
                            if picked == i { ProgressView().controlSize(.small) } else { Image(systemName: "chevron.right").foregroundStyle(.tertiary) }
                        }
                        .font(.title3)
                        .padding(.horizontal, 16)
                        .frame(height: 52)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .disabled(picked != nil)
                }
            }
            .background(Color(nsColor: .controlBackgroundColor), in: RoundedRectangle(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Color(nsColor: .separatorColor)))
        }
        .frame(width: 420)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}
