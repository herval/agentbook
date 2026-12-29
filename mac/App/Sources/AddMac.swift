import AgentbookKit
import AppKit
import AuthenticationServices
import CryptoKit

/// Signing in to a server, which adds this Mac there, with no browser: its page, in a sign-in sheet on the app's
/// window, at #/add-mac/<hash> (web/views/auth/AddMac.tsx in agentbook). The relay's sign-in and your passkeys work in the
/// sheet, not in the window's web view. The hash is of a secret only this app has, which collects the pairing's link
/// from the hub (POST /api/auth/phone/link in server/api/phones.ts); from there it's the pairing the page's Add this
/// Mac starts (Pairing.swift), its number beside the sheet. The sheet closes on agentbook://added.
@MainActor
final class AddMac: NSObject, ASWebAuthenticationPresentationContextProviding {
    static let shared = AddMac()
    private var session: ASWebAuthenticationSession?
    private var task: Task<Void, Never>?
    private var trying = false

    var going: Bool { trying || session != nil }

    /// `server`: the one picked, or this Mac's.
    func start(_ server: Servers.Server? = nil) async {
        guard !going, let page = (server?.here ?? true ? Runtime.shared.page : nil) ?? server?.page else { return }
        PageWindow.last.open()
        trying = true
        // The sheet would only show a browser's own error.
        let there = try? await URLSession.shared.data(for: URLRequest(url: page.appending(path: "api/health"), cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 8))
        trying = false
        guard there != nil else { return Model.shared.alert("Can't reach \(server?.name ?? page.host() ?? "agentbook").") }
        sheet(page)
    }

    private func sheet(_ page: URL) {
        var bytes = Data(count: 32)
        guard bytes.withUnsafeMutableBytes({ SecRandomCopyBytes(kSecRandomDefault, 32, $0.baseAddress!) }) == errSecSuccess else { return }
        let secret = bytes.base64url
        let hash = Data(SHA256.hash(data: Data(secret.utf8))).base64url
        var c = URLComponents(url: page, resolvingAgainstBaseURL: false)
        c?.path = "/"
        c?.fragment = "/add-mac/\(hash)"
        guard let url = c?.url else { return }
        let s = ASWebAuthenticationSession(url: url, callbackURLScheme: "agentbook") { url, _ in
            Task { @MainActor in AddMac.shared.ended(added: url != nil) }
        }
        s.presentationContextProvider = self
        s.prefersEphemeralWebBrowserSession = false
        session = s
        task = Task { await collect(secret, from: page) }
        if !s.start() {
            // No sheet: the same page in the browser, and the link collected all the same, for as long as a code lasts.
            session = nil
            NSWorkspace.shared.open(url)
            let t = task
            Task {
                try? await Task.sleep(for: .seconds(600))
                t?.cancel()
            }
        }
    }

    /// The pairing is done: the sheet goes, if the page didn't close it.
    func close() {
        let s = session
        ended(added: true)
        s?.cancel()
    }

    private func ended(added: Bool) {
        guard session != nil else { return }
        session = nil
        task?.cancel()
        task = nil
        // Closed before you said yes: that pairing is over.
        if !added { Pairing.shared.close() }
        PageWindow.follow()
    }

    /// Each link the page makes for this app (a new one as each runs out), to pair with. Only one for that page: this
    /// Mac's key would sign for another.
    private func collect(_ secret: String, from page: URL) async {
        var last = ""
        while !Task.isCancelled {
            if let a = try? await HubClient(page).post("/api/auth/phone/link", .object(["secret": .string(secret)])), a.json["state"]?.string == "ready", let text = a.json["link"]?.string, text != last, let link = PairLink(text), link.site == Site(page) {
                last = text
                Pairing.shared.open(link, beside: PageWindow.last.window)
            }
            try? await Task.sleep(for: .seconds(1))
        }
    }

    func presentationAnchor(for _: ASWebAuthenticationSession) -> ASPresentationAnchor {
        PageWindow.last.window
    }
}
