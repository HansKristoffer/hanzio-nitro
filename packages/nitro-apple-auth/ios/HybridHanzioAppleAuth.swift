internal import AuthenticationServices
internal import Foundation
internal import NitroModules
internal import UIKit

final class HybridHanzioAppleAuth: HybridHanzioAppleAuthSpec {
  private var activeDelegate: AppleSignInDelegate?

  func isAvailable() throws -> Bool {
    return true
  }

  func signIn(nonce: String?) throws -> any Promise<AppleSignInResult> {
    Promise.async {
      try await withCheckedThrowingContinuation { continuation in
        DispatchQueue.main.async {
          // A second request would replace the delegate, and the first would never settle.
          guard self.activeDelegate == nil else {
            continuation.resume(throwing: NSError(
              domain: "HanzioAppleAuth",
              code: -2,
              userInfo: [NSLocalizedDescriptionKey: "Sign in with Apple is already open"]
            ))
            return
          }
          let provider = ASAuthorizationAppleIDProvider()
          let request = provider.createRequest()
          request.requestedScopes = [.fullName, .email]
          request.nonce = nonce
          let controller = ASAuthorizationController(authorizationRequests: [request])
          let delegate = AppleSignInDelegate { result in
            self.activeDelegate = nil
            continuation.resume(with: result)
          }
          self.activeDelegate = delegate
          controller.delegate = delegate
          controller.presentationContextProvider = delegate
          controller.performRequests()
        }
      }
    }
  }
}

private final class AppleSignInDelegate: NSObject, ASAuthorizationControllerDelegate,
  ASAuthorizationControllerPresentationContextProviding {
  private let completion: (Result<AppleSignInResult, Error>) -> Void

  init(completion: @escaping (Result<AppleSignInResult, Error>) -> Void) {
    self.completion = completion
  }

  func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    return scenes.first?.windows.first(where: { $0.isKeyWindow }) ?? UIWindow()
  }

  func authorizationController(
    controller: ASAuthorizationController,
    didCompleteWithAuthorization authorization: ASAuthorization
  ) {
    guard let credential = authorization.credential as? ASAuthorizationAppleIDCredential,
          let tokenData = credential.identityToken,
          let token = String(data: tokenData, encoding: .utf8) else {
      completion(.failure(NSError(domain: "HanzioAppleAuth", code: -1)))
      return
    }
    completion(.success(AppleSignInResult(
      identityToken: token,
      email: credential.email ?? "",
      givenName: credential.fullName?.givenName ?? "",
      familyName: credential.fullName?.familyName ?? ""
    )))
  }

  func authorizationController(controller: ASAuthorizationController, didCompleteWithError error: Error) {
    completion(.failure(error))
  }
}
