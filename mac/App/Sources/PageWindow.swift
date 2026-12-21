import AgentbookKit
import AppKit
import WebKit

/// The hub's page in a window, and what the page asks of the Mac (web/lib/shell.ts in agentbook): its key's
/// signature, a sign-in, the badge. As the iPhone app's Page: only that page, at the hub's own address, has any of
/// this, not a frame in it (an agent's artifact) nor anything opened from it. Before this Mac is paired, the page this
/// Mac serves, signed out: its Sign in is the sheet that adds this Mac (AddMac.swift).
@MainActor
final class PageWindow: NSObject, NSWindowDelegate {
    static let shared = PageWindow()
    private(set) var window: NSWindow?
    private var web: WKWebView?
    private var hub: Hub?
    /// The page's origin: the hub's, or the one this Mac serves.
    private var origin: String?
    /// The page on screen, as its address after the #.
    private(set) var showing = ""
    private var address: NSKeyValueObservation?
    var isKey: Bool { window?.isKeyWindow ?? false }
    #if DEBUG
    /// For a test (MenuBar.dump): the page in the window, or the words in place of it.
    var shown: String {
        if let web { return "\(web.url?.absoluteString ?? "nothing yet") \(web.isLoading ? "(loading)" : "\"\(web.title ?? "")\"")" }
        return (window?.contentView?.subviews.first as? NSStackView)?.views.compactMap { ($0 as? NSTextField)?.stringValue ?? ($0 as? NSButton)?.title }.joined(separator: " / ") ?? "closed"
    }
    #endif

    /// The hub's page, at `hash` (the address after the #) or where it was.
    func show(_ hub: Hub, at hash: String?) {
        if self.hub?.id != hub.id || web == nil { make(hub) }
        if let hash { go(hash) }
        Windows.show(window!)
    }

    /// The window: the hub's page, or before this Mac is paired, the one it serves.
    func open() {
        if let hub = Model.shared.hub { return show(hub, at: nil) }
        let page = Runtime.shared.page.flatMap(Site.init)?.origin
        if hub != nil || window == nil || web == nil || origin != page { makeLocal() }
        Windows.show(window!)
    }

    /// agentbook started, stopped or moved: the page before pairing follows.
    func runtimeChanged() {
        guard hub == nil, window?.isVisible ?? false, Model.shared.hub == nil else { return }
        if origin != Runtime.shared.page.flatMap(Site.init)?.origin { makeLocal() }
    }

    func reload(_ hub: Hub) {
        guard web != nil || window?.isVisible ?? false else { return }
        make(hub)
    }

    func forget(_ hub: Hub) {
        if self.hub?.id == hub.id {
            window?.close()
            web = nil
            self.hub = nil
        }
        Task {
            try? await Task.sleep(for: .seconds(2))
            try? await WKWebsiteDataStore.remove(forIdentifier: hub.id)
        }
    }

    private func make(_ hub: Hub) {
        self.hub = hub
        origin = hub.site.origin
        let c = WKWebViewConfiguration()
        c.websiteDataStore = WKWebsiteDataStore(forIdentifier: hub.id)
        c.applicationNameForUserAgent = HubClient.agent
        c.mediaTypesRequiringUserActionForPlayback = []
        c.userContentController.addScriptMessageHandler(Handler(self), contentWorld: .page, name: "agentbook")
        c.userContentController.addUserScript(WKUserScript(source: Self.script(key: hub.key), injectionTime: .atDocumentStart, forMainFrameOnly: true))
        let web = WKWebView(frame: .zero, configuration: c)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.allowsBackForwardNavigationGestures = true
        web.isInspectable = true
        address = web.observe(\.url, options: .new) { [weak self] web, _ in MainActor.assumeIsolated { self?.showing = web.url?.fragment() ?? "" } }
        self.web = web
        frame()
        window?.title = hub.name
        window?.contentView = web
        load(at: showing.isEmpty ? nil : showing)
    }

