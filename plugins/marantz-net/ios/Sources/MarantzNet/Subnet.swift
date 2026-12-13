import Foundation

/// First three octets of the Wi-Fi network ("192.168.1"), or nil without a private IPv4 address.
func localSubnet() -> String? {
    var list: UnsafeMutablePointer<ifaddrs>?
    guard getifaddrs(&list) == 0 else { return nil }
    defer { freeifaddrs(list) }
    var entry = list
    while let current = entry?.pointee {
        entry = current.ifa_next
        guard let address = current.ifa_addr, address.pointee.sa_family == UInt8(AF_INET),
              String(cString: current.ifa_name).hasPrefix("en"),
              current.ifa_flags & UInt32(IFF_UP) != 0 else { continue }
        var host = [CChar](repeating: 0, count: Int(NI_MAXHOST))
        guard getnameinfo(address, socklen_t(address.pointee.sa_len), &host, socklen_t(host.count),
                          nil, 0, NI_NUMERICHOST) == 0 else { continue }
        let parts = String(cString: host).split(separator: ".")
        guard parts.count == 4, let first = Int(parts[0]), let second = Int(parts[1]) else { continue }
        if first == 10 || (first == 192 && second == 168) || (first == 172 && (16...31).contains(second)) {
            return parts.prefix(3).joined(separator: ".")
        }
    }
    return nil
}
