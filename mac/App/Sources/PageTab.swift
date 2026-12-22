import AgentbookKit
import AppKit
import WebKit

/// One tab of the app's window: the page in a web view of its own, and what the page asks of the Mac (web/lib/shell.ts in
/// agentbook): its key's signature, a sign-in, the badge. As the iPhone app's Page: only that page, at the hub's own
/// address, has any of this, not a frame in it (an agent's artifact) nor anything opened from it.
@MainActor
final class PageTab: NSObject {
    let id = UUID().uuidString
    /// Where the tab is in the window: the page, or what's said while there's none.
    let view = NSView()
    private var window: NSWindow { PageWindow.shared.window }
    private(set) var title = "agentbook"
    private(set) var hub: Hub?
    private var web: WKWebView?
    /// The page's origin: the hub's, or the one this Mac serves.
    private(set) var origin: String?
    /// The page on screen, as its address after the #.
    private(set) var showing = ""
    private var watching: [NSKeyValueObservation] = []

    /// The hub's page, at `hash` (the address after the #).
    func show(_ hub: Hub, at hash: String?) {
        self.hub = hub
        origin = hub.site.origin
        let c = WKWebViewConfiguration()
        c.websiteDataStore = WKWebsiteDataStore(forIdentifier: hub.id)
        c.mediaTypesRequiringUserActionForPlayback = []
        c.userContentController.addScriptMessageHandler(Handler(self), contentWorld: .page, name: "agentbook")
        c.userContentController.addUserScript(WKUserScript(source: Self.script(key: hub.key), injectionTime: .atDocumentStart, forMainFrameOnly: true))
        showing = hash ?? ""
        title = hub.name
        put(c).allowsBackForwardNavigationGestures = true
        load(at: hash)
    }

    /// The page this Mac serves, in a web view of its own that keeps nothing: signed out, so its Sign in is AddMac's.
    /// While agentbook starts, the window says so.
    func showLocal() {
        hub = nil
        showing = ""
        title = "agentbook"
        guard let page = Runtime.shared.page, let site = Site(page) else {
            origin = nil
            return say(Runtime.shared.state == .stopped ? "agentbook isn't running." : "Starting agentbook…")
        }
        origin = site.origin
        let c = WKWebViewConfiguration()
        c.websiteDataStore = .nonPersistent()
        put(c).load(URLRequest(url: URL(string: site.origin + "/")!, timeoutInterval: 20))
    }

