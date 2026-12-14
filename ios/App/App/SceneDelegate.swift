import UIKit
import Capacitor

private final class PWCBridgeViewController: CAPBridgeViewController {
    private static let navBackground = UIColor { traits in
        traits.userInterfaceStyle == .dark
            ? UIColor(red: 0x0F / 255.0, green: 0x1A / 255.0, blue: 0x14 / 255.0, alpha: 1.0)
            : UIColor(red: 0x15 / 255.0, green: 0x38 / 255.0, blue: 0x2A / 255.0, alpha: 1.0)
    }

    private static let pageBackground = UIColor { traits in
        traits.userInterfaceStyle == .dark
            ? UIColor(red: 0x15 / 255.0, green: 0x14 / 255.0, blue: 0x0E / 255.0, alpha: 1.0)
            : UIColor(red: 0xF4 / 255.0, green: 0xEE / 255.0, blue: 0xDF / 255.0, alpha: 1.0)
    }

    private func configureWebViewAppearance() {
        guard let webView = webView else { return }
        #if compiler(>=6.2)
        if #available(iOS 26.0, *) {
            webView.scrollView.topEdgeEffect.isHidden = true
            webView.scrollView.bottomEdgeEffect.isHidden = true
            webView.scrollView.leftEdgeEffect.isHidden = true
            webView.scrollView.rightEdgeEffect.isHidden = true
        }
        #endif
        webView.underPageBackgroundColor = Self.navBackground
        webView.backgroundColor = Self.pageBackground
        webView.scrollView.backgroundColor = Self.pageBackground
    }

    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        configureWebViewAppearance()
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        configureWebViewAppearance()
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        configureWebViewAppearance()
    }
}

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = PWCBridgeViewController()
        window?.makeKeyAndVisible()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}
