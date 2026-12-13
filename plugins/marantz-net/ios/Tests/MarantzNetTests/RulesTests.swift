import XCTest
@testable import MarantzNet

final class RulesTests: XCTestCase {
    func testSelfSignedIsAcceptedOnlyOnLanAddresses() {
        for host in ["192.168.1.10", "10.0.0.1", "172.16.0.1", "172.31.255.1", "169.254.1.1", "receiver.local", "receiver.LOCAL"] {
            XCTAssertTrue(isLanHost(host), host)
        }
        for host in ["8.8.8.8", "172.32.0.1", "127.0.0.1", "010.0.0.1", "192.168.1", "192.168..1.1",
                     "192.168.1.10.", "192.168.1.256", "example.com", "evil.local.example.com"] {
            XCTAssertFalse(isLanHost(host), host)
        }
    }

    func testSelfSignedNeedsTheSettingsPortAndAServerCertificate() {
        let trust = NSURLAuthenticationMethodServerTrust
        XCTAssertTrue(acceptsSelfSigned(method: trust, host: "192.168.1.10", port: 10443))
        XCTAssertFalse(acceptsSelfSigned(method: trust, host: "192.168.1.10", port: 443))
        XCTAssertFalse(acceptsSelfSigned(method: trust, host: "8.8.8.8", port: 10443))
        XCTAssertFalse(acceptsSelfSigned(method: NSURLAuthenticationMethodHTTPBasic, host: "192.168.1.10", port: 10443))
    }

    func testBrowseRecoversWhenATypeHadBothFailedAndBeenDenied() {
        var health = BrowseHealth()
        health.fail("_http._tcp")
        health.deny("_http._tcp")
        XCTAssertTrue(health.ready("_http._tcp"))
        XCTAssertFalse(health.ready("_http._tcp"))
    }

    func testBrowseStaysBrokenWhileAnyTypeIs() {
        var health = BrowseHealth()
        health.deny("_http._tcp")
        health.fail("_raop._tcp")
        XCTAssertFalse(health.ready("_http._tcp"))
        XCTAssertTrue(health.ready("_raop._tcp"))
    }

    func testServiceNameDropsTheHardwareAddress() {
        XCTAssertEqual(serviceName("AABBCCDDEEFF@Marantz NR1200"), "Marantz NR1200")
        XCTAssertEqual(serviceName("Marantz NR1200"), "Marantz NR1200")
        XCTAssertEqual(serviceName("me@home"), "me@home")
    }

    func testLinesArriveWholeEvenWhenACharacterIsSplit() {
        var framer = LineFramer()
        let bytes = Array("SSFUNTV Zoé\r".utf8)
        XCTAssertNil(framer.add(Data(bytes.prefix(bytes.count - 2))))
        XCTAssertEqual(framer.add(Data(bytes.suffix(2))), "SSFUNTV Zoé\r")
    }

    func testSeveralLinesAndARest() {
        var framer = LineFramer()
        XCTAssertEqual(framer.add(Data("PWON\rMV47\rMU".utf8)), "PWON\rMV47\r")
        XCTAssertEqual(framer.add(Data("OFF\r".utf8)), "MUOFF\r")
    }

    func testNothingOfAnOversizedLineSurvives() {
        var framer = LineFramer(limit: 8)
        XCTAssertNil(framer.add(Data("0123456789".utf8)))
        XCTAssertNil(framer.add(Data("MV80".utf8)))
        XCTAssertEqual(framer.add(Data("\rMV40\r".utf8)), "MV40\r")
    }
}
