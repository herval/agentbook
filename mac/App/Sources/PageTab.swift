import AgentbookKit
import AppKit
import SwiftUI
import WebKit

/// What a tab shows with no hub's page to show.
enum Instead: Equatable {
    /// The page this Mac serves, signed out.
    case page(URL)
    case servers([Servers.Server])
    case words(String, Fix?)

    /// The button under the words.
    enum Fix: Equatable {
        case start(String)
        case use(Servers.Server)
        case again

        var title: String {
            switch self {
            case .start(let title): title
            case .use(let server): "Use \(server.name)"
            case .again: "Try Again"
            }
        }
    }

    /// Before this Mac is signed in anywhere: the servers to pick from, or with this Mac's alone, its page. Not as the app
    /// starts agentbook: what runs then may be about to give way to a new version.
    @MainActor static var signedOut: Instead {
        let servers = Servers.shared.list
        if servers.contains(where: { !$0.here }) { return .servers(servers) }
        let runtime = Runtime.shared
        if runtime.down || runtime.state == .starting { return .words(runtime.says ?? "agentbook isn't running.", runtime.starts.map(Fix.start)) }
        guard let page = runtime.page, Site(page) != nil else { return .words("agentbook has no page on this Mac.", nil) }
        return .page(page)
    }

    /// While `hub` is out of reach: another server to use. This Mac's only has to start, unless you turned it off.
    @MainActor static func away(_ hub: Hub) -> Instead {
        let (servers, runtime) = (Servers.shared, Runtime.shared)
        let down = runtime.down && servers.server(hub)?.here ?? false
        let own = down ? runtime.starts.map(Fix.start) : .again
        let starts = down && (runtime.state == .starting || runtime.state == .stopped)
        return .words(servers.away(hub), starts ? own : servers.other(than: hub).map(Fix.use) ?? own)
    }
}

/// One tab of a window of the app: the page in a web view of its own, and what the page asks of the Mac (web/lib/shell.ts in
/// agentbook): its key's signature, a sign-in, the badge. As the iPhone app's Page: only that page, at the hub's own
/// address, has any of this, not a frame in it (an agent's artifact) nor anything opened from it.
@MainActor
final class PageTab: NSObject {
    let id = UUID().uuidString
    /// Where the tab is in the window: the page, or what's said while there's none.
    let view = NSView()
    /// Its window; none once it's closed.
    private weak var owner: PageWindow?
    private(set) var title = "agentbook"
    private(set) var hub: Hub?
    private var web: WKWebView?
    /// The page's origin: the hub's, or the one this Mac serves.
    private(set) var origin: String?
    /// The page on screen, as its address after the #.
    private(set) var showing = ""
    /// The page's mode, filters and sort, as text only the page reads (web/lib/tab-prefs.ts). Each tab has its own.
    var prefs: String?
    private var watching: [NSKeyValueObservation] = []
    private(set) var instead: Instead?
    /// Its hub is out of reach.
    var lost: Bool { hub != nil && instead != nil }
    /// Whether there's something to see: the page, as barScript says it, or what's in place of it.
    private(set) var drawn = false {
        didSet { if drawn, !oldValue { owner?.drew(self) } }
    }

    init(in owner: PageWindow) { self.owner = owner }

    /// The hub's page at `place`, not loaded until the tab is in front (PageWindow.bring): one from the last launch, from
    /// the hub used before, or closed and opened again.
    func wait(_ hub: Hub, at place: String, title: String) {
        clear()
        self.hub = hub
        showing = place
        self.title = title
    }

    /// The hub's page, at `hash` (the address after the #).
    func show(_ hub: Hub, at hash: String?) {
        // Where it was already, it keeps its name while it loads.
        if self.hub?.id != hub.id || hash != place { title = Servers.shared.name(hub) }
        self.hub = hub
        origin = hub.site.origin
        let c = WKWebViewConfiguration()
        c.websiteDataStore = WKWebsiteDataStore(forIdentifier: hub.id)
        c.mediaTypesRequiringUserActionForPlayback = []
        c.userContentController.addScriptMessageHandler(Handler(self), contentWorld: .page, name: "agentbook")
        c.userContentController.addUserScript(WKUserScript(source: Self.script(key: hub.key, prefs: prefs), injectionTime: .atDocumentStart, forMainFrameOnly: true))
        showing = hash ?? ""
        put(c).allowsBackForwardNavigationGestures = true
        load(at: hash)
    }

    /// What there is before this Mac is signed in anywhere.
    func showSignedOut() {
        hub = nil
        showing = ""
        title = "agentbook"
        show(.signedOut)
    }

