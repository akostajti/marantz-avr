import Foundation

/// Cuts a byte stream into complete CR-terminated lines. Device input is not trusted:
/// a line longer than `limit` is thrown away, all of it.
struct LineFramer {
    let limit: Int
    private var pending = Data()
    private var discarding = false

    init(limit: Int = 16 * 1024) {
        self.limit = limit
    }

    /// The lines completed by this chunk, each with its CR.
    mutating func add(_ chunk: Data) -> String? {
        var lines = Data()
        for byte in chunk {
            if byte == 0x0D {
                if !discarding {
                    pending.append(byte)
                    lines.append(pending)
                }
                pending = Data()
                discarding = false
            } else if !discarding {
                pending.append(byte)
                if pending.count > limit {
                    pending = Data()
                    discarding = true
                }
            }
        }
        return lines.isEmpty ? nil : String(decoding: lines, as: UTF8.self)
    }
}
