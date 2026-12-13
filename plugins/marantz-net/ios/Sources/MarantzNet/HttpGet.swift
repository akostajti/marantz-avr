import Foundation

/// The receiver's settings pages use a self-signed certificate. It is accepted on that port,
/// on a LAN address, and nowhere else (the same rule as src/transport/node.ts).
private let setupPort = 10443
private let maxBody = 512 * 1024

func isLanHost(_ host: String) -> Bool {
    if host.range(of: "^[A-Za-z0-9-]+\\.local\\.?$", options: [.regularExpression, .caseInsensitive]) != nil { return true }
    // Exactly four numbers without leading zeros: some resolvers read "010" as octal.
    let texts = host.split(separator: ".", omittingEmptySubsequences: false)
    let parts = texts.compactMap { text in UInt8(text).flatMap { String($0) == String(text) ? $0 : nil } }
    guard texts.count == 4, parts.count == 4 else { return false }
    switch (parts[0], parts[1]) {
    case (10, _), (192, 168), (169, 254): return true
    case (172, let second): return (16...31).contains(second)
    default: return false
    }
}

func acceptsSelfSigned(method: String, host: String, port: Int) -> Bool {
    method == NSURLAuthenticationMethodServerTrust && port == setupPort && isLanHost(host)
}

struct HttpAnswer {
    let status: Int
    let body: String
}

/// One GET: no cache, no cookies, no redirects, bounded in time and size. Any status is an answer.
final class HttpGet: NSObject, URLSessionDataDelegate {
    private let timeout: TimeInterval
    private let done: (Result<HttpAnswer, Error>) -> Void
    private var body = Data()
    private var tooLarge = false

    init(timeout: TimeInterval, done: @escaping (Result<HttpAnswer, Error>) -> Void) {
        self.timeout = timeout
        self.done = done
    }

    func start(_ url: URL) {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = timeout
        configuration.timeoutIntervalForResource = timeout
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.httpShouldSetCookies = false
        // The session keeps its delegate alive until it is invalidated.
        let session = URLSession(configuration: configuration, delegate: self, delegateQueue: nil)
        session.dataTask(with: url).resume()
        session.finishTasksAndInvalidate()
    }

    func urlSession(_ session: URLSession, didReceive challenge: URLAuthenticationChallenge,
                    completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        let space = challenge.protectionSpace
        if acceptsSelfSigned(method: space.authenticationMethod, host: space.host, port: space.port),
           let trust = space.serverTrust {
            completionHandler(.useCredential, URLCredential(trust: trust))
        } else {
            completionHandler(.performDefaultHandling, nil)
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        body.append(data)
        if body.count > maxBody {
            tooLarge = true
            dataTask.cancel()
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        if tooLarge {
            done(.failure(NSError(domain: "marantz-net", code: 1, userInfo: [NSLocalizedDescriptionKey: "body too large"])))
        } else if let error = error {
            done(.failure(error))
        } else {
            let status = (task.response as? HTTPURLResponse)?.statusCode ?? 0
            done(.success(HttpAnswer(status: status, body: String(decoding: body, as: UTF8.self))))
        }
    }
}
