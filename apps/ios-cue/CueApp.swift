import AVFoundation
import CryptoKit
import Security
import UIKit
import WebKit

struct Pairing {
  let token: String
  let pin: Data
  let endpoint: URL
  init?(_ text: String) {
    guard text.count < 400, let url = URLComponents(string: text), url.scheme == "http",
      url.user == nil, url.password == nil, url.path == "/", url.query == nil, let host = url.host,
      let port = url.port, (1...65535).contains(port)
    else { return nil }
    let ip = host.split(separator: ".").compactMap { UInt8($0) }
    guard ip.count == 4, ip.map(String.init).joined(separator: ".") == host,
      ip[0] == 10 || (ip[0] == 192 && ip[1] == 168) || (ip[0] == 172 && (16...31).contains(ip[1]))
    else { return nil }
    let fields = (url.fragment ?? "").components(separatedBy: "~")
    guard fields.count == 3,
      fields[0].range(of: "^[A-Za-z0-9_-]{32}$", options: .regularExpression) != nil,
      let tls = UInt16(fields[1]), tls > 0, fields[2].count == 43,
      let digest = Data(
        base64Encoded: fields[2].replacingOccurrences(of: "-", with: "+").replacingOccurrences(
          of: "_", with: "/") + "="), digest.count == 32,
      let ws = URL(string: "wss://\(host):\(tls)/cue")
    else { return nil }
    token = fields[0]
    pin = digest
    endpoint = ws
  }
}

@main final class CueApp: UIResponder, UIApplicationDelegate {
  var window: UIWindow?
  let controller = CueScreen()
  func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    let w = UIWindow(frame: UIScreen.main.bounds)
    w.rootViewController = controller
    w.makeKeyAndVisible()
    window = w
    return true
  }
  func application(
    _ application: UIApplication, open url: URL,
    options: [UIApplication.OpenURLOptionsKey: Any] = [:]
  ) -> Bool {
    guard url.scheme == "rookiecue", url.host == "pair",
      let code = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first(where: {
        $0.name == "code"
      })?.value, let pair = Pairing(code)
    else { return false }
    controller.join(pair)
    return true
  }
}

