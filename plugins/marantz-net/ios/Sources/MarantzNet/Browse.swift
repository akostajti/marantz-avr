import Foundation
import Network
import dnssd

/// Continuous Bonjour browse. A found service is resolved to an IPv4 address, which the app
/// then verifies itself. All calls and callbacks are on `queue`.
final class Browse {
    private let queue: DispatchQueue
    private let service: (String, String, String) -> Void
    private let failure: (String) -> Void
    private let recovered: () -> Void
    private var denied: Set<String> = []
    private var browsers: [String: NWBrowser] = [:]
    private var resolving: [ObjectIdentifier: NWConnection] = [:]
    private var stopped = false

    init(types: [String], queue: DispatchQueue,
         service: @escaping (String, String, String) -> Void, failure: @escaping (String) -> Void,
         recovered: @escaping () -> Void) {
        self.queue = queue
        self.service = service
        self.failure = failure
        self.recovered = recovered
        types.forEach(start)
    }

    func stop() {
        stopped = true
        browsers.values.forEach { $0.cancel() }
        browsers = [:]
        resolving.values.forEach { $0.cancel() }
        resolving = [:]
    }

    private func start(_ type: String) {
        guard !stopped else { return }
        let browser = NWBrowser(for: .bonjour(type: type, domain: "local."), using: NWParameters())
        browser.stateUpdateHandler = { [weak self, weak browser] state in
            guard let self = self, !self.stopped else { return }
            switch state {
            case .ready:
                if self.denied.remove(type) != nil, self.denied.isEmpty { self.recovered() }
            case .waiting(let error):
                if Self.isDenied(error) { self.deny(type) }
            case .failed(let error):
                browser?.cancel()
                // A denied browse is not retried: coming back to the app starts a new one.
                if Self.isDenied(error) { return self.deny(type) }
                self.failure("unavailable")
                self.queue.asyncAfter(deadline: .now() + 1) { [weak self] in self?.start(type) }
            default:
                break
            }
        }
        browser.browseResultsChangedHandler = { [weak self] _, changes in
            for change in changes {
                switch change {
                case .added(let result): self?.resolve(result.endpoint, type: type)
                case .changed(_, let result, _): self?.resolve(result.endpoint, type: type)
                default: break
                }
            }
        }
        browsers[type] = browser
        browser.start(queue: queue)
    }

    private func deny(_ type: String) {
        denied.insert(type)
        failure("permission-denied")
    }

    private static func isDenied(_ error: NWError) -> Bool {
        if case .dns(let code) = error { return code == DNSServiceErrorType(kDNSServiceErr_PolicyDenied) }
        return false
    }

    /// NWBrowser only names the service; a short connection to it tells the address.
    private func resolve(_ endpoint: NWEndpoint, type: String) {
        guard !stopped, case .service(let name, _, _, _) = endpoint else { return }
        let parameters = NWParameters.tcp
        (parameters.defaultProtocolStack.internetProtocol as? NWProtocolIP.Options)?.version = .v4
        let connection = NWConnection(to: endpoint, using: parameters)
        let key = ObjectIdentifier(connection)
        resolving[key] = connection
        let finish: () -> Void = { [weak self] in
            self?.resolving.removeValue(forKey: key)?.cancel()
        }
        connection.stateUpdateHandler = { [weak self, weak connection] state in
            switch state {
            case .ready:
                if case .hostPort(let host, _) = connection?.currentPath?.remoteEndpoint,
                   case .ipv4(let address) = host, let self = self, !self.stopped {
                    // The description may end in "%en0".
                    self.service(name, type, String("\(address)".prefix { $0 != "%" }))
                }
                finish()
            case .failed:
                finish()
            default:
                break
            }
        }
        connection.start(queue: queue)
        queue.asyncAfter(deadline: .now() + 3, execute: finish)
    }
}
