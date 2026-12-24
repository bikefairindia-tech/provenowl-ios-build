import Foundation
import Capacitor
import CoreNFC

/// Raw ISO 7816 APDUs to an ePassport chip or the ProvenOwl NFC card. All crypto happens in JavaScript.
@objc(NfcCardPlugin)
public class NfcCardPlugin: CAPPlugin, CAPBridgedPlugin, NFCTagReaderSessionDelegate {
    public let identifier = "NfcCardPlugin"
    public let jsName = "NfcCard"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "transceive", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "message", returnType: CAPPluginReturnPromise),
    ]

    private var session: NFCTagReaderSession?
    private var tag: NFCISO7816Tag?
    private var waiting: CAPPluginCall?

    private static func hex(_ d: Data) -> String { d.map { String(format: "%02X", $0) }.joined() }
    private static func unhex(_ s: String) -> Data {
        var out = Data()
        var i = s.startIndex
        while i < s.endIndex, let j = s.index(i, offsetBy: 2, limitedBy: s.endIndex) {
            if let b = UInt8(s[i..<j], radix: 16) { out.append(b) }
            i = j
        }
        return out
    }

    @objc func status(_ call: CAPPluginCall) {
        let ok = NFCTagReaderSession.readingAvailable
        call.resolve(["supported": ok, "on": ok])
    }

    @objc func start(_ call: CAPPluginCall) {
        guard NFCTagReaderSession.readingAvailable else { call.reject("This iPhone can’t read NFC chips."); return }
        let text = call.getString("message") ?? "Hold your iPhone near the card."
        DispatchQueue.main.async {
            self.finish(nil)
            self.waiting = call
            guard let s = NFCTagReaderSession(pollingOption: [.iso14443], delegate: self, queue: nil) else {
                self.waiting = nil
                call.reject("NFC isn’t available right now.")
                return
            }
            s.alertMessage = text
            self.session = s
            s.begin()
        }
    }

    @objc func message(_ call: CAPPluginCall) {
        session?.alertMessage = call.getString("text") ?? ""
        call.resolve()
    }

    @objc func transceive(_ call: CAPPluginCall) {
        guard let t = tag else { call.reject("The chip moved away. Hold it still and start again."); return }
        let raw = NfcCardPlugin.unhex(call.getString("apdu") ?? "")
        guard let apdu = NFCISO7816APDU(data: raw) else { call.reject("Bad command."); return }
        t.sendCommand(apdu: apdu) { data, sw1, sw2, error in
            if error != nil { call.reject("The chip moved away. Hold it still and start again."); return }
            var res = data
            res.append(sw1)
            res.append(sw2)
            call.resolve(["res": NfcCardPlugin.hex(res)])
        }
    }

    @objc func stop(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.finish(nil)
            call.resolve()
        }
    }

    private func finish(_ error: String?) {
        if let w = waiting { w.reject(error ?? "Stopped."); waiting = nil }
        tag = nil
        if let s = session {
            if let e = error { s.invalidate(errorMessage: e) } else { s.invalidate() }
        }
        session = nil
    }

    // MARK: NFCTagReaderSessionDelegate
    public func tagReaderSessionDidBecomeActive(_ session: NFCTagReaderSession) {}

    public func tagReaderSession(_ session: NFCTagReaderSession, didInvalidateWithError error: Error) {
        DispatchQueue.main.async {
            if let w = self.waiting {
                let code = (error as? NFCReaderError)?.code
                w.reject(code == .readerSessionInvalidationErrorUserCanceled ? "Cancelled." : "No chip found. Hold the top of the iPhone on it and keep still.")
                self.waiting = nil
            }
            if self.session === session { self.session = nil; self.tag = nil }
        }
    }

    public func tagReaderSession(_ session: NFCTagReaderSession, didDetect tags: [NFCTag]) {
        guard let first = tags.first else { return }
        guard case let .iso7816(t) = first else {
            session.invalidate(errorMessage: "This isn’t a passport chip or ProvenOwl card.")
            return
        }
        session.connect(to: first) { error in
            DispatchQueue.main.async {
                guard let w = self.waiting else { return }
                self.waiting = nil
                if error != nil { w.reject("Hold it still and try again."); session.invalidate(errorMessage: "Try again."); return }
                self.tag = t
                session.alertMessage = "Reading… keep still."
                w.resolve(["uid": NfcCardPlugin.hex(t.identifier)])
            }
        }
    }
}