final class CueScreen: UIViewController, AVCaptureMetadataOutputObjectsDelegate, WKUIDelegate,
  WKNavigationDelegate, WKScriptMessageHandler
{
  private var scanning: AVCaptureSession?, preview: AVCaptureVideoPreviewLayer?, web: WKWebView?,
    host: StaticHost?, origin: URL?, wire: CueWire?, pair: Pairing?
  private let feedback = UIImpactFeedbackGenerator(style: .light)
  private var lastFeedback: TimeInterval = 0
  private var generation = 0
  private let captureQueue = DispatchQueue(label: "club.rookie.cue.scan")
  private let titleLabel = UILabel(), instructions = UILabel(),
    scanButton = UIButton(type: .system), back = UIButton(type: .system)
  override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }
  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = UIColor(red: 0.047, green: 0.078, blue: 0.086, alpha: 1)
    startScreen()
  }
  private func startScreen(
    _ message: String = "Open Phone cue on your game screen, then scan its QR code."
  ) {
    stopScanner()
    tearDown()
    view.subviews.forEach { $0.removeFromSuperview() }
    titleLabel.text = "ROOKIE Cue"
    titleLabel.font = .systemFont(ofSize: 43, weight: .bold)
    titleLabel.textColor = .white
    instructions.text = message
    instructions.font = .systemFont(ofSize: 17, weight: .medium)
    instructions.numberOfLines = 0
    instructions.textColor = UIColor(white: 0.82, alpha: 1)
    scanButton.configuration = .filled()
    scanButton.configuration?.title = "Scan table code"
    scanButton.configuration?.baseBackgroundColor = UIColor(
      red: 0.83, green: 0.94, blue: 0.42, alpha: 1)
    scanButton.configuration?.baseForegroundColor = .black
    scanButton.removeTarget(nil, action: nil, for: .allEvents)
    scanButton.addTarget(self, action: #selector(scan), for: .touchUpInside)
    let stack = UIStackView(arrangedSubviews: [titleLabel, instructions, scanButton])
    stack.axis = .vertical
    stack.spacing = 22
    stack.alignment = .fill
    stack.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(stack)
    NSLayoutConstraint.activate([
      stack.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 30),
      stack.trailingAnchor.constraint(
        equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -30),
      stack.centerYAnchor.constraint(equalTo: view.centerYAnchor),
      scanButton.heightAnchor.constraint(greaterThanOrEqualToConstant: 50),
    ])
  }
  @objc private func scan() {
    AVCaptureDevice.requestAccess(for: .video) { [weak self] allowed in
      DispatchQueue.main.async {
        guard let self = self else { return }
        guard allowed else {
          self.startScreen(
            "Allow camera access in Settings to scan your table. You can also open ROOKIE Cue from the phone controller link."
          )
          return
        }
        self.openScanner()
      }
    }
  }
  private func openScanner() {
    guard
      let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back),
      let input = try? AVCaptureDeviceInput(device: device)
    else {
      startScreen("The rear camera is unavailable. Open the controller link from your game screen.")
      return
    }
    let session = AVCaptureSession()
    let output = AVCaptureMetadataOutput()
    guard session.canAddInput(input) else { return }
    session.addInput(input)
    guard session.canAddOutput(output) else { return }
    session.addOutput(output)
    output.setMetadataObjectsDelegate(self, queue: .main)
    output.metadataObjectTypes = [.qr]
    view.subviews.forEach { $0.removeFromSuperview() }
    let layer = AVCaptureVideoPreviewLayer(session: session)
    layer.videoGravity = .resizeAspectFill
    layer.frame = view.bounds
    view.layer.addSublayer(layer)
    preview = layer
    scanning = session
    showBack("Cancel scan")
    captureQueue.async { session.startRunning() }
  }
  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    preview?.frame = view.bounds
  }
  private func stopScanner() {
    if let s = scanning { captureQueue.async { if s.isRunning { s.stopRunning() } } }
    scanning = nil
    preview?.removeFromSuperlayer()
    preview = nil
  }
  func metadataOutput(
    _ output: AVCaptureMetadataOutput, didOutput list: [AVMetadataObject],
    from connection: AVCaptureConnection
  ) {
    guard scanning != nil else { return }
    for case let qr as AVMetadataMachineReadableCodeObject in list {
      if let text = qr.stringValue, let p = Pairing(text) {
        join(p)
        return
      }
    }
  }
  private func showBack(_ label: String) {
    back.configuration = .tinted()
    back.configuration?.title = label
    back.tintColor = .white
    back.translatesAutoresizingMaskIntoConstraints = false
    back.removeTarget(nil, action: nil, for: .allEvents)
    back.addTarget(self, action: #selector(exitTable), for: .touchUpInside)
    view.addSubview(back)
    NSLayoutConstraint.activate([
      back.centerXAnchor.constraint(equalTo: view.centerXAnchor),
      back.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -4),
    ])
  }
  @objc private func exitTable() {
    guard let socket = wire else {
      startScreen()
      return
    }
    socket.send(#"{"t":"leave"}"#)
    socket.finish { [weak self, weak socket] in
      guard let self, self.wire === socket else { return }
      self.startScreen()
    }
  }
  private func tearDown() {
    generation += 1
    wire?.close()
    wire = nil
    web?.configuration.userContentController.removeScriptMessageHandler(forName: "cueWire")
    web?.removeFromSuperview()
    web = nil
    host?.stop()
    host = nil
    origin = nil
    pair = nil
  }
  func join(_ p: Pairing) {
    loadViewIfNeeded()
    stopScanner()
    tearDown()
    view.subviews.forEach { $0.removeFromSuperview() }
    pair = p
    let ticket = generation
    do {
      let server = try StaticHost(
        root: Bundle.main.resourceURL!.appendingPathComponent("Handset"), hostname: "127.0.0.1")
      host = server
      server.start(preferredPort: 0) { [weak self] result in
        DispatchQueue.main.async {
          guard let self = self, self.generation == ticket else { return }
          switch result {
          case .success(let url): self.display(url, p, server.sessionKey)
          case .failure: self.startScreen("Could not open the local controller. Scan again.")
          }
        }
      }
    } catch { startScreen("The bundled controller resources could not be opened.") }
  }
  private func display(_ url: URL, _ pair: Pairing, _ cookieKey: String) {
    origin = url
    let config = WKWebViewConfiguration()
    config.websiteDataStore = .nonPersistent()
    config.allowsInlineMediaPlayback = true
    config.mediaTypesRequiringUserActionForPlayback = []
    let script = """
      window.rookieCueHaptic=strength=>window.webkit.messageHandlers.cueWire.postMessage({op:'haptic',strength});
      window.rookieCueSocket=()=>{const s={readyState:0,send:v=>window.webkit.messageHandlers.cueWire.postMessage({op:'send',v}),close:()=>window.webkit.messageHandlers.cueWire.postMessage({op:'close'})};window.rookieWireEvent=(type,data)=>{if(type==='open'){s.readyState=1;s.onopen?.()}else if(type==='message')s.onmessage?.({data});else if(type==='close'){s.readyState=3;s.onclose?.({code:Number(data)})}};window.webkit.messageHandlers.cueWire.postMessage({op:'open'});return s};
      """
    config.userContentController.addUserScript(
      WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    config.userContentController.add(self, name: "cueWire")
    let page = WKWebView(frame: .zero, configuration: config)
    web = page
    page.uiDelegate = self
    page.navigationDelegate = self
    page.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(page)
    showBack("Leave table")
    NSLayoutConstraint.activate([
      page.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
      page.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      page.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      page.bottomAnchor.constraint(equalTo: back.topAnchor, constant: -2),
    ])
    guard
      let cookie = HTTPCookie(properties: [
        .name: "RookieLaunch", .value: cookieKey, .domain: "127.0.0.1", .path: "/", .originURL: url,
        HTTPCookiePropertyKey("HttpOnly"): "TRUE",
      ])
    else { return }
    config.websiteDataStore.httpCookieStore.setCookie(cookie) {
      page.load(URLRequest(url: URL(string: "#" + pair.token, relativeTo: url)!.absoluteURL))
    }
  }
  func webView(
    _ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    let u = action.request.url
    decisionHandler(
      u?.scheme == "http" && u?.host == "127.0.0.1" && u?.port == origin?.port
        && action.targetFrame?.isMainFrame == true ? .allow : .cancel)
  }
  func webView(
    _ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
    initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
    decisionHandler: @escaping (WKPermissionDecision) -> Void
  ) {
    decisionHandler(
      type == .camera && frame.isMainFrame && origin.host == "127.0.0.1"
        && origin.port == self.origin?.port ? .prompt : .deny)
  }
  func userContentController(_ controller: WKUserContentController, didReceive msg: WKScriptMessage)
  {
    guard msg.frameInfo.isMainFrame, msg.frameInfo.securityOrigin.host == "127.0.0.1",
      msg.frameInfo.securityOrigin.port == origin?.port, let p = pair,
      let input = msg.body as? [String: Any], let op = input["op"] as? String
    else { return }
    if op == "open" {
      wire?.close()
      let socket = CueWire(p)
      wire = socket
      socket.event = { [weak self, weak socket] type, data in
        DispatchQueue.main.async {
          guard let self = self, self.wire === socket else { return }
          self.web?.callAsyncJavaScript(
            "window.rookieWireEvent(type, data)", arguments: ["type": type, "data": data], in: nil,
            in: .page, completionHandler: nil)
        }
      }
      socket.open()
    } else if op == "send", let text = input["v"] as? String, text.utf8.count <= 1024 {
      wire?.send(text)
    } else if op == "haptic", let strength = input["strength"] as? Double,
      wire != nil, view.window != nil, UIApplication.shared.applicationState == .active
    {
      let now = ProcessInfo.processInfo.systemUptime
      guard now - lastFeedback >= 0.08 else { return }
      lastFeedback = now
      feedback.impactOccurred(intensity: min(0.8, max(0.25, strength / 28)))
    } else if op == "close" {
      wire?.finish()
    }
  }
}

final class CueWire: NSObject, URLSessionWebSocketDelegate {
  private let pair: Pairing
  private var session: URLSession?, task: URLSessionWebSocketTask?
  private var outstanding = 0
  private var finishing = false
  private var onFinish: (() -> Void)?
  var event: ((String, String) -> Void)?
  init(_ pair: Pairing) { self.pair = pair }
  func open() {
    let config = URLSessionConfiguration.ephemeral
    config.waitsForConnectivity = false
    config.timeoutIntervalForRequest = 8
    let s = URLSession(configuration: config, delegate: self, delegateQueue: .main)
    session = s
    var req = URLRequest(url: pair.endpoint)
    req.setValue(
      "https://" + pair.endpoint.host! + ":" + String(pair.endpoint.port!),
      forHTTPHeaderField: "Origin")
    let t = s.webSocketTask(with: req)
    t.maximumMessageSize = 8192
    task = t
    t.resume()
  }
  func urlSession(
    _ session: URLSession, didReceive challenge: URLAuthenticationChallenge,
    completionHandler:
      @escaping @Sendable (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
  ) {
    guard challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust,
      challenge.protectionSpace.host == pair.endpoint.host,
      challenge.protectionSpace.port == pair.endpoint.port,
      let trust = challenge.protectionSpace.serverTrust,
      let cert = (SecTrustCopyCertificateChain(trust) as? [SecCertificate])?.first,
      Data(SHA256.hash(data: SecCertificateCopyData(cert) as Data)) == pair.pin
    else {
      completionHandler(.cancelAuthenticationChallenge, nil)
      return
    }
    completionHandler(.useCredential, URLCredential(trust: trust))
  }
  func urlSession(
    _ session: URLSession, webSocketTask: URLSessionWebSocketTask,
    didOpenWithProtocol protocol: String?
  ) {
    event?("open", "")
    receive(webSocketTask)
  }
  private func receive(_ t: URLSessionWebSocketTask) {
    t.receive { [weak self] result in
      guard let self = self, self.task === t else { return }
      if case .success(.string(let v)) = result {
        self.event?("message", v)
        self.receive(t)
      }
    }
  }
  func send(_ value: String) {
    guard let current = task, !finishing else { return }
    outstanding += 1
    current.send(.string(value)) { [weak self, weak current] _ in
      DispatchQueue.main.async {
        guard let self, let current, self.task === current else { return }
        self.outstanding -= 1
        if self.finishing && self.outstanding == 0 { self.close() }
      }
    }
  }
  // Honour the WebSocket close contract. Flush the final leave command before closing.
  func finish(_ completion: (() -> Void)? = nil) {
    onFinish = completion
    finishing = true
    guard outstanding > 0 else {
      close()
      return
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(750)) { [weak self] in
      if self?.finishing == true { self?.close() }
    }
  }
  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    guard self.task === task else { return }
    let code = (task as? URLSessionWebSocketTask)?.closeCode.rawValue ?? 1006
    self.task = nil
    session.finishTasksAndInvalidate()
    self.session = nil
    closed(code)
  }
  func close() {
    let wasOpen = task != nil
    task?.cancel(with: .normalClosure, reason: nil)
    task = nil
    session?.invalidateAndCancel()
    session = nil
    if wasOpen || finishing { closed(1000) }
  }
  private func closed(_ code: Int) {
    outstanding = 0
    finishing = false
    event?("close", String(code))
    let completed = onFinish
    onFinish = nil
    completed?()
  }
}
