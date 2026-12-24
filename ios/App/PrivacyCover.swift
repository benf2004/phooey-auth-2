import SwiftUI
import UIKit

// Root view overlays sit underneath presented controllers. A non-key scene window
// covers the entire presentation stack while iOS takes its app switcher snapshot.
struct PrivacyCover: UIViewRepresentable {
  let model: VaultModel
  func makeUIView(context: Context) -> Anchor {
    let anchor = Anchor()
    anchor.model = model
    return anchor
  }
  func updateUIView(_ view: Anchor, context: Context) {}
  static func dismantleUIView(_ view: Anchor, coordinator: ()) { view.detach() }
  final class Anchor: UIView, UIGestureRecognizerDelegate {
    weak var model: VaultModel?
    private let observer = UITapGestureRecognizer()
    // Observe the window that owns both the list and presented sheets. Refuse
    // every gesture so the observer cannot consume a tap, scroll or key press.
    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch)
      -> Bool
    {
      model?.interacted()
      return false
    }
    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive press: UIPress)
      -> Bool
    {
      model?.interacted()
      return false
    }
    @objc private func edited(_ notice: Notification) {
      guard let field = notice.object as? UIView, field.isFirstResponder,
        field.window?.windowScene === scene
      else { return }
      model?.interacted()
    }
    private var curtain: UIWindow?
    private weak var scene: UIWindowScene?
    override func didMoveToWindow() {
      super.didMoveToWindow()
      guard let current = window?.windowScene, current !== scene else { return }
      detach()
      scene = current
      observer.delegate = self
      observer.cancelsTouchesInView = false
      window?.addGestureRecognizer(observer)
      let center = NotificationCenter.default
      for name in [UITextField.textDidChangeNotification, UITextView.textDidChangeNotification] {
        center.addObserver(self, selector: #selector(edited(_:)), name: name, object: nil)
      }
      center.addObserver(
        self, selector: #selector(cover), name: UIScene.willDeactivateNotification, object: current)
      center.addObserver(
        self, selector: #selector(cover), name: UIScene.didEnterBackgroundNotification,
        object: current)
      center.addObserver(
        self, selector: #selector(uncover), name: UIScene.didActivateNotification, object: current)
      if current.activationState != .foregroundActive { cover() }
    }
    @objc func cover() {
      guard let scene, curtain == nil else { return }
      let front = UIWindow(windowScene: scene)
      let controller = UIViewController()
      controller.view.backgroundColor = .systemBackground
      controller.view.accessibilityViewIsModal = true
      front.rootViewController = controller
      front.windowLevel = UIWindow.Level.alert + 1
      front.isHidden = false
      curtain = front
    }
    @objc func uncover() {
      curtain?.isHidden = true
      curtain = nil
    }
    func detach() {
      observer.view?.removeGestureRecognizer(observer)
      NotificationCenter.default.removeObserver(self)
      uncover()
      scene = nil
    }
  }
}
