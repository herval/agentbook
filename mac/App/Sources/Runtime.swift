import AppKit
import Foundation

/// The agentbook this Mac runs: the one the app carries (Contents/Resources/runtime), copied into
/// ~/.agentbook/runtime/<name>/ and run from there by `agentbook-cli runtime use` (plugin/cli/runtime.ts in agentbook),
/// which takes the running one's place at a moment no agent is mid-turn and goes back if it doesn't start. Or, for
/// someone who works on agentbook, a checkout of it, run as `bin/agentbook webui` runs it.
@MainActor
final class Runtime {
    static let shared = Runtime()

    enum State: Equatable {
        case starting
        case running(version: String, page: String?)
        case stopped
        /// Agents are mid-turn: the version this app carries waits for them.
        case waiting(String)
        case trouble(String)
    }
    private(set) var state: State = .starting {
        didSet {
            if state == .starting, oldValue != .starting { since = .now }
            if state != oldValue { changed?() }
        }
    }
    private var since = Date.now
    var changed: (() -> Void)?

    // Where agentbook-cli keeps things, and its port, as plugin/shared/home.ts and plugin/lib/common.ts have them.
    private static let env = ProcessInfo.processInfo.environment
    private let root = URL(fileURLWithPath: env["AGENTBOOK_ROOT"] ?? NSHomeDirectory() + "/.agentbook")
    var runtimes: URL { Self.env["AGENTBOOK_RUNTIMES"].map { URL(fileURLWithPath: $0) } ?? root.appending(path: "runtime") }
    private let port = Int(env["AGENTBOOK_PORT"] ?? "") ?? 4320
    /// The account's folder, which the running agentbook-cli says.
    private var home: URL?
    var log: URL { (home ?? root).appending(path: "cli/cli.log") }
    private var retry: Task<Void, Never>?

    /// A checkout of agentbook to run instead (Run from Checkout in the menu).
    var checkout: String? {
        get { UserDefaults.standard.string(forKey: "checkout").flatMap { $0.isEmpty ? nil : $0 } }
        set {
            UserDefaults.standard.set(newValue, forKey: "checkout")
            // Turned off by hand: the one carried from now on, even when a checkout is what runs at launch.
            UserDefaults.standard.set(newValue == nil, forKey: "carried")
            Task { await start(switching: true) }
        }
    }

    /// The version this app carries, and its name (runtime.json).
    var bundled: (dir: URL, name: String, version: String)? {
        guard let dir = Bundle.main.resourceURL?.appending(path: "runtime"), let info = Self.info(dir) else { return nil }
        return (dir, info.name, info.version)
    }
    private static func info(_ dir: URL) -> (name: String, version: String)? {
        guard let data = try? Data(contentsOf: dir.appending(path: "runtime.json")), let j = try? JSONSerialization.jsonObject(with: data) as? [String: Any], let name = j["name"] as? String, let version = j["version"] as? String else { return nil }
        return (name, version)
    }
    /// The one in use (runtime/current), else the one this app carries.
    private var inUse: URL? {
        let current = runtimes.appending(path: "current")
        if Self.info(current) != nil { return current.resolvingSymlinksInPath() }
        return bundled.map { runtimes.appending(path: $0.name) }
    }
    private func node(_ dir: URL) -> String { dir.appending(path: "node/bin/node").path }
    private func cli(_ dir: URL) -> String { dir.appending(path: "agentbook/plugin/agentbook.mjs").path }

    /// agentbook's own command (bin/agentbook's words: restart, stop), from the checkout or the version in use.
    private func agentbook(_ word: String) async throws {
        if let checkout {
            _ = try await Run.async("\(checkout)/bin/agentbook", [word], timeout: 180)
        } else if let dir = inUse {
            _ = try await Run.async(node(dir), [cli(dir)] + (word == "restart" ? ["restart", "--webui"] : ["down"]), timeout: 180)
        }
    }

    // MARK: Starting

    /// At launch, after an update, and from the menu. `switching`: from a checkout to the one carried, or back.
    func start(switching: Bool = false) async {
        retry?.cancel()
        state = .starting
        if checkout == nil, !switching, let repo = await runningCheckout() {
            // Someone who works on agentbook runs a checkout of it here: the app keeps to that, and doesn't put the
            // one it carries in its place (Settings → Run from Checkout turns this off).
            UserDefaults.standard.set(repo, forKey: "checkout")
        }
        if let checkout {
            guard FileManager.default.isExecutableFile(atPath: "\(checkout)/bin/agentbook") else { return state = .trouble("No agentbook at \(checkout).") }
            let up = await health() != nil
            if switching || !up {
                do {
                    if switching, up { _ = try await Run.async("\(checkout)/bin/agentbook", ["stop"]) }
                    _ = try await Run.async("\(checkout)/bin/agentbook", ["webui", "--no-open"])
                } catch { return state = .trouble(error.localizedDescription) }
            }
            return await refresh()
        }
        guard let bundled else { return state = .trouble("This build of agentbook for Mac carries no agentbook: make mac builds one that does.") }
        let dir: URL
        do { dir = try install(bundled.dir, as: bundled.name) } catch { return state = .trouble("Couldn't copy agentbook \(bundled.version) into \(runtimes.path): \(error.localizedDescription)") }
        await use(dir, version: bundled.version)
    }

