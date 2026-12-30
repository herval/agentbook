import AgentbookKit
import AppKit
import Foundation

/// The agentbook this Mac runs: the one the app carries (Contents/Resources/runtime), copied into
/// ~/.agentbook/runtime/<name>/ and run from there by `agentbook-cli runtime use` (plugin/cli/runtime.ts in agentbook),
/// which takes the running one's place at a moment no agent is mid-turn and goes back if it doesn't start. Or, for
/// someone who works on agentbook, a checkout of it, run as `bin/agentbook webui` runs it. Or none (Off): this Mac's
/// agents are followed only while one runs.
///
/// That agentbook then updates itself to main's newest commit (alpha releases, plugin/cli/alpha.ts in agentbook), unless
/// that's off in Settings › Updates. This app keeps such a one until it carries a newer one itself.
@MainActor
final class Runtime {
    static let shared = Runtime()

    enum State: Equatable {
        case starting
        case running
        case stopped
        /// By you, until you turn it on.
        case off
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
    /// What answered here last, whatever the state: while the version this app carries waits for agents, or after that
    /// one didn't start, another runs, with a page to use.
    private(set) var runs: Health? { didSet { if runs != oldValue { changed?() } } }
    var changed: (() -> Void)?

    /// What there is to say when agentbook doesn't run here, or not as it should, and the button that starts it.
    var says: String? {
        switch state {
        case .running: nil
        case .starting: "Starting agentbook…"
        case .stopped: "agentbook isn't running."
        case .off: "agentbook is off on this Mac."
        case .waiting(let why), .trouble(let why): why
        }
    }
    /// Nothing answers here, as far as the app knows.
    var down: Bool { runs == nil }
    var starts: String? {
        switch state {
        case .stopped: "Start"
        case .off: "Turn On"
        case .trouble: "Try Again"
        default: nil
        }
    }

    // Where agentbook-cli keeps things, and its port, as plugin/shared/home.ts and plugin/lib/common.ts have them.
    private static let env = ProcessInfo.processInfo.environment
    private let root = URL(fileURLWithPath: env["AGENTBOOK_ROOT"] ?? NSHomeDirectory() + "/.agentbook")
    var runtimes: URL { Self.env["AGENTBOOK_RUNTIMES"].map { URL(fileURLWithPath: $0) } ?? root.appending(path: "runtime") }
    private let port = Int(env["AGENTBOOK_PORT"] ?? "") ?? 4320
    /// The folder of the account this Mac is on.
    private var home: URL {
        if let dir = Self.env["AGENTBOOK_HOME"] { return URL(fileURLWithPath: dir) }
        func said(_ file: URL, _ key: String) -> String? { (try? Data(contentsOf: file)).flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }?[key] as? String }
        guard let account = said(root.appending(path: "accounts/accounts.json"), "default") else { return root }
        return [root, root.appending(path: "accounts/\(account)")].first { said($0.appending(path: "machine.json"), "account") == account } ?? root
    }
    var log: URL { home.appending(path: "cli/cli.log") }
    /// Turned off, here or in a terminal (`agentbook off`): no agent starts agentbook again, nor does this app, until you
    /// turn it on. agentbook-cli takes the mark away as it starts.
    private var mark: URL { home.appending(path: "cli/off") }
    /// Only a file: a folder there has the threads an older agentbook keeps off, which agentbook-cli moves as it starts.
    private var off: Bool {
        var folder: ObjCBool = false
        return FileManager.default.fileExists(atPath: mark.path, isDirectory: &folder) && !folder.boolValue
    }

    // MARK: What to run (This Mac in the menu)

    /// A checkout of agentbook, in place of the one this app carries.
    private(set) var checkout: String? {
        get { UserDefaults.standard.string(forKey: "checkout").flatMap { $0.isEmpty ? nil : $0 } }
        set { UserDefaults.standard.set(newValue, forKey: "checkout") }
    }
    /// The checkout to offer: the one that runs, or the last that did, while it's there.
    var known: String? { (checkout ?? UserDefaults.standard.string(forKey: "lastCheckout")).flatMap { Self.isCheckout($0) ? $0 : nil } }
    static func isCheckout(_ dir: String) -> Bool { FileManager.default.isExecutableFile(atPath: "\(dir)/bin/agentbook") }

