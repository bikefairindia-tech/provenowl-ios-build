import UIKit
import Capacitor

/// Registers the app's own native plugins (passport / card NFC and App Attest).
class MainViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(NfcCardPlugin())
        bridge?.registerPluginInstance(DeviceCheckPlugin())
    }
}