    /// The checkout the running agentbook-cli is from, when it's from one (its plugin folder in a git work tree with
    /// bin/agentbook), and the app hasn't been told otherwise.
    private func runningCheckout() async -> String? {
        guard !UserDefaults.standard.bool(forKey: "carried"), let h = await health() else { return nil }
        // A machine whose page is elsewhere says its root only to a caller with its key: then the command line of what
        // listens on the port says (node …/plugin/cli/main.mjs run).
        let root = h.root ?? listening().flatMap { $0.split(separator: " ").map(String.init).first { $0.hasSuffix("/plugin/cli/main.mjs") } }.map { URL(fileURLWithPath: $0).deletingLastPathComponent().deletingLastPathComponent().path }
        guard let root else { return nil }
        let repo = URL(fileURLWithPath: root).deletingLastPathComponent()
        let fm = FileManager.default
        guard !repo.path.hasPrefix(runtimes.resolvingSymlinksInPath().path), fm.isExecutableFile(atPath: repo.appending(path: "bin/agentbook").path), fm.fileExists(atPath: repo.appending(path: ".git").path) else { return nil }
        return repo.path
    }

    private func listening() -> String? {
        guard let pid = (try? Run.output("/usr/sbin/lsof", ["-nP", "-t", "-iTCP:\(port)", "-sTCP:LISTEN"], timeout: 5))?.split(separator: "\n").first else { return nil }
        return try? Run.output("/bin/ps", ["-o", "command=", "-p", String(pid)], timeout: 5).trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// The version's folder, copied in once (whole, then renamed, so a half copy is never one).
    private func install(_ from: URL, as name: String) throws -> URL {
        let fm = FileManager.default
        let dest = runtimes.appending(path: name)
        if Self.info(dest)?.name == name { return dest }
        try fm.createDirectory(at: runtimes, withIntermediateDirectories: true)
        let tmp = runtimes.appending(path: ".\(name).\(ProcessInfo.processInfo.processIdentifier)")
        try? fm.removeItem(at: tmp)
        try fm.copyItem(at: from, to: tmp)
        try? fm.removeItem(at: dest)
        try fm.moveItem(at: tmp, to: dest)
        return dest
    }

    private func use(_ dir: URL, version: String) async {
        do {
            let out = try await Run.async(node(dir), [cli(dir), "runtime", "use", "--json", "--wait", "0"], timeout: 180)
            let said = out.split(separator: "\n").last.flatMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) as? [String: Any] }
            switch said?["state"] as? String {
            case "busy":
                state = .waiting("agentbook \(version) waits for agents to finish.")
                retry = Task {
                    try? await Task.sleep(for: .seconds(30))
                    if !Task.isCancelled { await use(dir, version: version) }
                }
            case "bad":
                state = .trouble("agentbook \(version) \(said?["why"] as? String ?? "didn't start here").")
                await refresh(keep: true)
            default:
                await refresh()
            }
        } catch {
            state = .trouble(error.localizedDescription)
            await refresh(keep: true)
        }
    }

    // MARK: What runs

    struct Health {
        var version: String
        /// Where you open its page (AGENTBOOK_SERVER_URL, a tailnet's https address, say), else where it is on this Mac.
        var page: String?
        var root: String?
    }
    func health() async -> Health? {
        var r = URLRequest(url: URL(string: "http://127.0.0.1:\(port)/api/health")!, timeoutInterval: 2)
        r.cachePolicy = .reloadIgnoringLocalCacheData
        guard let (data, _) = try? await URLSession.shared.data(for: r), let j = try? JSONSerialization.jsonObject(with: data) as? [String: Any], j["cli"] as? Bool == true else { return nil }
        if let h = j["home"] as? String { home = URL(fileURLWithPath: h) }
        return Health(version: j["version"] as? String ?? "", page: j["address"] as? String ?? j["page"] as? String, root: j["root"] as? String)
    }

    /// `keep`: a trouble or a wait stays said while something runs.
    func refresh(keep: Bool = false) async {
        let h = await health()
        if keep, case .trouble = state, h != nil { return }
        if keep, case .waiting = state { return }
        // Starting takes a while: not said to be off until a minute and a half went by with nothing answering.
        if state == .starting, h == nil, Date.now.timeIntervalSince(since) < 90 { return }
        state = h.map { .running(version: $0.version, page: $0.page) } ?? .stopped
    }

    /// The page this Mac serves, when it serves one, at the address you use: a passkey signs only at the one it was made
    /// at, and your other machines take only what's signed there. With no address of its own, http://localhost:4310.
    var page: URL? {
        guard case .running(_, let page?) = state, let u = URL(string: page) else { return nil }
        var c = URLComponents(url: u, resolvingAgainstBaseURL: false)
        if c?.host == "127.0.0.1" { c?.host = "localhost" }
        return c?.url
    }

    // MARK: From the menu

    func restart() async {
        guard await health() != nil else { return await start() }
        state = .starting
        do { try await agentbook("restart") } catch { state = .trouble(error.localizedDescription) }
        await refresh(keep: true)
    }

    func stop() async {
        do {
            try await agentbook("stop")
            state = .stopped
        } catch { state = .trouble(error.localizedDescription) }
        await refresh(keep: true)
    }

    func showLog() {
        NSWorkspace.shared.open([log], withApplicationAt: URL(fileURLWithPath: "/System/Applications/Utilities/Console.app"), configuration: NSWorkspace.OpenConfiguration())
    }
}