    private func show(_ what: Instead) {
        switch what {
        case .page(let page):
            // In a web view of its own that keeps nothing: signed out, so its Sign in is AddMac's.
            origin = Site(page)?.origin
            let c = WKWebViewConfiguration()
            c.websiteDataStore = .nonPersistent()
            if let origin, let url = URL(string: origin + "/") { put(c).load(URLRequest(url: url, timeoutInterval: 20)) }
        case .servers(let servers):
            clear()
            let list = NSHostingView(rootView: ServerList(servers: servers))
            list.sizingOptions = []
            list.frame = view.bounds
            list.autoresizingMask = [.width, .height]
            view.addSubview(list)
            drawn = true
        case .words(let text, let fix):
            clear()
            let label = NSTextField(wrappingLabelWithString: text)
            label.textColor = .secondaryLabelColor
            label.alignment = .center
            let stack = NSStackView(views: [label])
            if let fix {
                let button = NSButton(title: fix.title, target: self, action: #selector(press))
                button.keyEquivalent = "\r"
                stack.addArrangedSubview(button)
            }
            stack.orientation = .vertical
            stack.spacing = 12
            stack.translatesAutoresizingMaskIntoConstraints = false
            view.addSubview(stack)
            NSLayoutConstraint.activate([stack.centerXAnchor.constraint(equalTo: view.centerXAnchor), stack.centerYAnchor.constraint(equalTo: view.centerYAnchor), stack.widthAnchor.constraint(lessThanOrEqualToConstant: 420)])
            drawn = true
        }
        instead = what
    }

    @objc private func press() {
        guard case .words(_, let fix?) = instead else { return }
        switch fix {
        case .start: Task { await Runtime.shared.start() }
        case .use(let server): Task { await Servers.shared.use(server) }
        case .again: tryAgain()
        }
    }

    func tryAgain() {
        if let hub { show(hub, at: place) } else { showSignedOut() }
    }

    /// What's in place of the page, as things are now.
    func follow() {
        guard let hub else {
            if Model.shared.hub == nil, instead != .signedOut { showSignedOut() }
            return
        }
        guard lost else { return }
        // This Mac's agentbook runs again.
        if Runtime.shared.page != nil, Servers.shared.server(hub)?.here ?? false { return tryAgain() }
        if instead != .away(hub) { show(.away(hub)) }
    }

    #if DEBUG
    var shown: String {
        switch instead {
        case .servers(let servers): return "Server: " + servers.map { "\($0.name) (\($0.note))" }.joined(separator: ", ")
        case .words(let text, let fix): return [text, fix?.title].compactMap { $0 }.joined(separator: " / ")
        default:
            guard let web else { return "closed" }
            return "\(web.url?.absoluteString ?? "nothing yet") \(web.isLoading ? "(loading)" : "\"\(web.title ?? "")\"")"
        }
    }
    #endif

    /// Where to load the page again: where it was, if anywhere.
    var place: String? { showing.isEmpty ? nil : showing }

    /// The page's web view, gone with what it was doing.
    func clear() {
        watching = []
        web?.stopLoading()
        web = nil
        instead = nil
        drawn = false
        for v in view.subviews { v.removeFromSuperview() }
    }

    var empty: Bool { web == nil }
    /// Loading the page again would lose something, words you're writing, say (agentbookBusy in web/main.tsx). A page
    /// from before that doesn't say.
    func busy() async -> Bool { await (try? web?.callAsyncJavaScript("return !!window.agentbookBusy?.()", contentWorld: .page)) as? Bool ?? false }

    /// The page starts a thread, with the keyboard in its box (web/components/HoldKeys.tsx). False from one that's still
    /// loading, or from before that.
    func newThread() async -> Bool {
        await (try? web?.callAsyncJavaScript("return !window.dispatchEvent(new CustomEvent('agentbook-new-thread', { cancelable: true }))", contentWorld: .page)) as? Bool ?? false
    }

    /// The page's own find bar (web/components/FindBar.tsx). ⌘F reaches the page by itself; this is for the Edit menu, and
    /// for a key pressed in a frame, which the page doesn't hear.
    func find(_ by: Int) {
        web?.evaluateJavaScript("window.dispatchEvent(new CustomEvent('agentbook-find', { detail: \(by), cancelable: true }))", in: nil, in: .page)
    }

