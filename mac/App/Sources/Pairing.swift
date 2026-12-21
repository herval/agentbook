import AgentbookKit
import AppKit
import SwiftUI

/// Pairing, from the page's Add this Mac: it opens agentbook://pair#v1…, which names the hub and a code good once. The
/// Mac claims the code with a new key in its Secure Enclave, both show the same number, and you press Add on the page
/// (server/api/phones.ts in agentbook). As the iPhone app pairs, as a Mac ("macos").
@MainActor
final class Pairing: ObservableObject {
    static let shared = Pairing()
    @Published var link: PairLink?
    @Published var number: String?
    @Published var error: String?
    private var window: NSWindow?
    private var task: Task<Void, Never>?

    /// `beside`: the window with AddMac's sheet on it, whose corner the number goes in, in view beside the sheet.
    func open(_ link: PairLink, beside: NSWindow? = nil) {
        task?.cancel()
        self.link = link
        number = nil
        error = nil
        if window == nil {
            let w = NSWindow(contentViewController: NSHostingController(rootView: PairView(pairing: self)))
            w.styleMask = [.titled, .closable]
            w.isReleasedWhenClosed = false
            window = w
        }
        window?.title = "Add to \(link.name)"
        if let beside, let w = window {
            w.level = .floating
            let f = beside.frame
            w.setFrameTopLeftPoint(NSPoint(x: f.maxX - w.frame.width - 24, y: f.maxY - 56))
            w.orderFrontRegardless()
        } else {
            window?.level = .normal
            Windows.show(window!)
        }
        task = Task { await pair(link) }
    }

    func close() {
        task?.cancel()
        window?.close()
    }

    private func pair(_ link: PairLink) async {
        let store = Model.shared.store
        let id = UUID()
        do {
            let passkey = try store.newPasskey(for: id, site: link.site)
            let poll = try await claim(link, passkey: passkey)
            while true {
                try await Task.sleep(for: .seconds(1))
                let a = try await HubClient(link.url).post("/api/auth/phone/poll", .object(["poll": .string(poll)]))
                switch a.json["state"]?.string {
                case "waiting": continue
                case "added":
                    guard let phone = a.json["phone"]?.string, let s = a.json["session"], let token = s["token"]?.string, let expires = s["expires"]?.string else { throw Trouble("The code ran out.") }
                    var secret = Data(count: 32)
                    guard secret.withUnsafeMutableBytes({ SecRandomCopyBytes(kSecRandomDefault, 32, $0.baseAddress!) }) == errSecSuccess else { throw Trouble("This Mac couldn't make a key.") }
                    close()
                    return Model.shared.added(Hub(id: id, url: link.url, name: link.name, user: a.json["user"]?["name"]?.string ?? "", phone: phone, key: passkey.id, session: token, expires: expires, secret: secret))
                default: throw Trouble("The code ran out. On the page, press Add this Mac again.")
                }
            }
        } catch {
            try? store.remove(id)
            if !(error is CancellationError), !Task.isCancelled { self.error = (error as? URLError).map { _ in "Can't reach \(link.site.host)." } ?? error.localizedDescription }
        }
    }

    /// The code, claimed with this Mac's key, signed for the hub's address. -> what to poll with.
    private func claim(_ link: PairLink, passkey: Passkey) async throws -> String {
        let payload = JSON.object(["v": .number("1"), "kind": .string("phone.pair"), "code": .string(link.code)])
        let sig = try await passkey.sign(payload.canonical, reason: "add this Mac to \(link.name)")
        let spki = passkey.key.spki.base64url
        let body: JSON = .object(["code": .string(link.code), "name": .string(Host.current().localizedName ?? ""), "platform": .string("macos"), "key": .object(["id": .string(passkey.id), "alg": .number("-7"), "spki": .string(spki)]), "sig": try JSON(sig.json)])
        let a = try await HubClient(link.url).post("/api/auth/phone/claim", body)
        guard a.ok, let poll = a.json["poll"]?.string else { throw Trouble(a.error) }
        // Worked out here, not taken from the hub: it's what says this is the Mac you're saying yes to.
        number = pairNumber(code: link.code, spki: spki)
        return poll
    }
}

private struct PairView: View {
    @ObservedObject var pairing: Pairing

    var body: some View {
        VStack(spacing: 16) {
            if let error = pairing.error {
                Text(error).multilineTextAlignment(.center)
            } else if let number = pairing.number {
                Text(number.prefix(3) + " " + number.suffix(3)).font(.system(size: 52, weight: .semibold, design: .monospaced))
                Text("Press Add on the page if this number shows there too.").multilineTextAlignment(.center).foregroundStyle(.secondary)
                ProgressView().controlSize(.small)
            } else {
                ProgressView()
            }
        }
        .padding(28)
        .frame(width: 360)
    }
}
