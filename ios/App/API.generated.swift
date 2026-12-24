// Generated from api/openapi.json by npm run contract.
import Foundation

extension WireRule {
  static let access: WireRule = .object(["owner","vault","epoch","version","salt","master","auth","publicKey"], ["owner": .text(36, 36, "^[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$"), "vault": .text(36, 36, "^[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$"), "epoch": .integer(1), "version": .integer(1), "salt": .text(24, 24, nil), "master": .text(96, 202, "^(?:[A-Za-z0-9+/]{96}|k1[.][A-Za-z0-9_-]{198}[AEIMQUYcgkosw048])$"), "auth": .text(96, 405, "^(?:[A-Za-z0-9+/]{96}|k1[.][A-Za-z0-9_-]{198}[AEIMQUYcgkosw048][.]k1[.][A-Za-z0-9_-]{198}[AEIMQUYcgkosw048])$"), "publicKey": .text(44, 44, nil)])
  static let device: WireRule = .object(["id","kind","created","until"], ["id": .text(64, 64, "^[a-f0-9]{64}$"), "kind": .choice(["web","apple"]), "created": .integer(1), "until": .integer(1)])
  static let sealed: WireRule = .object(["enc","ct"], ["enc": .text(88, 88, nil), "ct": .text(1, 4096, nil)])
  static let error: WireRule = .object(["error"], ["error": .text(1, 180, nil)])
  static let snapshot: WireRule = .object(["owner","vault","epoch","version","salt","master","auth","publicKey","box"], ["owner": .text(36, 36, "^[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$"), "vault": .text(36, 36, "^[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$"), "epoch": .integer(1), "version": .integer(1), "salt": .text(24, 24, nil), "master": .text(96, 202, "^(?:[A-Za-z0-9+/]{96}|k1[.][A-Za-z0-9_-]{198}[AEIMQUYcgkosw048])$"), "auth": .text(96, 405, "^(?:[A-Za-z0-9+/]{96}|k1[.][A-Za-z0-9_-]{198}[AEIMQUYcgkosw048][.]k1[.][A-Za-z0-9_-]{198}[AEIMQUYcgkosw048])$"), "publicKey": .text(44, 44, nil), "box": .text(56, 2000000, nil)])
}

enum V1Endpoint: String {
  case sendVerification = "signup/send"
  case verifyEmail = "signup/verify"
  case createAccount = "signup/complete"
  case startLogin = "login/start"
  case finishLogin = "login/finish"
  case sendLink = "login/link/request"
  case selectAccount = "login/link/redeem"
  case session = "session"
  case security = "security"
  case sessions = "sessions"
  case startReauthentication = "security/reauth/start"
  case reauthenticate = "security/reauth/finish"
  case sealTab = "session/seal"
  case resumeTab = "session/resume"
  case forgetTab = "session/forget"
  case revokeSession = "sessions/revoke"
  case signOut = "logout"
  case finishSignOut = "logout/pending"
  case readVault = "vault/read"
  case writeVault = "vault/write"
  case readAccess = "vault/access"
  case reservePassword = "security/password/reserve"
  case changePassword = "security/password"
  case authorizeRecovery = "security/recovery-challenge"
  case prepareRecovery = "recovery/prepare"
  case activateRecovery = "recovery/activate"
  case startRecovery = "recovery/start"
  case proveRecovery = "recovery/prove"
  case commitRecovery = "recovery/commit"
  case passwordStatusOperation = "security/password/status"
  case recoveryStatusOperation = "recovery/status"
  case passwordCancelOperation = "security/password/cancel"
  case recoveryCancelOperation = "recovery/cancel"