    /// The checkout in `dir` from now on, or with none the one this app carries.
    func run(_ dir: String?) {
        let was = checkout
        if let last = dir ?? was { UserDefaults.standard.set(last, forKey: "lastCheckout") }
        checkout = dir
        // Picked by hand: the one carried, even when a checkout is what runs at launch.
        UserDefaults.standard.set(dir == nil, forKey: "carried")
        if dir == was, case .running = state { return }
        Task { await start(switching: dir != was) }
    }

    /// The version this app carries, and its name (runtime.json).
    var bundled: (dir: URL, name: String, version: String)? {
        guard let dir = Bundle.main.resourceURL?.appending(path: "runtime"), let info = Self.info(dir) else { return nil }
        return (dir, info.name, info.version)
    }
    private struct Info {
        var name, version: String
        var commit, node: String?
        /// How many commits main had with it: which of two is newer. None on one built from changes nobody committed.
        var build: Int?
        var alpha: Bool
    }
    private static func json(_ file: URL) -> [String: Any]? { (try? Data(contentsOf: file)).flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } }
    private static func info(_ dir: URL) -> Info? {
        guard let j = json(dir.appending(path: "runtime.json")), let name = j["name"] as? String, let version = j["version"] as? String else { return nil }
        return Info(name: name, version: version, commit: j["commit"] as? String, node: j["node"] as? String, build: j["build"] as? Int, alpha: j["alpha"] as? Bool ?? false)
    }
    /// The alpha release in use, unless the one this app carries is newer, or it has failed to start here.
    private var alpha: (dir: URL, info: Info)? {
        let current = runtimes.appending(path: "current").resolvingSymlinksInPath()
        guard let info = Self.info(current), info.alpha, let build = info.build, let carried = bundled.flatMap({ Self.info($0.dir)?.build }), build >= carried else { return nil }
        guard (Self.json(runtimes.appending(path: "state.json"))?["bad"] as? [String: Any])?[info.name] == nil else { return nil }
        return (current, info)
    }
    /// The version of the app's own that runs here, or would: "0.9.0", or for an alpha release "0.9.0 (758a014)".
    var carries: String? {
        guard let info = alpha?.info else { return bundled?.version }
        return info.commit.map { "\(info.version) (\($0.prefix(7)))" } ?? info.version
    }
    /// The one in use (runtime/current), else the one this app carries.
    private var inUse: URL? {
        let current = runtimes.appending(path: "current")
        if Self.info(current) != nil { return current.resolvingSymlinksInPath() }
        return bundled.map { runtimes.appending(path: $0.name) }
    }
    private func node(_ dir: URL) -> String { dir.appending(path: "node/bin/node").path }
    private func cli(_ dir: URL) -> String { dir.appending(path: "agentbook/plugin/agentbook.mjs").path }

    /// agentbook's own command, from the checkout or the version in use: what it prints.
    func agentbook(_ words: [String]) async throws -> String {
        if let checkout { return try await Run.async("\(checkout)/bin/agentbook", words, timeout: 180) }
        guard let dir = inUse else { throw Trouble("This build of agentbook for Mac carries no agentbook.") }
        return try await Run.async(node(dir), [cli(dir)] + words, timeout: 180)
    }

    // MARK: One after another

    /// The last of these to be asked for, under way or done.
    private var last: Task<Void, Never>?
    private var acting = false
    /// The version that waits for agents, to be tried again.
    private var retry: Task<Void, Never>?

    /// Starting, restarting and turning off go one after another: a version that takes another's place is marked as one
    /// that doesn't start when agentbook is stopped meanwhile. What you ask for last holds, so a version that waits for
    /// agents isn't tried again by itself once you've asked for something else. `what` hears whether one waited.
    private func act(_ what: @escaping @MainActor (_ waited: Bool) async -> Void) async {
        let before = last
        let task = Task {
            await before?.value
            let waited = retry != nil
            retry?.cancel()
            retry = nil
            acting = true
            await what(waited)
            acting = false
        }
        last = task
        await task.value
    }

    // MARK: Starting

    /// As the app opens: not while it's off.
    func launch() async {
        await act { [self] _ in
            if off, await health() == nil { return state = .off }
            await begin()
        }
    }

    /// Whether agentbook answers here within 20 seconds: its commands give one 8 seconds to start.
    private func answers() async -> Bool {
        for _ in 0..<20 {
            if await health() != nil { return true }
            try? await Task.sleep(for: .seconds(1))
        }
        return false
    }

    /// Whether agentbook answers here, once it's started if it didn't.
    func up() async -> Bool {
        if await health() != nil { return true }
        if state != .starting { await start() }
        while state == .starting { try? await Task.sleep(for: .milliseconds(300)) }
        return await health() != nil
    }

    /// `switching`: from a checkout to the one carried, or back.
    func start(switching: Bool = false) async { await act { [self] _ in await begin(switching: switching) } }

    private func begin(switching: Bool = false) async {
        if off { try? FileManager.default.removeItem(at: mark) }
        state = .starting
        let now = await health()
        if checkout == nil, !switching, let now, let repo = await runningCheckout(now) {
            // Someone who works on agentbook runs a checkout of it here: the app keeps to that, and doesn't put the
            // one it carries in its place until that's picked (This Mac → Bundled agentbook).
            checkout = repo
        }
        if let checkout {
            guard Self.isCheckout(checkout) else { return await failed("No agentbook at \(checkout).") }
            let up = await health() != nil
            if switching || !up {
                do {
                    if switching, up { _ = try await Run.async("\(checkout)/bin/agentbook", ["stop"]) }
                    _ = try await Run.async("\(checkout)/bin/agentbook", ["webui", "--no-open"])
                } catch {
                    // One with packages of its page's to install takes longer than the command waits.
                    guard await answers() else { return await failed(error.localizedDescription) }
                }
            }
            return await refresh()
        }
        await useOwn()
    }

    /// The one this app carries, or an alpha release that's newer.
    private func useOwn() async {
        guard let bundled else { return await failed("This build of agentbook for Mac carries no agentbook: make mac builds one that does.") }
        do {
            if let alpha {
                // An alpha release brings no Node: the next one takes this app's, once that's there. In a folder of its
                // own, as an alpha release of the same commit has the name.
                if let node = Self.info(bundled.dir)?.node, node != alpha.info.node { _ = try? install(bundled.dir, as: "\(bundled.name)-app") }
                return await use(alpha.dir, version: alpha.info.version)
            }
            await use(try install(bundled.dir, as: bundled.name), version: bundled.version)
        } catch { await failed("Couldn't copy agentbook \(bundled.version) into \(runtimes.path): \(error.localizedDescription)") }
    }

    /// The checkout the running agentbook-cli is from, when it's from one (its plugin folder in a git work tree with
    /// bin/agentbook), and the app hasn't been told otherwise.
    private func runningCheckout(_ now: Health) async -> String? {
        guard !UserDefaults.standard.bool(forKey: "carried") else { return nil }
        var root = now.root
        if root == nil {
            // A machine whose page is elsewhere says its root only to a caller with its key: then the command line of
            // what listens on the port says (node …/plugin/cli/main.mjs run).
            let main = await listening()?.split(separator: " ").map(String.init).first { $0.hasSuffix("/plugin/cli/main.mjs") }
            root = main.map { URL(fileURLWithPath: $0).deletingLastPathComponent().deletingLastPathComponent().path }
        }
        guard let root else { return nil }
        let repo = URL(fileURLWithPath: root).deletingLastPathComponent()
        let fm = FileManager.default
        guard !repo.path.hasPrefix(runtimes.resolvingSymlinksInPath().path), fm.isExecutableFile(atPath: repo.appending(path: "bin/agentbook").path), fm.fileExists(atPath: repo.appending(path: ".git").path) else { return nil }
        return repo.path
    }

    private func listening() async -> String? {
        guard let pid = (try? await Run.async("/usr/sbin/lsof", ["-nP", "-t", "-iTCP:\(port)", "-sTCP:LISTEN"], timeout: 5))?.split(separator: "\n").first else { return nil }
        return try? await Run.async("/bin/ps", ["-o", "command=", "-p", String(pid)], timeout: 5).trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// The version's folder, copied in once (whole, then renamed, so a half copy is never one).
    private func install(_ from: URL, as name: String) throws -> URL {
        let fm = FileManager.default
        let dest = runtimes.appending(path: name)
        if Self.info(dest) != nil { return dest }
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
                    // Not while this Mac is being added at the running one's page: only that server knows of it.
                    repeat { try? await Task.sleep(for: .seconds(30)) } while !Task.isCancelled && AddMac.shared.going
                    guard !Task.isCancelled else { return }
                    await act { [self] _ in
                        if await health() == nil {
                            // Turned off in a terminal meanwhile.
                            if off { return state = .off }
                            state = .starting
                        }
                        // The one that runs may have updated itself meanwhile.
                        await useOwn()
                    }
                }
            case "bad":
                // The last good one runs in its place, unless there's none.
                let why = "\(version) \(said?["why"] as? String ?? "didn't start here")."
                await failed((said?["instead"] as? String).map { "agentbook \($0) is running, as \(why)" } ?? "agentbook \(why)")
            default:
                await refresh()
            }
        } catch { await failed(error.localizedDescription) }
    }

    /// Something answered here as the trouble was said: a version that didn't start gives way to the one before.
    private var ran = false
    private func failed(_ why: String) async {
        ran = await health() != nil
        state = .trouble(why)
    }

    // MARK: What runs

    struct Health: Equatable {
        var version: String
        /// Where you open its page (AGENTBOOK_SERVER_URL, a tailnet's https address, say), else where it is on this Mac.
        var page: String?
        /// Where it is on this Mac, and where your phone opens it (plugin/cli/page-address.ts in agentbook).
        var local, phone: String?
        var root: String?
    }
    func health() async -> Health? {
        var r = URLRequest(url: URL(string: "http://127.0.0.1:\(port)/api/health")!, timeoutInterval: 2)
        r.cachePolicy = .reloadIgnoringLocalCacheData
        let said = (try? await URLSession.shared.data(for: r)).flatMap { try? JSONSerialization.jsonObject(with: $0.0) as? [String: Any] }
        runs = said.flatMap { j in
            guard j["cli"] as? Bool == true else { return nil }
            return Health(version: j["version"] as? String ?? "", page: j["address"] as? String ?? j["page"] as? String, local: j["page"] as? String, phone: j["phone"] as? String, root: j["root"] as? String)
        }
        return runs
    }

    /// `keep`: a wait stays said while the one before runs, and a trouble until agentbook starts here, or the one that
    /// ran all the same stops.
    func refresh(keep: Bool = false) async {
        guard !stopping else { return }
        let h = await health()
        guard !stopping else { return }
        if keep, acting {
            // What's under way says how it ends. Nothing running, the version that waited is taking its turn.
            if h == nil, case .waiting = state { state = .starting }
            return
        }
        if keep, case .trouble = state, ran == (h != nil) { return }
        if keep, case .waiting = state, h != nil { return }
        // Starting takes a while: not said to be off until a minute and a half went by with nothing answering.
        if state == .starting, h == nil, Date.now.timeIntervalSince(since) < 90 { return }
        state = h != nil ? .running : off ? .off : .stopped
    }

    /// The page this Mac serves, when it serves one, at the address you use: a passkey signs only at the one it was made
    /// at, and your other machines take only what's signed there. With no address of its own, http://localhost:4310.
    var page: URL? { runs?.page.flatMap(Self.local) }
    /// The same page at localhost, and at the address it has for your phone.
    var localPage: URL? { runs?.local.flatMap(Self.local) }
    var phonePage: URL? { runs?.phone.flatMap(URL.init(string:)) }
    static func local(_ page: String) -> URL? {
        var c = URLComponents(string: page)
        if c?.host == "127.0.0.1" { c?.host = "localhost" }
        return c?.url
    }

    // MARK: From the menu

    func restart() async {
        await act { [self] waited in
            guard await health() != nil else { return await begin() }
            state = .starting
            do {
                _ = try await agentbook(["restart", "--webui"])
            } catch {
                // It stops the one that ran first: what answers now is the new one, slow to start.
                guard await answers() else { return await failed(error.localizedDescription) }
            }
            // The version that waited is still to come.
            if waited { return await begin() }
            await refresh()
        }
    }

    private var stopping = false
    /// Off, and no agent's hook starts it again (`agentbook-cli off`).
    func turnOff() async {
        await act { [self] _ in
            stopping = true
            do {
                _ = try await agentbook(["off"])
                state = .off
            } catch { await failed(error.localizedDescription) }
            stopping = false
            await refresh(keep: true)
        }
    }

    func showLog() {
        NSWorkspace.shared.open([log], withApplicationAt: URL(fileURLWithPath: "/System/Applications/Utilities/Console.app"), configuration: NSWorkspace.OpenConfiguration())
    }
}
