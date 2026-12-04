import AppKit
import WebKit

extension NSScreen {
    var displayNumber: UInt32? { (deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value }
}

final class ClubApp: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    private var gameWindow: NSWindow!
    private var requestedDisplay: UInt32?
    private var fullscreenTransition = false
    private var web: WKWebView!
    private var host: StaticHost?
    private var address: URL?
    private var recovering = false
    private var phoneService: Process?
    private var phoneInput: Pipe?
    private var phoneOutput: Pipe?
    private var phonePort: UInt16?
    private var privateService: Process?
    private var privateInput: Pipe?
    private var privateOutput: Pipe?
    private var probe: GameProbe?
    private let verifySave = CommandLine.arguments.contains("--persistence-save")
    private let verifyReopen = CommandLine.arguments.contains("--persistence-reopen")
    private var settings: UserDefaults { (verifySave || verifyReopen) ? UserDefaults(suiteName: "club.rookie.snookerpool.qa")! : .standard }
    private let probeOutput: URL? = {
        let args = CommandLine.arguments
        guard let i = args.firstIndex(of: "--verify"), i+1 < args.count else { return nil }
        return URL(fileURLWithPath: args[i+1], isDirectory: true)
    }()
    func applicationDidFinishLaunching(_ notification: Notification) {
        if let out = probeOutput { try? FileManager.default.createDirectory(at: out, withIntermediateDirectories: true) }
        NSApp.setActivationPolicy(.regular)
        let config = WKWebViewConfiguration()
        if probeOutput != nil {
            if verifySave || verifyReopen {
                if #available(macOS 14.0, *) {
                    if verifySave { settings.removePersistentDomain(forName: "club.rookie.snookerpool.qa") }
                    let id = settings.string(forKey: "TestDataStore").flatMap(UUID.init(uuidString:)) ?? UUID()
                    settings.set(id.uuidString, forKey: "TestDataStore"); config.websiteDataStore = WKWebsiteDataStore(forIdentifier: id)
                } else { failed(NSError(domain:"ROOKIE probe",code:1,userInfo:[NSLocalizedDescriptionKey:"An isolated persistent probe requires macOS 14 or later."])); return }
            } else { config.websiteDataStore = .nonPersistent() }
        }
        config.mediaTypesRequiringUserActionForPlayback = []
        config.userContentController.addUserScript(WKUserScript(source: "Object.defineProperty(window,'__ROOKIE_NATIVE_OFFLINE__',{value:true});", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        if probeOutput != nil, let port = UInt16(ProcessInfo.processInfo.environment["ROOKIE_NATIVE_QA_PORT"] ?? ""), port > 1024 {
            config.userContentController.addUserScript(WKUserScript(source: "window.__ROOKIE_MATCH_SERVICE__='http://127.0.0.1:" + String(port) + "';", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        config.userContentController.add(self, name: "rookieHost")
        web = WKWebView(frame: .zero, configuration: config)
        web.uiDelegate = self
        web.navigationDelegate = self
        web.allowsBackForwardNavigationGestures = false
        web.allowsMagnification = false
        web.underPageBackgroundColor = NSColor(calibratedRed: 0.045, green: 0.061, blue: 0.054, alpha: 1)
        web.setAccessibilityLabel("ROOKIE Snooker and Pool")
        gameWindow = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1320, height: 820), styleMask: [.titled,.closable,.resizable,.miniaturizable], backing: .buffered, defer: false)
        gameWindow.title = "ROOKIE27 — Snooker & Pool"
        gameWindow.minSize = NSSize(width: 760, height: 480)
        gameWindow.backgroundColor = web.underPageBackgroundColor
        gameWindow.isReleasedWhenClosed = false
        gameWindow.collectionBehavior = [.fullScreenPrimary]
        gameWindow.contentView = web
        gameWindow.acceptsMouseMovedEvents = true
        gameWindow.delegate = self
        gameWindow.center()
        installMenu()
        gameWindow.makeKeyAndOrderFront(nil)
        gameWindow.makeFirstResponder(web)
        NSApp.activate(ignoringOtherApps: true)
        gameWindow.toggleFullScreen(nil)
        do {
            guard let root = Bundle.main.resourceURL?.appendingPathComponent("Game", isDirectory: true) else { throw CocoaError(.fileNoSuchFile) }
            let persistent = probeOutput == nil || verifySave || verifyReopen
            let saved = persistent ? UInt16(exactly: settings.integer(forKey: "AssetPort")) ?? 0 : 0
            // Preserve the original IP origin for a previous build. New installations receive their own localhost name.
            let hostname = persistent ? settings.string(forKey:"AssetHost") ?? (saved == 0 ? "rookie-" + UUID().uuidString.lowercased() + ".localhost" : "127.0.0.1") : "rookie-probe.localhost"
            let server = try StaticHost(root: root, hostname: hostname); host = server
            server.start(preferredPort: saved) { [weak self] result in
                DispatchQueue.main.async { guard let self = self else { return }; switch result {
                case .success(let url):
                    self.address = url
                    if persistent { self.settings.set(url.port, forKey: "AssetPort"); self.settings.set(hostname, forKey: "AssetHost") }
                    let cookie = HTTPCookie(properties: [.name:"RookieLaunch", .value:server.sessionKey, .domain:hostname, .path:"/", .originURL:url, HTTPCookiePropertyKey("HttpOnly"):"TRUE", HTTPCookiePropertyKey("SameSite"):"Strict"])!
                    self.web.configuration.websiteDataStore.httpCookieStore.setCookie(cookie) {
                        self.web.load(URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData))
                    }
                case .failure(let error): self.failed(error)
                }}
            }
        } catch { failed(error) }
    }
    private func installMenu() {
        let bar = NSMenu()
        let app = NSMenuItem(); app.submenu = NSMenu(title: "ROOKIE")
        app.submenu?.addItem(withTitle: "Quit ROOKIE", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        bar.addItem(app)
        let club = NSMenuItem(); club.submenu = NSMenu(title: "Game")
        let pause = NSMenuItem(title: "Pause and open clubhouse", action: #selector(openClubhouse), keyEquivalent: "p")
        pause.target = self; club.submenu?.addItem(pause)
        let view = NSMenuItem(title: "Toggle Full Screen", action: #selector(toggleScreen), keyEquivalent: "f")
        view.keyEquivalentModifierMask = [.command,.control]; view.target = self; club.submenu?.addItem(view)
        bar.addItem(club); NSApp.mainMenu = bar
    }
    @objc private func openClubhouse() { web.evaluateJavaScript("window.dispatchEvent(new CustomEvent('rookie:native-pause'))", completionHandler: nil) }
    @objc private func toggleScreen() { gameWindow.toggleFullScreen(nil) }
    private func chooseTV() {
        let screens = NSScreen.screens
        let alert = NSAlert()
        alert.messageText = "Play on a display"
        if screens.count < 2 {
            alert.informativeText = "Connect an HDMI display or extend the desktop to an AirPlay TV in Control Centre, then open this again."
            alert.addButton(withTitle: "Done")
            alert.beginSheetModal(for: gameWindow)
            return
        }
        let picker = NSPopUpButton(frame: NSRect(x: 0, y: 0, width: 260, height: 32))
        for screen in screens { picker.addItem(withTitle: screen.localizedName) }
        if let next = screens.firstIndex(where: { $0.displayNumber != gameWindow.screen?.displayNumber }) { picker.selectItem(at: next) }
        alert.accessoryView = picker
        alert.addButton(withTitle: "Use display")
        alert.addButton(withTitle: "Cancel")
        alert.beginSheetModal(for: gameWindow) { [weak self] result in
            guard let self, result == .alertFirstButtonReturn, screens.indices.contains(picker.indexOfSelectedItem) else { return }
            guard let display = screens[picker.indexOfSelectedItem].displayNumber,
                  NSScreen.screens.contains(where: { $0.displayNumber == display }) else { return }
            self.requestedDisplay = display
            self.moveToRequestedDisplay()
        }
    }
    private func moveToRequestedDisplay() {
        guard !fullscreenTransition, let display = requestedDisplay else { return }
        guard let screen = NSScreen.screens.first(where: { $0.displayNumber == display }) else { requestedDisplay = nil; return }
        if gameWindow.styleMask.contains(.fullScreen) {
            if gameWindow.screen?.displayNumber == display { requestedDisplay = nil; return }
        } else {
            requestedDisplay = nil
            gameWindow.setFrame(screen.visibleFrame, display: true)
        }
        fullscreenTransition = true
        gameWindow.toggleFullScreen(nil)
    }
    private func fullscreenSettled() {
        fullscreenTransition = false
        if requestedDisplay != nil { DispatchQueue.main.async { [weak self] in self?.moveToRequestedDisplay() } }
    }
    func windowWillEnterFullScreen(_ notification: Notification) { fullscreenTransition = true }
    func windowWillExitFullScreen(_ notification: Notification) { fullscreenTransition = true }
    func windowDidEnterFullScreen(_ notification: Notification) { fullscreenSettled() }
    func windowDidExitFullScreen(_ notification: Notification) { fullscreenSettled() }
    func windowDidFailToExitFullScreen(_ window: NSWindow) { requestedDisplay = nil; fullscreenTransition = false }
    func windowDidFailToEnterFullScreen(_ window: NSWindow) { requestedDisplay = nil; fullscreenTransition = false }
    private func reportService(_ result: String) {
        // Status codes come from this host, never from URL or invitation text.
        let codes = ["READY", "PORT_BUSY", "DATABASE_OFFLINE", "START_FAILED", "NODE_MISSING"]
        let safe = codes.contains(result) ? result : "START_FAILED"
        web.evaluateJavaScript("window.dispatchEvent(new CustomEvent('rookie:service',{detail:'" + safe + "'}))", completionHandler: nil)
    }
    private func reportPhone(_ port: UInt16?) {
        web.evaluateJavaScript("window.dispatchEvent(new CustomEvent('rookie:phone-service',{detail:" + String(port ?? 0) + "}))", completionHandler:nil)
    }
    private func startPhoneService() {
        if phoneService?.isRunning == true { if let port = phonePort { reportPhone(port) }; return }
        guard let resources = Bundle.main.resourceURL, let local = address,
              let node = ["/opt/homebrew/bin/node","/usr/local/bin/node"].first(where: { FileManager.default.isExecutableFile(atPath:$0) }) else { reportPhone(nil); return }
        let process = Process(), input = Pipe(), output = Pipe()
        process.executableURL = URL(fileURLWithPath:node)
        process.arguments = [resources.appendingPathComponent("Server/apps/server/phone/native.mjs").path]
        var env = ProcessInfo.processInfo.environment
        env["ROOKIE_NATIVE_ORIGIN"] = local.absoluteString.trimmingCharacters(in:CharacterSet(charactersIn:"/"))
        env["ROOKIE_GAME_RESOURCES"] = resources.appendingPathComponent("Game").path
        process.environment = env; process.standardInput = input; process.standardOutput = output; process.standardError = FileHandle.nullDevice
        output.fileHandleForReading.readabilityHandler = { [weak self] file in
            let data = file.availableData
            if data.isEmpty { file.readabilityHandler = nil; return }
            let port = UInt16(String(decoding:data,as:UTF8.self).trimmingCharacters(in:.whitespacesAndNewlines))
            DispatchQueue.main.async { [weak process] in
                guard let self, let process, self.phoneService === process else { return }
                self.phonePort = port; self.reportPhone(port)
            }
        }
        phonePort = nil; phoneService = process; phoneInput = input; phoneOutput = output
        do { try process.run() } catch { reportPhone(nil) }
    }
    private func stopPhoneService() {
        try? phoneInput?.fileHandleForWriting.close(); if phoneService?.isRunning == true { phoneService?.terminate() }
        phoneService = nil; phonePort = nil; phoneInput = nil; phoneOutput = nil
    }
    private func startPrivateService() {
        if let task = privateService, task.isRunning { return }
        guard let root = Bundle.main.resourceURL, let local = address, let hostname = local.host, let port = local.port else { reportService("START_FAILED"); return }
        let nodes = ["/opt/homebrew/bin/node", "/usr/local/bin/node"]
        guard let node = nodes.first(where: { FileManager.default.isExecutableFile(atPath: $0) }) else { reportService("NODE_MISSING"); return }
        let task = Process(), input = Pipe(), output = Pipe()
        task.executableURL = URL(fileURLWithPath: node)
        task.arguments = [root.appendingPathComponent("Server/apps/server/native.mjs").path]
        var env = ProcessInfo.processInfo.environment
        env["ROOKIE_NATIVE_CHILD"] = "1"; env["ROOKIE_NATIVE_ORIGIN"] = "http://"+hostname+":"+String(port)
        env["ROOKIE_GAME_RESOURCES"] = root.appendingPathComponent("Game").path
        env["ROOKIE_PORT"] = probeOutput != nil ? (env["ROOKIE_NATIVE_QA_PORT"] ?? "4191") : "4191"
        task.environment = env; task.standardInput = input; task.standardOutput = output
        task.standardError = FileHandle.nullDevice
        output.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let data = handle.availableData
            if data.isEmpty { handle.readabilityHandler = nil; return }
            let status = String(decoding: data, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
            DispatchQueue.main.async { self?.reportService(status) }
        }
        privateService = task; privateInput = input; privateOutput = output
        do { try task.run() } catch { reportService("START_FAILED") }
    }
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, let origin = address, message.frameInfo.securityOrigin.host == origin.host,
              message.frameInfo.securityOrigin.port == origin.port, let command = message.body as? String else { return }
        switch command {case "choose-tv": chooseTV(); case "start-phone": startPhoneService(); case "stop-phone": stopPhoneService(); case "start-private": startPrivateService(); case "quit": NSApp.terminate(nil); case "toggle-fullscreen": toggleScreen(); default: break}
    }
    func webView(_ view: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        let tableWindow = frame.isMainFrame && origin.host == address?.host && origin.port == address?.port
        decisionHandler(type == .camera && tableWindow ? .prompt : .deny)
    }
    func webView(_ view: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let u = action.request.url, let origin = address, u.scheme == origin.scheme, u.host == origin.host, u.port == origin.port,
              action.targetFrame?.isMainFrame == true else { decisionHandler(.cancel); return }
        decisionHandler(.allow)
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if let out = probeOutput, probe == nil {
            let run = GameProbe(web: web, window: gameWindow, output: out, save: verifySave, reopen: verifyReopen); probe = run
            Task { @MainActor in await run.verify() }
        }
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled { failed(error) }
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        if !recovering, let url = address { recovering = true; webView.load(URLRequest(url: url)) }
        else { failed(NSError(domain: "ROOKIE", code: 1, userInfo: [NSLocalizedDescriptionKey:"WebKit stopped rendering the table. Reopen ROOKIE to reconnect to the bundled game."])) }
    }
    private func failed(_ error: Error) {
        if let out = probeOutput { try? error.localizedDescription.write(to: out.appendingPathComponent("error.txt"), atomically: true, encoding: .utf8); NSApp.terminate(nil); return }
        let alert = NSAlert(); alert.messageText = "The table could not open"; alert.informativeText = error.localizedDescription
        alert.addButton(withTitle: "Quit ROOKIE"); alert.runModal(); NSApp.terminate(nil)
    }
    func windowDidMiniaturize(_ notification: Notification) { openClubhouse() }
    func applicationDidHide(_ notification: Notification) { openClubhouse() }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    func applicationWillTerminate(_ notification: Notification) { stopPhoneService(); try? privateInput?.fileHandleForWriting.close(); if privateService?.isRunning == true { privateService?.terminate() }; host?.stop() }
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool { gameWindow.makeKeyAndOrderFront(nil); return true }
}
let application = NSApplication.shared
let game = ClubApp(); application.delegate = game
application.run()
