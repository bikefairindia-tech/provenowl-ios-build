import Foundation
import Capacitor
import DeviceCheck
import CryptoKit

/// App Attest: Apple confirms this is the genuine ProvenOwl app on a real iPhone. The server verifies the attestation.
@objc(DeviceCheckPlugin)
public class DeviceCheckPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "DeviceCheckPlugin"
    public let jsName = "DeviceCheck"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "attest", returnType: CAPPluginReturnPromise),
    ]

    @objc func attest(_ call: CAPPluginCall) {
        let nonce = call.getString("nonce") ?? ""
        let service = DCAppAttestService.shared
        guard nonce.count >= 16 else { call.reject("bad nonce"); return }
        guard service.isSupported else { call.reject("App Attest isn’t supported on this device."); return }
        let hash = Data(SHA256.hash(data: Data(nonce.utf8)))
        service.generateKey { keyId, error in
            guard let keyId = keyId, error == nil else { call.reject("Device check unavailable."); return }
            service.attestKey(keyId, clientDataHash: hash) { attestation, err in
                guard let att = attestation, err == nil else { call.reject("Device check unavailable."); return }
                call.resolve(["platform": "ios", "keyId": keyId, "attestation": att.base64EncodedString()])
            }
        }
    }
}
