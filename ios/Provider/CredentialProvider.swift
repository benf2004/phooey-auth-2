import AuthenticationServices
import SwiftUI

final class CredentialProvider: ASCredentialProviderViewController {
  private var child: UIHostingController<AutoFillSheet>?
  private var session: AutoFillSession?
  private var obscured = false
  private var finished = false

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .systemBackground
    NotificationCenter.default.addObserver(
      self, selector: #selector(conceal), name: .NSExtensionHostWillResignActive, object: nil)
    NotificationCenter.default.addObserver(
      self, selector: #selector(reveal), name: .NSExtensionHostDidBecomeActive, object: nil)
    NotificationCenter.default.addObserver(
      self, selector: #selector(cancel), name: .NSExtensionHostDidEnterBackground, object: nil)
  }

  @objc private func conceal() {
    obscured = true
    child?.view.isHidden = true
    session?.conceal()
  }

  @objc private func reveal() {
    guard !finished else { return }
    session?.reveal()
    guard !finished else { return }
    obscured = false
    child?.view.isHidden = false
  }

  override func provideCredentialWithoutUserInteraction(
    for credentialRequest: any ASCredentialRequest
  ) {
    extensionContext.cancelRequest(withError: ASExtensionError(.userInteractionRequired))
  }

  override func prepareOneTimeCodeCredentialList(
    for serviceIdentifiers: [ASCredentialServiceIdentifier]
  ) {
    do { try presentRequest(AutoFillTarget(services: serviceIdentifiers)) } catch { cancel() }
  }

  override func prepareInterfaceToProvideCredential(for credentialRequest: any ASCredentialRequest)
  {
    do {
      guard credentialRequest.type == .oneTimeCode,
        let identity = credentialRequest.credentialIdentity as? ASOneTimeCodeCredentialIdentity
      else { throw Store.failure }
      try presentRequest(AutoFillTarget(identity: identity))
    } catch { cancel() }
  }

  private func presentRequest(_ target: AutoFillTarget) throws {
    guard !finished, session == nil else { throw Store.failure }
    let request = try AutoFillSession(target: target, profiles: Store.profiles()) {
      [weak self] code in
      self?.complete(code)
    }
    session = request
    if obscured { request.conceal() }
    let c = UIHostingController(rootView: AutoFillSheet(session: request))
    child = c
    addChild(c)
    c.view.isHidden = obscured
    view.addSubview(c.view)
    c.view.frame = view.bounds
    c.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    c.didMove(toParent: self)
  }

  @objc private func cancel() {
    if let session { session.cancel() } else { complete(nil) }
  }

  private func complete(_ code: String?) {
    guard !finished else { return }
    finished = true
    child?.view.isHidden = true
    session = nil
    if let code, !obscured {
      extensionContext.completeOneTimeCodeRequest(
        using: ASOneTimeCodeCredential(code: code), completionHandler: nil)
    } else {
      extensionContext.cancelRequest(withError: ASExtensionError(.userCanceled))
    }
  }
}
