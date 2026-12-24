import UIKit
import Capacitor
import FirebaseCore
import FirebaseMessaging

@main
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        if FirebaseApp.app() == nil { FirebaseApp.configure() }
        // iPhone feel: swipe from the left edge to go back, no grey flash behind the app while it loads.
        DispatchQueue.main.async { [weak self] in
            guard let vc = self?.window?.rootViewController as? CAPBridgeViewController, let wv = vc.webView else { return }
            wv.allowsBackForwardNavigationGestures = true
            wv.isOpaque = false
            // Navy while the opening sequence runs (matches the launch screen, no white flash), then the normal grey.
            let navy = UIColor(red: 0.043, green: 0.145, blue: 0.271, alpha: 1)
            wv.backgroundColor = navy
            wv.scrollView.backgroundColor = navy
            wv.scrollView.contentInsetAdjustmentBehavior = .never
            DispatchQueue.main.asyncAfter(deadline: .now() + 3.0) {
                wv.backgroundColor = UIColor.systemGroupedBackground
                wv.scrollView.backgroundColor = UIColor.systemGroupedBackground
            }
        }
        // Long-press the app icon: quick action chosen before the app was running. Open it once the screens are up.
        if let item = launchOptions?[.shortcutItem] as? UIApplicationShortcutItem {
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.6) { [weak self] in self?.openQuick(item) }
            return false
        }
        return true
    }

    // Long-press the app icon while the app is already running.
    func application(_ application: UIApplication, performActionFor shortcutItem: UIApplicationShortcutItem, completionHandler: @escaping (Bool) -> Void) {
        openQuick(shortcutItem)
        completionHandler(true)
    }

    private func openQuick(_ item: UIApplicationShortcutItem) {
        let path = (item.userInfo?["path"] as? String) ?? "/"
        guard let url = URL(string: "https://provenowl.web.app" + path) else { return }
        _ = ApplicationDelegateProxy.shared.application(UIApplication.shared, open: url, options: [:])
    }

    // Push: hand Firebase the Apple token, then give the web app the FCM token (the server sends through FCM).
    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        Messaging.messaging().apnsToken = deviceToken
        Messaging.messaging().token { token, error in
            if let error = error {
                NotificationCenter.default.post(name: .capacitorDidFailToRegisterForRemoteNotifications, object: error)
            } else if let token = token {
                NotificationCenter.default.post(name: .capacitorDidRegisterForRemoteNotifications, object: token)
            }
        }
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        NotificationCenter.default.post(name: .capacitorDidFailToRegisterForRemoteNotifications, object: error)
    }

    func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
        return ApplicationDelegateProxy.shared.application(app, open: url, options: options)
    }

    func application(_ application: UIApplication, continue userActivity: NSUserActivity, restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void) -> Bool {
        return ApplicationDelegateProxy.shared.application(application, continue: userActivity, restorationHandler: restorationHandler)
    }
}
