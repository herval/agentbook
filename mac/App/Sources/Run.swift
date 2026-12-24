import Foundation

/// Running a command, as the person's shell would: an app opened from the Finder has a PATH of /usr/bin and little else,
/// and agentbook starts Claude Code, git and the rest from it.
enum Run {
    /// The login shell's environment, read once (a second or two at most).
    static let environment: [String: String] = {
        var env = ProcessInfo.processInfo.environment
        let shell = env["SHELL"].flatMap { $0.isEmpty ? nil : $0 } ?? "/bin/zsh"
        if let out = try? output(shell, ["-l", "-i", "-c", "env -0"], env: env, timeout: 5) {
            for line in out.split(separator: "\0") {
                guard let eq = line.firstIndex(of: "="), !line[..<eq].contains(where: \.isWhitespace) else { continue }
                env[String(line[..<eq])] = String(line[line.index(after: eq)...])
            }
        }
        let home = NSHomeDirectory()
        let path = (env["PATH"] ?? "").split(separator: ":").map(String.init)
        env["PATH"] = (path + ["\(home)/.local/bin", "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"]).reduce(into: [String]()) { if !$0.contains($1) { $0.append($1) } }.joined(separator: ":")
        // Not what launchd gave the app: agentbook would think it runs under something else.
        for k in env.keys where k.hasPrefix("XPC_") || k == "__CFBundleIdentifier" || k == "CLAUDECODE" || k.hasPrefix("CLAUDE_CODE_") { env.removeValue(forKey: k) }
        return env
    }()

    struct Failed: LocalizedError {
        var status: Int32
        var output: String
        var errorDescription: String? {
            let last = output.split(separator: "\n").last.map(String.init) ?? ""
            return last.isEmpty ? "Ended with \(status)." : last
        }
    }

    /// What `path` prints, both streams; throws `Failed` unless it ends with 0.
    static func output(_ path: String, _ args: [String], env: [String: String]? = nil, timeout: TimeInterval = 120) throws -> String {
        let p = Process()
        p.executableURL = URL(fileURLWithPath: path)
        p.arguments = args
        p.environment = env ?? environment
        p.currentDirectoryURL = URL(fileURLWithPath: NSHomeDirectory())
        let pipe = Pipe()
        p.standardOutput = pipe
        p.standardError = pipe
        p.standardInput = FileHandle.nullDevice
        try p.run()
        var data = Data()
        let reading = DispatchQueue(label: "run.read")
        let group = DispatchGroup()
        group.enter()
        reading.async {
            data = pipe.fileHandleForReading.readDataToEndOfFile()
            group.leave()
        }
        if group.wait(timeout: .now() + timeout) == .timedOut { p.terminate() }
        p.waitUntilExit()
        group.wait()
        let text = String(decoding: data, as: UTF8.self)
        guard p.terminationStatus == 0 else { throw Failed(status: p.terminationStatus, output: text) }
        return text
    }

    /// The same, off the main thread.
    static func async(_ path: String, _ args: [String], timeout: TimeInterval = 120) async throws -> String {
        try await Task.detached { try output(path, args, timeout: timeout) }.value
    }
}
