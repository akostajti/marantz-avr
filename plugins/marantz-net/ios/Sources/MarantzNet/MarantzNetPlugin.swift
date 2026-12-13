import Capacitor
import Foundation
import Network
import dnssd

/// The platform half of `Transport` (src/transport/types.ts). JavaScript chooses the ids, so an event
/// can be routed as soon as it arrives. All state lives on one serial queue.
@objc(MarantzNetPlugin)
public class MarantzNetPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "MarantzNetPlugin"
    public let jsName = "MarantzNet"
    public let pluginMethods: [CAPPluginMethod] = ["reset", "browse", "stopBrowse", "connect", "send", "close", "httpGet", "subnet"]
        .map { CAPPluginMethod(name: $0, returnType: CAPPluginReturnPromise) }

    private let queue = DispatchQueue(label: "marantz-net")
    private var browses: [Int: Browse] = [:]
    private var sockets: [Int: LineSocket] = [:]

    /// A new page numbers its sockets from 1 again, and iOS can reload the page at any time:
    /// whatever an earlier page left open is closed first.
    @objc func reset(_ call: CAPPluginCall) {
        queue.async {
            self.browses.values.forEach { $0.stop() }
            self.sockets.values.forEach { $0.close() }
            self.browses = [:]
            self.sockets = [:]
            call.resolve()
        }
    }

    @objc func browse(_ call: CAPPluginCall) {
        guard let id = call.getInt("id"), let types = call.getArray("types", String.self) else {
            return call.reject("id and types are required")
        }
        queue.async {
            self.browses[id]?.stop()
            self.browses[id] = Browse(
                types: types, queue: self.queue,
                service: { name, type, host in
                    self.notifyListeners("service", data: ["id": id, "name": name, "type": type, "host": host])
                },
                failure: { error in self.notifyListeners("browseError", data: ["id": id, "error": error]) },
                recovered: { self.notifyListeners("browseReady", data: ["id": id]) })
            call.resolve()
        }
    }

    @objc func stopBrowse(_ call: CAPPluginCall) {
        let id = call.getInt("id") ?? -1
        queue.async {
            self.browses.removeValue(forKey: id)?.stop()
            call.resolve()
        }
    }

    @objc func connect(_ call: CAPPluginCall) {
        guard let id = call.getInt("id"), let host = call.getString("host"),
              let number = call.getInt("port"), (1...65535).contains(number),
              let port = NWEndpoint.Port(rawValue: UInt16(number)) else {
            return call.reject("id, host and port are required")
        }
        let timeout = Double(call.getInt("timeoutMs") ?? 3000) / 1000
        queue.async {
            let socket = LineSocket(host: NWEndpoint.Host(host), port: port, queue: self.queue)
            self.sockets[id] = socket
            socket.open(
                timeout: timeout,
                opened: { error in
                    if let error = error {
                        self.sockets.removeValue(forKey: id)
                        call.reject(error)
                    } else {
                        call.resolve()
                    }
                },
                data: { text in self.notifyListeners("data", data: ["id": id, "text": text]) },
                closed: {
                    self.sockets.removeValue(forKey: id)
                    self.notifyListeners("closed", data: ["id": id])
                })
        }
    }

    @objc func send(_ call: CAPPluginCall) {
        let id = call.getInt("id") ?? -1
        let text = call.getString("text") ?? ""
        queue.async {
            self.sockets[id]?.send(text)
            call.resolve()
        }
    }

    @objc func close(_ call: CAPPluginCall) {
        let id = call.getInt("id") ?? -1
        queue.async {
            self.sockets.removeValue(forKey: id)?.close()
            call.resolve()
        }
    }

    @objc func httpGet(_ call: CAPPluginCall) {
        guard let text = call.getString("url"), let url = URL(string: text),
              url.scheme == "http" || url.scheme == "https" else {
            return call.reject("an http or https url is required")
        }
        let timeout = Double(call.getInt("timeoutMs") ?? 3000) / 1000
        HttpGet(timeout: timeout) { result in
            switch result {
            case .success(let answer): call.resolve(["status": answer.status, "body": answer.body])
            case .failure(let error): call.reject(error.localizedDescription)
            }
        }.start(url)
    }

    @objc func subnet(_ call: CAPPluginCall) {
        if let value = localSubnet() {
            call.resolve(["subnet": value])
        } else {
            call.resolve()
        }
    }

    deinit {
        browses.values.forEach { $0.stop() }
        sockets.values.forEach { $0.close() }
    }
}