    /// Words in place of the page, which is made anew as the window next opens, or with `again`'s button.
    private func say(_ text: String, again: Bool = false) {
        clear()
        let label = NSTextField(labelWithString: text)
        label.textColor = .secondaryLabelColor
        label.alignment = .center
        let stack = NSStackView(views: [label] + (again ? [NSButton(title: "Try Again", target: self, action: #selector(tryAgain))] : []))
        stack.orientation = .vertical
        stack.spacing = 12
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        NSLayoutConstraint.activate([stack.centerXAnchor.constraint(equalTo: view.centerXAnchor), stack.centerYAnchor.constraint(equalTo: view.centerYAnchor)])
    }

    @objc private func tryAgain() {
        if let hub { show(hub, at: place) } else { showLocal() }
    }

    #if DEBUG
    var shown: String {
        if let web { return "\(web.url?.absoluteString ?? "nothing yet") \(web.isLoading ? "(loading)" : "\"\(web.title ?? "")\"")" }
        return (view.subviews.first as? NSStackView)?.views.compactMap { ($0 as? NSTextField)?.stringValue ?? ($0 as? NSButton)?.title }.joined(separator: " / ") ?? "closed"
    }
    #endif

    /// Where to load the page again: where it was, if anywhere.
    var place: String? { showing.isEmpty ? nil : showing }

    /// The page's web view, gone with what it was doing.
    func clear() {
        watching = []
        web?.stopLoading()
        web = nil
        for v in view.subviews { v.removeFromSuperview() }
    }

    var empty: Bool { web == nil }

    private func put(_ c: WKWebViewConfiguration) -> WKWebView {
        clear()
        c.applicationNameForUserAgent = HubClient.agent
        c.userContentController.addScriptMessageHandler(Handler(self), contentWorld: Self.barWorld, name: Self.bar)
        c.userContentController.addUserScript(WKUserScript(source: Self.barScript, injectionTime: .atDocumentStart, forMainFrameOnly: true, in: Self.barWorld))
        let web = WKWebView(frame: .zero, configuration: c)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.isInspectable = true
        watching = [
            web.observe(\.url) { [weak self] web, _ in MainActor.assumeIsolated { self?.showing = web.url?.fragment() ?? "" } },
            // The tab's name is the page's, without its count of what needs you.
            web.observe(\.title) { [weak self] web, _ in MainActor.assumeIsolated { self?.named(web.title ?? "") } },
        ]
        web.frame = view.bounds
        web.autoresizingMask = [.width, .height]
        view.addSubview(web)
        self.web = web
        return web
    }

    /// The keyboard goes to the page.
    func focus() { if let web { web.window?.makeFirstResponder(web) } }

    private func named(_ title: String) {
        let name = title.replacing(#/^(\(\d+\)|•) /#, with: "")
        guard !name.isEmpty, name != self.title else { return }
        self.title = name
        PageWindow.shared.told()
    }

    // MARK: The window's top

    /// The tabs, for the page to draw in its top bar (web/components/MacTabs.tsx).
    func say(tabs: JSON) {
        guard hub != nil else { return }
        web?.evaluateJavaScript("window.dispatchEvent(new CustomEvent('agentbook-tabs', { detail: \(tabs.canonical) }))", in: nil, in: .page)
    }

    /// `data-mac-bar` on the page while the window's buttons are on it (not in full screen): its top bar leaves them room (agentbook.css).
    func mark() {
        web?.evaluateJavaScript("document.documentElement.toggleAttribute('data-mac-bar', \(PageWindow.shared.barOnPage))", in: nil, in: Self.barWorld)
    }

    static let bar = "agentbookBar"
    private static let barWorld = WKContentWorld.world(name: "agentbook bar")
    /// A web view keeps every click, so the page's top bar has to say when one is for the window: on the bar, or the
    /// window's top edge, and not on anything to press there.
    private static let barScript = """
        document.documentElement?.setAttribute("data-mac-bar", "");
        document.addEventListener("mousedown", (e) => {
          const t = e.target;
          if (e.button || e.ctrlKey || !(t instanceof Element) || !document.documentElement.hasAttribute("data-mac-bar")) return;
          if (!t.closest(".top") && e.clientY > 28) return;
          if (t.closest("a, button, input, textarea, select, label, summary, [contenteditable], [role=button], [role=menu], [role=listbox], [draggable=true]")) return;
          e.preventDefault();
          window.webkit.messageHandlers.\(bar).postMessage(e.detail);
        }, true);
        """

    fileprivate func drag(_ message: WKScriptMessage) -> Any? {
        guard message.frameInfo.isMainFrame, message.webView === web, let clicks = message.body as? Int else { return nil }
        if clicks == 2 {
            // What a double click on a title bar does, as System Settings says.
            switch UserDefaults.standard.string(forKey: "AppleActionOnDoubleClick") {
            case "None": break
            case "Minimize": window.performMiniaturize(nil)
            default: window.performZoom(nil)
            }
        } else if NSEvent.pressedMouseButtons & 1 == 1, let down = (window as? PageNSWindow)?.down {
            window.performDrag(with: down)
        }
        return nil
    }

    /// What the page finds as `window.agentbookShell` before any of its code runs.
    private static func script(key: String) -> String {
        """
        Object.defineProperty(window, "agentbookShell", { value: Object.freeze({ v: 1, platform: "macos", key: \(JSON.string(key).canonical),
          request: (t, body) => window.webkit.messageHandlers.agentbook.postMessage({ t, body: JSON.stringify(body || {}) }).then((s) => JSON.parse(s), (e) => { throw new Error(typeof e === "string" ? e : (e && e.message) || "The app didn't answer.") }) }) });
        """
    }

    func signedIn(_ hub: Hub) { if self.hub?.id == hub.id { self.hub = hub } }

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

    func go(_ hash: String) {
        guard let web else { return }
        if web.url == nil || web.isLoading { return load(at: hash) }
        Task { _ = try? await web.callAsyncJavaScript("location.hash = h", arguments: ["h": hash], contentWorld: .page) }
    }

    private func isHub(_ url: URL) -> Bool { origin != nil && Site(url)?.origin == origin }
    private func isPage(_ url: URL) -> Bool { isHub(url) && (url.path().isEmpty || url.path() == "/") }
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
            PageWindow.shared.signedIn(hub)
            if let web { await Self.signIn(hub, in: web.configuration.websiteDataStore) }
        case "badge":
            Notifier.shared.badge(max(0, body["n"]?.int ?? 0))
        case "theme":
            window.appearance = ["light": NSAppearance(named: .aqua), "dark": NSAppearance(named: .darkAqua)][body["theme"]?.string ?? ""] ?? nil
        case "icon":
            Model.shared.use(theme: body["theme"]?.string)
        case "tabs":
            let tabs = PageWindow.shared
            switch body["act"]?.string {
            case "new": tabs.newTab()
            case "pick": tabs.pick(body["id"]?.string ?? "")
            case "close": tabs.close(body["id"]?.string ?? "")
            default: break
            }
            return .object(["tabs": tabs.list])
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
}

/// The web view keeps its handler, and the handler would keep the window.
private final class Handler: NSObject, WKScriptMessageHandlerWithReply {
    weak var page: PageTab?
    init(_ page: PageTab) { self.page = page }

    @MainActor
    func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage) async -> (Any?, String?) {
        guard let page else { return (nil, "agentbook for Mac closed the page.") }
        if message.name == PageTab.bar { return (page.drag(message), nil) }
        do { return (try await page.answer(message).canonical, nil) } catch { return (nil, error.localizedDescription) }
    }
}

extension PageTab: WKNavigationDelegate {
    func webView(_: WKWebView, didCommit _: WKNavigation!) { mark() }

    /// Answered at once: to a new place in the same page, WebKit goes anyway when the answer is late.
    func webView(_ web: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) { decisionHandler(policy(action)) }

    private func policy(_ action: WKNavigationAction) -> WKNavigationActionPolicy {
        if action.shouldPerformDownload { return .download }
        guard let url = action.request.url, action.targetFrame?.isMainFrame ?? false else { return .allow }
        // This window shows the hub's page and nothing else. A ⌘-click opens a tab behind this one, as in a browser.
        if isPage(url) {
            guard hub != nil, action.navigationType == .linkActivated, action.modifierFlags.contains(.command) else { return .allow }
            PageWindow.shared.newTab(at: url.fragment(), behind: !action.modifierFlags.contains(.shift))
            return .cancel
        }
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

    func webViewWebContentProcessDidTerminate(_ web: WKWebView) { hub == nil ? showLocal() : load(at: place) }
    func webView(_ web: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = self }
    func webView(_ web: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { download.delegate = self }
}

extension PageTab: WKUIDelegate {
    /// A link that wants a window of its own: the hub's page in a new tab, anything else in the browser (the hub's files
    /// too, signed in there as the person is).
    func webView(_ web: WKWebView, createWebViewWith _: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures _: WKWindowFeatures) -> WKWebView? {
        guard let url = action.request.url else { return nil }
        if hub != nil, isPage(url) { PageWindow.shared.newTab(at: url.fragment(), behind: false) } else { openElsewhere(url) }
        return nil
    }

    private func openElsewhere(_ url: URL) {
        if isPage(url) { return go(url.fragment() ?? "/") }
        NSWorkspace.shared.open(url)
    }

    func webView(_ web: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame _: WKFrameInfo) async {
        let a = NSAlert()
        a.messageText = message
        await a.beginSheetModal(for: window)
    }

    func webView(_ web: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame _: WKFrameInfo) async -> Bool {
        let a = NSAlert()
        a.messageText = message
        a.addButton(withTitle: "OK")
        a.addButton(withTitle: "Cancel")
        return await a.beginSheetModal(for: window) == .alertFirstButtonReturn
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
extension PageTab: WKDownloadDelegate {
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
