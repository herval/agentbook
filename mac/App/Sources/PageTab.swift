import AgentbookKit
import AppKit
import WebKit

/// One tab of the app's window: a window of its own to macOS, with the page in it, and what the page asks of the Mac
/// (web/lib/shell.ts in agentbook): its key's signature, a sign-in, the badge. As the iPhone app's Page: only that page,
/// at the hub's own address, has any of this, not a frame in it (an agent's artifact) nor anything opened from it.
@MainActor
final class PageTab: NSObject, NSWindowDelegate {
    let window: NSWindow
    private(set) var hub: Hub?
    private var web: WKWebView?
    /// The page's origin: the hub's, or the one this Mac serves.
    private(set) var origin: String?
    /// The page on screen, as its address after the #.
    private(set) var showing = ""
    private var watching: [NSKeyValueObservation] = []
    private var layout: NSKeyValueObservation?
    private var top: NSLayoutConstraint?
    static let frameName = "agentbook page"

    override init() {
        window = TabWindow(contentRect: NSRect(x: 0, y: 0, width: 1100, height: 780), styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
        super.init()
        window.titlebarAppearsTransparent = true
        window.titleVisibility = .hidden
        window.toolbarStyle = .unified
        window.isReleasedWhenClosed = false
        window.tabbingIdentifier = Self.frameName
        window.tabbingMode = .preferred
        window.delegate = self
        if !window.setFrameUsingName(Self.frameName) { window.center() }
        // The tabs' bar coming and going changes what's left for the page.
        layout = window.observe(\.contentLayoutRect) { [weak self] _, _ in DispatchQueue.main.async { self?.fit() } }
        fit()
    }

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
        window.title = hub.name
        put(c).allowsBackForwardNavigationGestures = true
        load(at: hash)
    }

    /// The page this Mac serves, in a web view of its own that keeps nothing: signed out, so its Sign in is AddMac's.
    /// While agentbook starts, the window says so.
    func showLocal() {
        hub = nil
        showing = ""
        window.title = "agentbook"
        guard let page = Runtime.shared.localPage, let site = Site(page) else {
            origin = nil
            clear()
            let say = NSTextField(labelWithString: Runtime.shared.state == .stopped ? "agentbook isn't running." : "Starting agentbook…")
            say.textColor = .secondaryLabelColor
            say.alignment = .center
            let box = NSView()
            say.translatesAutoresizingMaskIntoConstraints = false
            box.addSubview(say)
            NSLayoutConstraint.activate([say.centerXAnchor.constraint(equalTo: box.centerXAnchor), say.centerYAnchor.constraint(equalTo: box.centerYAnchor)])
            window.contentView = box
            return
        }
        origin = site.origin
        let c = WKWebViewConfiguration()
        c.websiteDataStore = .nonPersistent()
        put(c).load(URLRequest(url: URL(string: site.origin + "/")!, timeoutInterval: 20))
    }

    /// The page's web view, gone with what it was doing.
    func clear() {
        watching = []
        top = nil
        web?.stopLoading()
        web = nil
        window.contentView = NSView()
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
        let box = NSView()
        web.translatesAutoresizingMaskIntoConstraints = false
        box.addSubview(web)
        let top = web.topAnchor.constraint(equalTo: box.topAnchor)
        NSLayoutConstraint.activate([top, web.leadingAnchor.constraint(equalTo: box.leadingAnchor), web.trailingAnchor.constraint(equalTo: box.trailingAnchor), web.bottomAnchor.constraint(equalTo: box.bottomAnchor)])
        self.top = top
        self.web = web
        window.contentView = box
        window.makeFirstResponder(web)
        fit()
        return web
    }

    private func named(_ title: String) {
        let name = title.replacing(#/^(\(\d+\)|•) /#, with: "")
        if !name.isEmpty { window.title = name }
    }

    // MARK: The window's top

    /// The page's own top bar is the window's: the close, minimize and zoom buttons are on it, and it moves the window.
    /// With tabs, macOS draws a title bar and the tabs' bar, and the page is under both.
    private var onPage: Bool { !(window.tabGroup?.isTabBarVisible ?? false) && !window.styleMask.contains(.fullScreen) }

    private func fit() {
        // An empty toolbar makes the title bar as tall as the page's top bar, so the buttons are in its middle.
        if onPage, window.toolbar == nil { window.toolbar = NSToolbar() }
        if !onPage, window.toolbar != nil { window.toolbar = nil }
        let tabs = window.tabGroup?.isTabBarVisible ?? false
        let bar = tabs ? max(0, (window.contentView?.frame.height ?? 0) - window.contentLayoutRect.maxY) : 0
        if let top, top.constant != bar { top.constant = bar }
        mark()
    }

    /// `data-mac-bar` on the page while the window's buttons are on it: its top bar leaves them room (agentbook.css).
    fileprivate func mark() {
        web?.evaluateJavaScript("document.documentElement.toggleAttribute('data-mac-bar', \(onPage))", in: nil, in: Self.barWorld)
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
        } else if NSEvent.pressedMouseButtons & 1 == 1, let down = (window as? TabWindow)?.down {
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

    func windowDidBecomeKey(_: Notification) { PageWindow.shared.used(self) }
    func windowDidMove(_: Notification) { window.saveFrame(usingName: Self.frameName) }
    func windowDidEndLiveResize(_: Notification) { window.saveFrame(usingName: Self.frameName) }
    func windowDidEnterFullScreen(_: Notification) { fit() }
    func windowDidExitFullScreen(_: Notification) { fit() }
    func windowWillClose(_: Notification) {
        PageWindow.shared.closed(self)
        Windows.closed()
    }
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

    func webViewWebContentProcessDidTerminate(_ web: WKWebView) { hub == nil ? showLocal() : load(at: showing.isEmpty ? nil : showing) }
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