  var contract: WireContract {
    switch self {
    case .sendVerification:
      return WireContract(path: "/v1/signup/send", method: "POST", headers: [:], kind: "", authenticated: false,
        request: .object(["email"], ["email": .text(1, 320, nil)]),
        response: .object(["handle"], ["handle": .text(64, 64, "^[a-f0-9]{64}$"), "testCode": .text(6, 6, nil)]))
    case .verifyEmail:
      return WireContract(path: "/v1/signup/verify", method: "POST", headers: [:], kind: "", authenticated: false,
        request: .object(["email","handle","code"], ["email": .text(1, 320, nil), "handle": .text(64, 64, "^[a-f0-9]{64}$"), "code": .text(6, 6, nil)]),
        response: .object(["route"], ["route": .text(64, 64, "^[a-f0-9]{64}$"), "owner": .text(36, 36, "^[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$"), "grant": .text(64, 64, "^[a-f0-9]{64}$"), "existing": .boolean]))
    case .createAccount:
      return WireContract(path: "/v1/signup/complete", method: "POST", headers: ["grant": "X-Phooey-Grant"], kind: "", authenticated: false,
        request: .object(["email","snapshot","salt","verifier","signature"], ["email": .text(1, 320, nil), "snapshot": .text(1, 2004000, nil), "salt": .text(1, 512, "^[a-f0-9]+$"), "verifier": .text(1, 512, "^[a-f0-9]+$"), "signature": .text(88, 88, nil)]),
        response: .object(["snapshot","session","revoke","until","csrf"], ["snapshot": .snapshot, "session": .text(64, 64, "^[a-f0-9]{64}$"), "revoke": .text(64, 64, "^[a-f0-9]{64}$"), "until": .integer(1), "csrf": .text(64, 64, "^[a-f0-9]{64}$"), "token": .text(64, 64, "^[a-f0-9]{64}$")]))
    case .startLogin:
      return WireContract(path: "/v1/login/password/start", method: "POST", headers: [:], kind: "", authenticated: false,
        request: .object(["email"], ["email": .text(1, 320, nil)]),
        response: .object(["owner","kdf","salt","B","handle","route"], ["owner": .text(36, 36, "^[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$"), "kdf": .text(24, 24, nil), "salt": .text(1, 512, "^[a-f0-9]+$"), "B": .text(1, 512, "^[a-f0-9]+$"), "handle": .text(64, 64, "^[a-f0-9]{64}$"), "route": .text(64, 64, "^[a-f0-9]{64}$")]))
    case .finishLogin:
      return WireContract(path: "/v1/login/password/finish", method: "POST", headers: ["route": "X-Phooey-Route"], kind: "", authenticated: false,
        request: .object(["handle","A","M1"], ["handle": .text(64, 64, "^[a-f0-9]{64}$"), "A": .text(1, 512, "^[a-f0-9]+$"), "M1": .text(1, 512, "^[a-f0-9]+$")]),
        response: .object(["snapshot","session","revoke","until","csrf","M2"], ["snapshot": .snapshot, "session": .text(64, 64, "^[a-f0-9]{64}$"), "revoke": .text(64, 64, "^[a-f0-9]{64}$"), "until": .integer(1), "csrf": .text(64, 64, "^[a-f0-9]{64}$"), "token": .text(64, 64, "^[a-f0-9]{64}$"), "M2": .text(1, 512, "^[a-f0-9]+$")]))
    case .sendLink:
      return WireContract(path: "/v1/login/link/request", method: "POST", headers: [:], kind: "", authenticated: false,
        request: .object(["email"], ["email": .text(1, 320, nil)]),
        response: .object([], ["testLink": .text(1, 4096, nil)]))
    case .selectAccount:
      return WireContract(path: "/v1/login/link/redeem", method: "POST", headers: ["route": "X-Phooey-Route", "key": "X-Phooey-Link"], kind: "", authenticated: false,
        request: .object([], [:]),
        response: .object(["email"], ["email": .text(1, 320, nil)]))
    case .session:
      return WireContract(path: "/v1/session", method: "GET", headers: ["route": "X-Phooey-Route", "session": "X-Phooey-Session"], kind: "", authenticated: true,
        request: .object([], [:]),
        response: .object(["version","epoch","until","freshUntil","recovery","prepared"], ["version": .integer(1), "epoch": .integer(1), "until": .integer(1), "freshUntil": .integer(1), "recovery": .boolean, "prepared": .boolean]))
    case .security:
      return WireContract(path: "/v1/security", method: "GET", headers: ["route": "X-Phooey-Route", "session": "X-Phooey-Session"], kind: "", authenticated: true,
        request: .object([], [:]),
        response: .object(["version","epoch","until","freshUntil","recovery","prepared"], ["version": .integer(1), "epoch": .integer(1), "until": .integer(1), "freshUntil": .integer(1), "recovery": .boolean, "prepared": .boolean]))
    case .sessions:
      return WireContract(path: "/v1/sessions", method: "GET", headers: ["route": "X-Phooey-Route", "session": "X-Phooey-Session"], kind: "", authenticated: true,
        request: .object([], [:]),
        response: .object(["sessions"], ["sessions": .list(10, .device)]))
    case .startReauthentication:
      return WireContract(path: "/v1/session/reauth/start", method: "POST", headers: ["route": "X-Phooey-Route", "session": "X-Phooey-Session"], kind: "", authenticated: true,
        request: .object([], [:]),
        response: .object(["owner","kdf","salt","B","handle"], ["owner": .text(36, 36, "^[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$"), "kdf": .text(24, 24, nil), "salt": .text(1, 512, "^[a-f0-9]+$"), "B": .text(1, 512, "^[a-f0-9]+$"), "handle": .text(64, 64, "^[a-f0-9]{64}$")]))
    case .reauthenticate:
      return WireContract(path: "/v1/session/reauth", method: "POST", headers: ["route": "X-Phooey-Route", "session": "X-Phooey-Session"], kind: "", authenticated: true,
        request: .object(["handle","A","M1"], ["handle": .text(64, 64, "^[a-f0-9]{64}$"), "A": .text(1, 512, "^[a-f0-9]+$"), "M1": .text(1, 512, "^[a-f0-9]+$")]),
        response: .object(["M2","revision","version","epoch","until"], ["M2": .text(1, 512, "^[a-f0-9]+$"), "revision": .integer(0), "version": .integer(1), "epoch": .integer(1), "until": .integer(1)]))
    case .sealTab:
      return WireContract(path: "/v1/session/seal", method: "POST", headers: ["route": "X-Phooey-Route", "session": "X-Phooey-Session"], kind: "", authenticated: true,
        request: .object(["next"], ["next": .text(64, 64, "^[a-f0-9]{64}$")]),
        response: .object(["share","until","epoch"], ["share": .text(64, 64, "^[a-f0-9]{64}$"), "until": .integer(1), "epoch": .integer(1)]))
    case .resumeTab:
      return WireContract(path: "/v1/session/resume", method: "POST", headers: ["route": "X-Phooey-Route", "session": "X-Phooey-Session"], kind: "", authenticated: true,
        request: .object(["handle","next"], ["handle": .text(64, 64, "^[a-f0-9]{64}$"), "next": .text(64, 64, "^[a-f0-9]{64}$")]),
        response: .object(["share","until","epoch","previous"], ["share": .text(64, 64, "^[a-f0-9]{64}$"), "until": .integer(1), "epoch": .integer(1), "previous": .text(64, 64, "^[a-f0-9]{64}$")]))
    case .forgetTab:
      return WireContract(path: "/v1/session/forget", method: "POST", headers: ["route": "X-Phooey-Route", "session": "X-Phooey-Session"], kind: "", authenticated: true,
        request: .object([], [:]),
        response: .object([], [:]))
    case .revokeSession:
      return WireContract(path: "/v1/sessions/revoke", method: "POST", headers: ["route": "X-Phooey-Route", "session": "X-Phooey-Session"], kind: "", authenticated: true,
        request: .object(["id"], ["id": .text(64, 64, "^[a-f0-9]{64}$")]),
        response: .object([], [:]))
    case .signOut:
      return WireContract(path: "/v1/logout", method: "POST", headers: ["route": "X-Phooey-Route", "session": "X-Phooey-Session"], kind: "", authenticated: true,
        request: .object([], [:]),
        response: .object([], [:]))
    case .finishSignOut:
      return WireContract(path: "/v1/logout/pending", method: "POST", headers: ["route": "X-Phooey-Route", "session": "X-Phooey-Session", "revoke": "X-Phooey-Revoke"], kind: "", authenticated: false,
        request: .object([], [:]),
        response: .object([], [:]))
    case .readVault:
      return WireContract(path: "/v1/vault", method: "GET", headers: ["route": "X-Phooey-Route", "session": "X-Phooey-Session"], kind: "", authenticated: true,
        request: .object([], [:]),
        response: .object(["snapshot","email","epoch","version","digest"], ["snapshot": .snapshot, "email": .text(1, 320, nil), "epoch": .integer(1), "version": .integer(1), "digest": .text(64, 64, "^[a-f0-9]{64}$")]))
    case .writeVault:
      return WireContract(path: "/v1/vault", method: "PUT", headers: ["route": "X-Phooey-Route", "session": "X-Phooey-Session"], kind: "", authenticated: true,
        request: .object(["operation","signature","snapshot"], ["operation": .text(36, 36, "^[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$"), "signature": .text(88, 88, nil), "snapshot": .text(1, 2004000, nil)]),
        response: .object(["epoch","version","digest"], ["epoch": .integer(1), "version": .integer(1), "digest": .text(64, 64, "^[a-f0-9]{64}$")]))
    case .readAccess:
      return WireContract(path: "/v1/vault/access", method: "GET", headers: ["route": "X-Phooey-Route", "session": "X-Phooey-Session"], kind: "", authenticated: true,
        request: .object([], [:]),
        response: .object(["access","epoch","version","digest"], ["access": .access, "epoch": .integer(1), "version": .integer(1), "digest": .text(64, 64, "^[a-f0-9]{64}$")]))
    case .reservePassword:
      return WireContract(path: "/v1/security/password/reserve", method: "POST", headers: ["route": "X-Phooey-Route", "session": "X-Phooey-Session"], kind: "", authenticated: true,
        request: .object(["operation","cap","responseKey","epoch","revision","version"], ["operation": .text(36, 36, "^[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$"), "cap": .text(64, 64, "^[a-f0-9]{64}$"), "responseKey": .text(88, 88, nil), "epoch": .text(1, 16, "^[0-9]+$"), "revision": .text(1, 16, "^[0-9]+$"), "version": .text(1, 16, "^[0-9]+$")]),
        response: .object(["nonce"], ["nonce": .text(64, 64, "^[a-f0-9]{64}$")]))
    case .changePassword:
      return WireContract(path: "/v1/security/password", method: "POST", headers: ["route": "X-Phooey-Route", "session": "X-Phooey-Session", "capability": "X-Phooey-Capability"], kind: "", authenticated: true,
        request: .object(["snapshot","salt","verifier","signature","operation","nonce","revision","replacement","responseKey"], ["snapshot": .text(1, 2004000, nil), "salt": .text(1, 512, "^[a-f0-9]+$"), "verifier": .text(1, 512, "^[a-f0-9]+$"), "signature": .text(88, 88, nil), "operation": .text(36, 36, "^[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$"), "nonce": .text(64, 64, "^[a-f0-9]{64}$"), "revision": .text(1, 16, "^[0-9]+$"), "replacement": .text(88, 88, nil), "responseKey": .text(88, 88, nil)]),
        response: .object(["sealed"], ["sealed": .sealed]))
    case .authorizeRecovery:
      return WireContract(path: "/v1/security/recovery-challenge", method: "POST", headers: ["route": "X-Phooey-Route", "session": "X-Phooey-Session"], kind: "", authenticated: true,
        request: .object(["intent","version"], ["intent": .choice(["prepare","activate"]), "version": .text(1, 16, "^[0-9]+$")]),
        response: .object(["nonce","revision"], ["nonce": .text(64, 64, "^[a-f0-9]{64}$"), "revision": .integer(0)]))
    case .prepareRecovery:
      return WireContract(path: "/v1/recovery/prepare", method: "POST", headers: ["route": "X-Phooey-Route", "session": "X-Phooey-Session"], kind: "", authenticated: true,
        request: .object(["version","revision","slot","nonce","signature"], ["version": .text(1, 16, "^[0-9]+$"), "revision": .text(1, 16, "^[0-9]+$"), "slot": .text(1, 4096, nil), "nonce": .text(64, 64, "^[a-f0-9]{64}$"), "signature": .text(88, 88, nil)]),
        response: .object([], [:]))
    case .activateRecovery:
      return WireContract(path: "/v1/recovery/activate", method: "POST", headers: ["route": "X-Phooey-Route", "session": "X-Phooey-Session"], kind: "", authenticated: true,
        request: .object(["version","revision","slot","nonce","signature","proof"], ["version": .text(1, 16, "^[0-9]+$"), "revision": .text(1, 16, "^[0-9]+$"), "slot": .text(1, 4096, nil), "nonce": .text(64, 64, "^[a-f0-9]{64}$"), "signature": .text(88, 88, nil), "proof": .text(88, 88, nil)]),
        response: .object([], [:]))
    case .startRecovery:
      return WireContract(path: "/v1/recovery/start", method: "POST", headers: ["route": "X-Phooey-Route"], kind: "", authenticated: false,
        request: .object(["slot"], ["slot": .text(36, 36, "^[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$")]),
        response: .object(["nonce"], ["nonce": .text(64, 64, "^[a-f0-9]{64}$")]))
    case .proveRecovery:
      return WireContract(path: "/v1/recovery/prove", method: "POST", headers: ["route": "X-Phooey-Route"], kind: "", authenticated: false,
        request: .object(["slot","generation","nonce","operation","cap","responseKey","proof"], ["slot": .text(36, 36, "^[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$"), "generation": .text(1, 16, "^[0-9]+$"), "nonce": .text(64, 64, "^[a-f0-9]{64}$"), "operation": .text(36, 36, "^[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$"), "cap": .text(64, 64, "^[a-f0-9]{64}$"), "responseKey": .text(88, 88, nil), "proof": .text(88, 88, nil)]),
        response: .object(["revision","snapshot","wrapped","email"], ["revision": .integer(0), "snapshot": .snapshot, "wrapped": .text(96, 202, "^(?:[A-Za-z0-9+/]{96}|k1[.][A-Za-z0-9_-]{198}[AEIMQUYcgkosw048])$"), "email": .text(1, 320, nil)]))
    case .commitRecovery:
      return WireContract(path: "/v1/recovery/commit", method: "POST", headers: ["route": "X-Phooey-Route", "capability": "X-Phooey-Capability"], kind: "", authenticated: false,
        request: .object(["snapshot","salt","verifier","signature","operation","nonce","revision","replacement","responseKey","proof","slot"], ["snapshot": .text(1, 2004000, nil), "salt": .text(1, 512, "^[a-f0-9]+$"), "verifier": .text(1, 512, "^[a-f0-9]+$"), "signature": .text(88, 88, nil), "operation": .text(36, 36, "^[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$"), "nonce": .text(64, 64, "^[a-f0-9]{64}$"), "revision": .text(1, 16, "^[0-9]+$"), "replacement": .text(88, 88, nil), "responseKey": .text(88, 88, nil), "proof": .text(88, 88, nil), "slot": .text(36, 36, "^[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$")]),
        response: .object(["sealed"], ["sealed": .sealed]))
    case .passwordStatusOperation:
      return WireContract(path: "/v1/operations/status", method: "POST", headers: ["route": "X-Phooey-Route", "capability": "X-Phooey-Capability"], kind: "password", authenticated: false,
        request: .object(["operation"], ["operation": .text(36, 36, "^[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$")]),
        response: .object(["status"], ["status": .choice(["committed","pending","canceled","expired"])]))
    case .recoveryStatusOperation:
      return WireContract(path: "/v1/operations/status", method: "POST", headers: ["route": "X-Phooey-Route", "capability": "X-Phooey-Capability"], kind: "recovery", authenticated: false,
        request: .object(["operation"], ["operation": .text(36, 36, "^[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$")]),
        response: .object(["status"], ["status": .choice(["committed","pending","canceled","expired"])]))
    case .passwordCancelOperation:
      return WireContract(path: "/v1/operations/cancel", method: "POST", headers: ["route": "X-Phooey-Route", "capability": "X-Phooey-Capability"], kind: "password", authenticated: false,
        request: .object(["operation"], ["operation": .text(36, 36, "^[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$")]),
        response: .object(["status"], ["status": .choice(["committed","pending","canceled","expired"])]))
    case .recoveryCancelOperation:
      return WireContract(path: "/v1/operations/cancel", method: "POST", headers: ["route": "X-Phooey-Route", "capability": "X-Phooey-Capability"], kind: "recovery", authenticated: false,
        request: .object(["operation"], ["operation": .text(36, 36, "^[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$")]),
        response: .object(["status"], ["status": .choice(["committed","pending","canceled","expired"])]))
    }
  }
}