    /// The page this Mac serves, in a web view of its own that keeps nothing: signed out, so its Sign in is AddMac's.
    /// While agentbook starts, the window says so.
    private func makeLocal() {
        hub = nil
        showing = ""
        address = nil
        frame()
        window?.title = "agentbook"
        guard let page = Runtime.shared.page, let site = Site(page) else {
            origin = nil
            return say(Runtime.shared.state == .stopped ? "agentbook isn't running." : "Starting agentbook…")
        }
        origin = site.origin
        let c = WKWebViewConfiguration()
        c.websiteDataStore = .nonPersistent()
        c.applicationNameForUserAgent = HubClient.agent
        let web = WKWebView(frame: .zero, configuration: c)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.isInspectable = true
        self.web = web
        window?.contentView = web
        web.load(URLRequest(url: URL(string: site.origin + "/")!, timeoutInterval: 20))
    }

    /// Words in place of the page, which is made anew as the window next opens, or with `again`'s button.
    private func say(_ text: String, again: Bool = false) {
        web = nil
        address = nil
        let label = NSTextField(labelWithString: text)
        label.textColor = .secondaryLabelColor
        label.alignment = .center
        let stack = NSStackView(views: [label] + (again ? [NSButton(title: "Try Again", target: self, action: #selector(tryAgain))] : []))
        stack.orientation = .vertical
        stack.spacing = 12
        stack.translatesAutoresizingMaskIntoConstraints = false
        let box = NSView()
        box.addSubview(stack)
        NSLayoutConstraint.activate([stack.centerXAnchor.constraint(equalTo: box.centerXAnchor), stack.centerYAnchor.constraint(equalTo: box.centerYAnchor)])
        window?.contentView = box
    }

    @objc private func tryAgain() {
        if let hub { make(hub) } else { makeLocal() }
    }

    private func frame() {
        guard window == nil else { return }
        let w = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1100, height: 780), styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
        w.titlebarAppearsTransparent = true
        w.titleVisibility = .hidden
        w.isReleasedWhenClosed = false
        w.delegate = self
        w.setFrameAutosaveName("agentbook page")
        if w.frame.origin == .zero { w.center() }
        window = w
    }

    /// What the page finds as `window.agentbookShell` before any of its code runs.
    private static func script(key: String) -> String {
        """
        Object.defineProperty(window, "agentbookShell", { value: Object.freeze({ v: 1, platform: "macos", key: \(JSON.string(key).canonical),
          request: (t, body) => window.webkit.messageHandlers.agentbook.postMessage({ t, body: JSON.stringify(body || {}) }).then((s) => JSON.parse(s), (e) => { throw new Error(typeof e === "string" ? e : (e && e.message) || "The app didn't answer.") }) }) });
        """
    }

    private func load(at hash: String?) {
        guard let hub, let web else { return }
        Task {
            await Self.signIn(hub, in: web.configuration.websiteDataStore)
            var url = hub.site.origin + "/"
            if let hash { url += "#\(hash)" }
            if let u = URL(string: url) { web.load(URLRequest(url: u, timeoutInterval: 20)) }
        }
    }

    /// The hub's sign-in, as the cookie the page would have.
    static func signIn(_ hub: Hub, in store: WKWebsiteDataStore) async {
        var p: [HTTPCookiePropertyKey: Any] = [.name: "agentbook_session", .value: hub.session, .domain: hub.site.host, .path: "/", .init("HttpOnly"): "TRUE", .sameSitePolicy: HTTPCookieStringPolicy.sameSiteLax]
        if hub.site.origin.hasPrefix("https:") { p[.secure] = "TRUE" }
        if let until = Date(iso: hub.expires) { p[.expires] = until }
        if let c = HTTPCookie(properties: p) { await store.httpCookieStore.setCookie(c) }
    }

    private func go(_ hash: String) {
        guard let web else { return }
        if web.url == nil || web.isLoading { return load(at: hash) }
        Task { _ = try? await web.callAsyncJavaScript("location.hash = h", arguments: ["h": hash], contentWorld: .page) }
    }

    private func isHub(_ url: URL) -> Bool { origin != nil && Site(url)?.origin == origin }
    private func isHub(_ o: WKSecurityOrigin) -> Bool {
        var c = URLComponents()
        c.scheme = o.protocol
        c.host = o.host
        if o.port != 0 { c.port = o.port }
        return c.url.map(isHub) ?? false
    }

    // MARK: What the page asks

    fileprivate func answer(_ message: WKScriptMessage) async throws -> JSON {
        guard var hub, message.frameInfo.isMainFrame, isHub(message.frameInfo.securityOrigin), message.webView === web else { throw Trouble("Only agentbook's own page can ask that.") }
        guard let m = message.body as? [String: Any], let t = m["t"] as? String, let text = m["body"] as? String, let body = try? JSON(text) else { throw Trouble(Self.older) }
        let store = Model.shared.store
        switch t {
        case "sign":
            let request = try SignRequest(body["what"]?.string ?? "", hub: hub.name)
            let keys = (body["keys"]?.array ?? []).compactMap(\.string)
            return try JSON(try await store.sign(request, hub: hub, keys: keys, hours: body["hours"]?.int ?? 0, ask: true).json)
        case "session":
            guard let s = store.session(hub), s.good(hours: 24) else { return .null }
            return .object(["expires": .string(s.envelope.expires)])
        case "forget":
            try store.endSession(hub)
        case "signin":
            hub = try await Model.shared.signIn(hub)
            self.hub = hub
            if let web { await Self.signIn(hub, in: web.configuration.websiteDataStore) }
        case "badge":
            Notifier.shared.badge(max(0, body["n"]?.int ?? 0))
        case "theme":
            window?.appearance = ["light": NSAppearance(named: .aqua), "dark": NSAppearance(named: .darkAqua)][body["theme"]?.string ?? ""] ?? nil
        case "icon":
            Model.shared.use(theme: body["theme"]?.string)
        case "hubs":
            MenuBar.shared.open()
        case "notifications":
            Notifier.shared.settings()
        default:
            throw Trouble(Self.older)
        }
        return .object([:])
    }

    private static let older = "agentbook for Mac is older than the page: update agentbook for Mac."

    func windowWillClose(_ notification: Notification) { Windows.closed() }
}

/// The web view keeps its handler, and the handler would keep the window.
private final class Handler: NSObject, WKScriptMessageHandlerWithReply {
    weak var page: PageWindow?
    init(_ page: PageWindow) { self.page = page }

    @MainActor
    func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage) async -> (Any?, String?) {
        guard let page else { return (nil, "agentbook for Mac closed the page.") }
        do { return (try await page.answer(message).canonical, nil) } catch { return (nil, error.localizedDescription) }
    }
}

extension PageWindow: WKNavigationDelegate {
    func webView(_ web: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        if action.shouldPerformDownload { return .download }
        guard let url = action.request.url, action.targetFrame?.isMainFrame ?? false else { return .allow }
        // This window shows the hub's page and nothing else.
        if isHub(url), url.path() == "/" || url.path().isEmpty { return .allow }
        // Signing in, before this Mac is paired: Google's sign-in doesn't work in a web view, and the sheet adds the Mac.
        if hub == nil, isHub(url), url.path().hasPrefix("/api/auth/relay/start") {
            AddMac.shared.start()
            return .cancel
        }
        openElsewhere(url)
        return .cancel
    }

    func webView(_ web: WKWebView, decidePolicyFor response: WKNavigationResponse) async -> WKNavigationResponsePolicy {
        let http = response.response as? HTTPURLResponse
        let attached = http?.value(forHTTPHeaderField: "content-disposition")?.lowercased().hasPrefix("attachment") ?? false
        return attached || !response.canShowMIMEType ? .download : .allow
    }

    /// Out of reach (Tailscale is off, say) with nothing on screen yet: said, not a blank window.
    func webView(_ web: WKWebView, didFailProvisionalNavigation _: WKNavigation!, withError error: any Error) {
        let e = error as NSError
        guard web === self.web, e.domain == NSURLErrorDomain, e.code != NSURLErrorCancelled, web.backForwardList.currentItem == nil else { return }
        say("\(origin.flatMap(URL.init(string:))?.host() ?? "The page") is out of reach.", again: true)
    }

    func webViewWebContentProcessDidTerminate(_ web: WKWebView) { hub == nil ? makeLocal() : load(at: showing.isEmpty ? nil : showing) }
    func webView(_ web: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = self }
    func webView(_ web: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { download.delegate = self }
}

extension PageWindow: WKUIDelegate {
    /// A link that wants a window of its own: in the browser (the hub's files too, signed in there as the person is).
    func webView(_ web: WKWebView, createWebViewWith _: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures _: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url { openElsewhere(url) }
        return nil
    }

    private func openElsewhere(_ url: URL) {
        if isHub(url), url.path() == "/" || url.path().isEmpty { return go(url.fragment() ?? "/") }
        NSWorkspace.shared.open(url)
    }

    func webView(_ web: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame _: WKFrameInfo) async {
        let a = NSAlert()
        a.messageText = message
        if let window { await a.beginSheetModal(for: window) } else { a.runModal() }
    }

    func webView(_ web: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame _: WKFrameInfo) async -> Bool {
        let a = NSAlert()
        a.messageText = message
        a.addButton(withTitle: "OK")
        a.addButton(withTitle: "Cancel")
        let r = window != nil ? await a.beginSheetModal(for: window!) : a.runModal()
        return r == .alertFirstButtonReturn
    }

    func webView(_ web: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame _: WKFrameInfo) async -> [URL]? {
        let p = NSOpenPanel()
        p.allowsMultipleSelection = parameters.allowsMultipleSelection
        p.canChooseDirectories = parameters.allowsDirectories
        return p.runModal() == .OK ? p.urls : nil
    }

    /// The hub's page may use the camera and the microphone, once macOS has asked; a frame in it may not.
    func webView(_ web: WKWebView, decideMediaCapturePermissionsFor origin: WKSecurityOrigin, initiatedBy frame: WKFrameInfo, type _: WKMediaCaptureType) async -> WKPermissionDecision {
        frame.isMainFrame && isHub(origin) ? .grant : .deny
    }
}

/// A file from a thread: into Downloads, then shown in the Finder.
extension PageWindow: WKDownloadDelegate {
    func download(_ download: WKDownload, decideDestinationUsing _: URLResponse, suggestedFilename name: String) async -> URL? {
        let dir = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask)[0]
        let base = (name as NSString).lastPathComponent
        var file = dir.appending(path: base)
        var n = 2
        while FileManager.default.fileExists(atPath: file.path) {
            file = dir.appending(path: "\((base as NSString).deletingPathExtension) \(n)" + ((base as NSString).pathExtension.isEmpty ? "" : ".\((base as NSString).pathExtension)"))
            n += 1
        }
        return file
    }

    func download(_ download: WKDownload, didFailWithError error: any Error, resumeData _: Data?) {
        Model.shared.alert("Couldn't download: \(error.localizedDescription)")
    }

    func downloadDidFinish(_ download: WKDownload) {
        if let url = download.progress.fileURL { NSWorkspace.shared.activateFileViewerSelecting([url]) }
    }
}

/// The app is in the menu bar, with no Dock icon, until one of its windows is open.
@MainActor
enum Windows {
    static func show(_ w: NSWindow) {
        NSApp.setActivationPolicy(.regular)
        w.makeKeyAndOrderFront(nil)
        NSApp.activate()
    }

    static func closed() {
        DispatchQueue.main.async {
            if !NSApp.windows.contains(where: { $0.isVisible && $0.styleMask.contains(.titled) }) { NSApp.setActivationPolicy(.accessory) }
        }
    }
}
