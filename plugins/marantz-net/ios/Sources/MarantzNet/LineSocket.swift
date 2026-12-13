import Foundation
import Network

/// A TCP connection that hands over complete CR-terminated lines only, so a character split
/// between two packets is never decoded in halves. All calls and callbacks are on `queue`.
final class LineSocket {
    /// Device input is not trusted: a "line" longer than this is thrown away.
    private static let maxPending = 16 * 1024

    private let connection: NWConnection
    private let queue: DispatchQueue
    private var pending = Data()
    private var isOpen = false
    private var finished = false
    private var opened: ((String?) -> Void)?
    private var data: ((String) -> Void)?
    private var closed: (() -> Void)?

    init(host: NWEndpoint.Host, port: NWEndpoint.Port, queue: DispatchQueue) {
        connection = NWConnection(host: host, port: port, using: .tcp)
        self.queue = queue
    }

    func open(timeout: TimeInterval, opened: @escaping (String?) -> Void,
              data: @escaping (String) -> Void, closed: @escaping () -> Void) {
        self.opened = opened
        self.data = data
        self.closed = closed
        connection.stateUpdateHandler = { [weak self] state in
            guard let self = self else { return }
            switch state {
            case .ready:
                guard !self.finished, !self.isOpen else { return }
                self.isOpen = true
                self.settle(nil)
                self.receive()
            case .waiting(let error):
                // A refused connection waits for the network to change. The app retries by itself.
                if !self.isOpen { self.fail("\(error)") }
            case .failed(let error):
                self.fail("\(error)")
            default:
                break
            }
        }
        connection.start(queue: queue)
        queue.asyncAfter(deadline: .now() + timeout) { [weak self] in
            if let self = self, !self.isOpen { self.fail("connect timeout") }
        }
    }

    func send(_ text: String) {
        guard isOpen, !finished else { return }
        connection.send(content: Data(text.utf8), completion: .contentProcessed { [weak self] error in
            if let error = error { self?.fail("\(error)") }
        })
    }

    /// Closing from the app's side reports nothing back.
    func close() {
        if !isOpen { settle("closed") }
        finished = true
        data = nil
        closed = nil
        connection.cancel()
    }

    private func settle(_ error: String?) {
        opened?(error)
        opened = nil
    }

    private func fail(_ reason: String) {
        guard !finished else { return }
        finished = true
        connection.cancel()
        if isOpen { closed?() } else { settle(reason) }
    }

    private func receive() {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 4096) { [weak self] chunk, _, complete, error in
            guard let self = self, !self.finished else { return }
            if let chunk = chunk { self.deliver(chunk) }
            if complete || error != nil {
                self.fail("closed")
            } else {
                self.receive()
            }
        }
    }

    private func deliver(_ chunk: Data) {
        pending.append(chunk)
        if let end = pending.lastIndex(of: 0x0D) {
            let lines = pending[pending.startIndex...end]
            data?(String(decoding: lines, as: UTF8.self))
            pending = Data(pending[pending.index(after: end)...])
        }
        if pending.count > Self.maxPending { pending = Data() }
    }
}
