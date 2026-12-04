import Foundation
import Network

/// Serves only the build manifest's files to the embedded WebKit origin. The process owns its listener.
final class StaticHost {
    private struct Pack: Decodable { struct Entry: Decodable { let url: String }; let entries: [Entry] }
    private let queue = DispatchQueue(label: "club.rookie.assets", qos: .userInitiated)
    private let assets: [String: URL]
    let hostname: String
    let sessionKey = UUID().uuidString + UUID().uuidString
    private var listener: NWListener?
    private var active: [ObjectIdentifier: NWConnection] = [:]
    private var hostHeader = ""
    private var stopped = false
    init(root: URL, hostname: String) throws {
        self.hostname = hostname
        let data = try Data(contentsOf: root.appendingPathComponent("offline.json"))
        let pack = try JSONDecoder().decode(Pack.self, from: data)
        let keys = Set(pack.entries.map(\.url) + ["offline.json", "sw.js", "index.html"])
        assets = Dictionary(uniqueKeysWithValues: keys.map { ("/" + $0, root.appendingPathComponent($0)) })
    }
    func start(preferredPort: UInt16, completion: @escaping (Result<URL, Error>) -> Void) {
        queue.async { self.bind(port: preferredPort, completion: completion) }
    }
    private func bind(port: UInt16, completion: @escaping (Result<URL, Error>) -> Void) {
        guard !stopped else { return }
        do {
            let params = NWParameters.tcp
            params.requiredLocalEndpoint = .hostPort(host: .ipv4(.loopback), port: NWEndpoint.Port(rawValue: port) ?? .any)
            let listener = try NWListener(using: params)
            self.listener = listener
            var reported = false
            listener.newConnectionHandler = { [weak self] connection in self?.accept(connection) }
            listener.stateUpdateHandler = { [weak self] state in
                guard let self = self, !self.stopped, !reported else { return }
                switch state {
                case .ready:
                    guard let port = listener.port?.rawValue else { return }
                    reported = true
                    self.hostHeader = "\(self.hostname):\(port)"
                    completion(.success(URL(string: "http://\(self.hostHeader)/")!))
                case .failed(let error):
                    reported = true
                    listener.cancel()
                    let message = port == 0 ? error.localizedDescription : "The saved local game port \(port) is unavailable. Close the process using it, then reopen ROOKIE to access your saved layouts and replays."
                    completion(.failure(NSError(domain: "ROOKIE local host", code: 1, userInfo: [NSLocalizedDescriptionKey:message])))
                default: break
                }
            }
            listener.start(queue: queue)
        } catch { completion(.failure(error)) }
    }
    private func accept(_ connection: NWConnection) {
        guard !stopped, active.count < 48 else { connection.cancel(); return }
        let id = ObjectIdentifier(connection)
        active[id] = connection
        let timeout = DispatchWorkItem { [weak connection] in connection?.cancel() }
        queue.asyncAfter(deadline: .now() + 12, execute: timeout)
        connection.stateUpdateHandler = { [weak self] state in
            switch state {
            case .failed, .cancelled: timeout.cancel(); self?.active.removeValue(forKey: id)
            default: break
            }
        }
        connection.start(queue: queue)
        collectHeader(connection, Data())
    }
    private func collectHeader(_ connection: NWConnection, _ accumulated: Data) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 8192) { [weak self] data, _, complete, error in
            guard let self = self, error == nil, let data = data else { connection.cancel(); return }
            var header = accumulated; header.append(data)
            guard header.count <= 16384 else { connection.cancel(); return }
            guard let terminator = header.range(of: Data("\r\n\r\n".utf8)) else {
                if complete { connection.cancel() } else { self.collectHeader(connection, header) }; return
            }
            guard let text = String(data: header.prefix(upTo: terminator.lowerBound), encoding: .utf8) else { connection.cancel(); return }
            self.serve(connection, text)
        }
    }
    private func serve(_ connection: NWConnection, _ request: String) {
        let rows = request.components(separatedBy: "\r\n")
        let line = rows.first?.split(separator: " ") ?? []
        guard line.count == 3 else { respond(connection, "400 Bad Request"); return }
        let method = String(line[0]); guard method == "GET" || method == "HEAD" else { respond(connection, "405 Method Not Allowed"); return }
        let host = rows.dropFirst().first { $0.lowercased().hasPrefix("host:") }?.dropFirst(5).trimmingCharacters(in: .whitespaces)
        guard host == hostHeader else { respond(connection, "403 Forbidden"); return }
        let authenticated = rows.dropFirst().filter { $0.lowercased().hasPrefix("cookie:") }.contains { row in
            row.dropFirst(7).split(separator: ";").contains { $0.trimmingCharacters(in: .whitespaces) == "RookieLaunch=" + sessionKey }
        }
        guard authenticated else { respond(connection, "403 Forbidden"); return }
        let target = line[1].split(separator: "?", maxSplits: 1).first.flatMap { String($0).removingPercentEncoding }
        guard let path = target, let file = assets[path == "/" ? "/index.html" : path], let bytes = try? Data(contentsOf: file, options: .mappedIfSafe) else {
            respond(connection, "404 Not Found"); return
        }
        let types = ["html":"text/html; charset=utf-8", "js":"application/javascript; charset=utf-8", "css":"text/css; charset=utf-8", "json":"application/json", "wasm":"application/wasm", "mp4":"video/mp4", "glb":"model/gltf-binary", "ogg":"audio/ogg", "wav":"audio/wav", "mp3":"audio/mpeg", "webp":"image/webp", "png":"image/png", "jpg":"image/jpeg", "svg":"image/svg+xml", "woff":"font/woff", "woff2":"font/woff2"]
        respond(connection, "200 OK", mime: types[file.pathExtension] ?? "application/octet-stream", data: bytes, headOnly: method == "HEAD")
    }
    private func respond(_ connection: NWConnection, _ status: String, mime: String = "text/plain", data: Data = Data(), headOnly: Bool = false) {
        let headers = "HTTP/1.1 \(status)\r\nContent-Type: \(mime)\r\nContent-Length: \(data.count)\r\nConnection: close\r\nCache-Control: no-cache\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\n\r\n"
        var response = Data(headers.utf8); if !headOnly { response.append(data) }
        connection.send(content: response, completion: .contentProcessed { _ in connection.cancel() })
    }
    func stop() {
        queue.sync { stopped = true; listener?.cancel(); listener = nil; for connection in active.values { connection.cancel() }; active.removeAll() }
    }
}