    private func put(_ c: WKWebViewConfiguration) -> WKWebView {
        clear()
        c.applicationNameForUserAgent = HubClient.agent
        // A script opens a window only as you click or press a key, as in Safari. By default, an app's web view lets it
        // any time.
        c.preferences.javaScriptCanOpenWindowsAutomatically = false
        c.userContentController.addScriptMessageHandler(Handler(self), contentWorld: Self.barWorld, name: Self.bar)
        c.userContentController.addUserScript(WKUserScript(source: Self.barScript, injectionTime: .atDocumentStart, forMainFrameOnly: true, in: Self.barWorld))
        let web = WKWebView(frame: .zero, configuration: c)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.isInspectable = true
        watching = [
            web.observe(\.url) { [weak self] web, _ in MainActor.assumeIsolated { self?.went(to: web.url) } },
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

    /// No address is a page that didn't load: the tab is still at the one it asked for.
    private func went(to url: URL?) {
        guard let url, url.fragment() ?? "" != showing else { return }
        showing = url.fragment() ?? ""
        owner?.told()
    }

    private func named(_ title: String) {
        let name = title.replacing(#/^(\(\d+\)|•) /#, with: "")
        guard !name.isEmpty, name != self.title else { return }
        self.title = name
        owner?.told()
    }

    // MARK: The window's top

    /// The tabs, for the page to draw in its top bar (web/components/MacTabs.tsx).
    func say(tabs: JSON) {
        guard hub != nil else { return }
        web?.evaluateJavaScript("window.dispatchEvent(new CustomEvent('agentbook-tabs', { detail: \(tabs.canonical) }))", in: nil, in: .page)
    }

    /// `data-mac-bar` on the page while the window's buttons are on it (not in full screen): its top bar leaves them room (agentbook.css).
    func mark() {
        web?.evaluateJavaScript("document.documentElement.toggleAttribute('data-mac-bar', \(owner?.barOnPage ?? true))", in: nil, in: Self.barWorld)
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
        // What a new tab waits for (PageWindow.bring): the page's top bar, or its sign-in. The page is empty before that.
        new MutationObserver((_, seen) => {
          if (!document.querySelector(".top, .auth")) return;
          seen.disconnect();
          requestAnimationFrame(() => requestAnimationFrame(() => window.webkit.messageHandlers.\(bar).postMessage("drawn")));
        }).observe(document, { childList: true, subtree: true });
        """

    fileprivate func bar(_ message: WKScriptMessage) -> Any? {
        guard message.frameInfo.isMainFrame, message.webView === web else { return nil }
        if message.body as? String == "drawn" { drawn = true }
        guard let clicks = message.body as? Int, let window = owner?.window else { return nil }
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
    private static func script(key: String, prefs: String?) -> String {
        """
        Object.defineProperty(window, "agentbookShell", { value: Object.freeze({ v: 1, platform: "macos", newThread: true, key: \(JSON.string(key).canonical), prefs: \((prefs.map(JSON.string) ?? .null).canonical),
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
            PageWindow.signedIn(hub)
            if let web { await Self.signIn(hub, in: web.configuration.websiteDataStore) }
        case "badge":
            Notifier.shared.badge(max(0, body["n"]?.int ?? 0))
        case "theme":
            PageWindow.appearance = ["light": NSAppearance(named: .aqua), "dark": NSAppearance(named: .darkAqua)][body["theme"]?.string ?? ""] ?? nil
        case "icon":
            Model.shared.use(theme: body["theme"]?.string)
        case "tabs":
            guard let tabs = owner else { return .object([:]) }
            switch body["act"]?.string {
            case "new": tabs.newTab(at: body["at"]?.string, to: body["i"]?.int, behind: body["behind"] == .bool(true), prefs: body["prefs"]?.string)
            case "keep":
                if let prefs = body["prefs"]?.string, prefs != self.prefs {
                    self.prefs = prefs
                    tabs.told()
                }
            case "pick": tabs.pick(body["id"]?.string ?? "")
            case "move": tabs.move(body["id"]?.string ?? "", to: body["i"]?.int ?? 0)
            case "close": tabs.close(body["id"]?.string ?? "")
            case "reopen": tabs.reopen(body["id"]?.string)
            default: break
            }
            return .object(["tabs": tabs.list, "closed": tabs.closedList])
        case "hubs":
            Menus.popUpServers()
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
        if message.name == PageTab.bar { return (page.bar(message), nil) }
        do { return (try await page.answer(message).canonical, nil) } catch { return (nil, error.localizedDescription) }
    }
}

extension PageTab: WKNavigationDelegate {
    func webView(_: WKWebView, didCommit _: WKNavigation!) { mark() }

    /// A page that never says it's drawn (its code failed, say) shows all the same.
    func webView(_ web: WKWebView, didFinish _: WKNavigation!) {
        Task {
            try? await Task.sleep(for: .seconds(4))
            if web === self.web { drawn = true }
        }
    }

    /// Answered at once: to a new place in the same page, WebKit goes anyway when the answer is late.
    func webView(_ web: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) { decisionHandler(policy(action)) }

    private func policy(_ action: WKNavigationAction) -> WKNavigationActionPolicy {
        if action.shouldPerformDownload { return .download }
        guard let url = action.request.url, action.targetFrame?.isMainFrame ?? false else { return .allow }
        // This window shows the hub's page and nothing else. A ⌘-click opens a tab behind this one, as in a browser.
        if isPage(url) {
            guard hub != nil, action.navigationType == .linkActivated, action.modifierFlags.contains(.command) else { return .allow }
            owner?.newTab(at: url.fragment(), behind: !action.modifierFlags.contains(.shift))
            return .cancel
        }
        // Signing in, before this Mac is paired: the relay's sign-in doesn't work in a web view, and the sheet adds the Mac.
        if hub == nil, isHub(url), url.path().hasPrefix("/api/auth/relay/start") {
            Task { await AddMac.shared.start() }
            return .cancel
        }
        // Your click comes with its mouse button (↵ on a link too); what a script does has none.
        if Self.opens(url, framed: framed(action), clicked: action.buttonNumber != 0) { openElsewhere(url) }
        return .cancel
    }

    /// Whether an address that isn't the hub's page opens outside the app: in the browser, or in the app that a link like
    /// zoommtg: is for. The hub's page opens any. A frame in it runs code from anywhere (an HTML file, an artifact, a dev
    /// server's page), so it opens only web pages and mail, and only when you click.
    nonisolated static func opens(_ url: URL, framed: Bool, clicked: Bool) -> Bool {
        !framed || clicked && ["http", "https", "mailto"].contains(url.scheme?.lowercased())
    }

    /// Asked for by a frame in the page. What the app itself loads can come with none, though WebKit says there's always one.
    private func framed(_ action: WKNavigationAction) -> Bool {
        let from: WKFrameInfo? = action.sourceFrame
        return !(from?.isMainFrame ?? true)
    }

    func webView(_ web: WKWebView, decidePolicyFor response: WKNavigationResponse) async -> WKNavigationResponsePolicy {
        let http = response.response as? HTTPURLResponse
        let attached = http?.value(forHTTPHeaderField: "content-disposition")?.lowercased().hasPrefix("attachment") ?? false
        return attached || !response.canShowMIMEType ? .download : .allow
    }

    /// Out of reach (Tailscale is off, say) with nothing on screen yet: said, with another server to use, not a blank
    /// window. The page loads as the hub answers again (Model.look).
    func webView(_ web: WKWebView, didFailProvisionalNavigation _: WKNavigation!, withError error: any Error) {
        let e = error as NSError
        guard web === self.web, e.domain == NSURLErrorDomain, e.code != NSURLErrorCancelled, web.backForwardList.currentItem == nil else { return }
        show(hub.map(Instead.away) ?? .words("Can't reach agentbook on this Mac.", .again))
        // This Mac's may have stopped just now, for a new version to take its place, say: then the words follow.
        Task { await Runtime.shared.refresh(keep: true) }
    }

    func webViewWebContentProcessDidTerminate(_ web: WKWebView) { hub == nil ? showSignedOut() : load(at: place) }
    func webView(_ web: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = self }
    func webView(_ web: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { download.delegate = self }
}

extension PageTab: WKUIDelegate {
    /// A link that wants a window of its own: the hub's page in a new tab, anything else in the browser (the hub's files
    /// too, signed in there as the person is).
    func webView(_ web: WKWebView, createWebViewWith _: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures _: WKWindowFeatures) -> WKWebView? {
        guard let url = action.request.url else { return nil }
        if hub != nil, isPage(url) {
            owner?.newTab(at: url.fragment(), behind: false)
        } else if Self.opens(url, framed: framed(action), clicked: true) {
            // You clicked, or pressed a key: WebKit asks for no window otherwise (put).
            openElsewhere(url)
        }
        return nil
    }

    private func openElsewhere(_ url: URL) {
        if isPage(url) { return go(url.fragment() ?? "/") }
        NSWorkspace.shared.open(url)
    }

    func webView(_ web: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame _: WKFrameInfo) async {
        guard let window = owner?.window else { return }
        let a = NSAlert()
        a.messageText = message
        await a.beginSheetModal(for: window)
    }

    func webView(_ web: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame _: WKFrameInfo) async -> Bool {
        guard let window = owner?.window else { return false }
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
