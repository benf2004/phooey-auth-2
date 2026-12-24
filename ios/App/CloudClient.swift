import CryptoKit
import Foundation
import JavaScriptCore
import Security

enum SRP {
  static func run(_ args: [String]) throws -> Fields {
    #if os(macOS)
      let bundle = URL(fileURLWithPath: "ios/App/srp-bundle.js")
    #else
      guard let bundle = Bundle.main.url(forResource: "srp-bundle", withExtension: "js") else {
        throw cloudError
      }
    #endif
    guard let ctx = JSContext() else { throw cloudError }
    let random: @convention(block) (Int) -> [UInt8] = { n in
      (0..<n).map { _ in UInt8.random(in: 0...255) }
    }
    ctx.setObject(random, forKeyedSubscript: "randomBytes" as NSString)
    ctx.evaluateScript(try String(contentsOf: bundle, encoding: .utf8))
    guard ctx.exception == nil else { throw cloudError }
    ctx.objectForKeyedSubscript("run")?.call(withArguments: args)
    guard let output = ctx.objectForKeyedSubscript("output")?.toDictionary() as? Fields else {
      throw cloudError
    }
    return output
  }
}
struct CloudAccess: Codable {
  var route, session, token, csrf, email: String
  var until: Double
  var revoke: String?
  var owner: String?
  var valid: Bool { !session.isEmpty && until > Date.now.timeIntervalSince1970 * 1000 }
  func matches(_ profile: Profile) -> Bool {
    profile.cloudOwner != nil && owner == profile.cloudOwner && email == profile.name
  }
}
struct CloudResponse: Decodable {
  var status, handle, testCode, route, grant, owner, B, salt, kdf, M2, session, csrf, token, email,
    nonce, wrapped, revoke: String?
  var until, freshUntil: Double?
  var version, epoch, revision: Int?
  var digest: String?
  var unchanged: Bool?
  struct AccessMetadata: Decodable {
    let owner, vault, salt, master, auth, publicKey: String
    let version, epoch: Int
  }
  var access: AccessMetadata?
  var existing, recovery, prepared: Bool?
  struct Sealed: Decodable { let enc, ct: String }
  var sealed: Sealed?
  var snapshot: CloudSnapshot?
  var sessions: [Device]?
  struct Device: Decodable, Identifiable {
    let id, kind: String
    let created: Double
  }
}
// Stored only in the device-protected operation journal. Swift and the Worker
// use one-shot RFC 9180 base mode, P-256, HKDF-SHA256 and AES-256-GCM.
struct ResponseReceiver: Codable {
  let secret: Data
  let digest: String
  static func key() -> P256.KeyAgreement.PrivateKey { P256.KeyAgreement.PrivateKey() }
  init(_ privateKey: P256.KeyAgreement.PrivateKey, message: [String], request: Fields) throws {
    guard let signature = request["signature"], let replacement = request["replacement"] else {
      throw cloudError
    }
    secret = privateKey.rawRepresentation
    let transcript = try json([json(message), signature, request["proof"] ?? "", replacement])
    digest = SHA256.hash(data: Data(transcript.utf8)).map { String(format: "%02x", $0) }.joined()
  }
  func open(_ response: CloudResponse) throws -> CloudResponse {
    guard let sealed = response.sealed, response.token == nil, response.session == nil,
      response.csrf == nil, sealed.ct.count <= 4096
    else { throw cloudError }
    let key = try P256.KeyAgreement.PrivateKey(rawRepresentation: secret)
    var recipient = try HPKE.Recipient(
      privateKey: key, ciphersuite: .P256_SHA256_AES_GCM_256,
      info: Data(("phooey.auth/receipt/hpke-v1/" + digest).utf8),
      encapsulatedKey: Data(data64(sealed.enc, 65)))
    let reply = try recipient.open(Data(data64(sealed.ct)))
    return try JSONDecoder().decode(CloudResponse.self, from: reply)
  }
}
struct ServerError: LocalizedError {
  let status: Int
  var retryAfter: Double = 0
  var errorDescription: String? {
    switch status {
    case 401: return "Check your verification details or sign in again."
    case 403: return "Sign in again before continuing."
    case 409, 412: return "Cloud changes need review. Your device copy is still available."
    case 410: return "This message can’t be used. Check your address and request a new one."
    case 413: return "This vault exceeds the encrypted size limit. Your saved copy is unchanged."
    case 425: return "Waiting for email delivery confirmation. Try again in a few seconds."
    case 429:
      guard retryAfter > 0 else { return "Too many attempts. Try again later." }
      let time = Date.now.addingTimeInterval(retryAfter).formatted(date: .omitted, time: .standard)
      return "Too many attempts. Try again at " + time + "."
    default: return "Cloud request failed. Try again."
    }
  }
}
// Only new cloud passwords are checked. Existing credentials and exports
// keep their exact bytes and the rules that applied when they were created.
struct NewPasswordPolicy: Decodable {
  let exact, sequences: [String]
  private static let shared: Self? = {
    #if os(macOS)
      let resource = URL(fileURLWithPath: "src/password-policy.json")
    #else
      guard let resource = Bundle.main.url(forResource: "password-policy", withExtension: "json")
      else { return nil }
    #endif
    return try? JSONDecoder().decode(Self.self, from: Data(contentsOf: resource))
  }()
  static func check(_ password: String, confirmation: String? = nil) throws {
    if let confirmation, !password.utf8.elementsEqual(confirmation.utf8) {
      throw VaultFailure("Enter the same password twice.")
    }
    let points = password.unicodeScalars
    guard points.count >= 15 else { throw VaultFailure("Use at least 15 characters.") }
    guard let policy = shared else {
      throw VaultFailure("Can’t load password requirements. Reopen the app.")
    }
    let comparison = password.lowercased()
    let repeated = points.allSatisfy { $0 == points.first }
    if repeated || policy.exact.contains(comparison)
      || policy.sequences.contains(where: { unit in
        let length = unit.utf8.count
        guard length > 0 else { return false }
        let count = (comparison.utf8.count + length - 1) / length
        return String(repeating: unit, count: count).utf8.starts(with: comparison.utf8)
      })
    {
      throw VaultFailure(
        "This password is too common. Choose a different passphrase or use a password manager.")
    }
  }
}

struct CloudClient {
  #if DEBUG && os(macOS)
    static let origin =
      ProcessInfo.processInfo.environment["PA_INTEGRATION"] == "1"
      ? "http://127.0.0.1:8796" : "http://127.0.0.1:8794"
  #elseif DEBUG && targetEnvironment(simulator)
    static let origin =
      CommandLine.arguments.contains("-test-worker")
      ? "http://127.0.0.1:8796" : "http://127.0.0.1:8794"
  #else
    static let origin = "https://auth2.phooey.foo"
  #endif
  final class NoRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(
      _ session: URLSession, task: URLSessionTask,
      willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
      completionHandler: @escaping @Sendable (URLRequest?) -> Void
    ) { completionHandler(nil) }
  }
  let access: CloudAccess
  var snapshot: CloudSnapshot
  let mainKey: [UInt8]
  var signing: [UInt8] { get throws { try snapshot.signingSeed(mainKey) } }
  var entries: [Entry]
  init(email: String, route: String, response: CloudResponse, mainKey: [UInt8]) throws {
    guard let session = response.session, let token = response.token, let csrf = response.csrf,
      let until = response.until, let p = response.snapshot
    else { throw cloudError }
    access = CloudAccess(
      route: route, session: session, token: token, csrf: csrf, email: email, until: until,
      revoke: response.revoke, owner: p.owner)
    snapshot = p
    self.mainKey = mainKey
    entries = try p.decrypt(mainKey)
  }
  init(access: CloudAccess, snapshot: CloudSnapshot, mainKey: [UInt8], entries: [Entry]) {
    self.access = access
    self.snapshot = snapshot
    self.mainKey = mainKey
    self.entries = entries
  }
  static func login(email: String, password: String) async throws -> Self {
    let start = try await call(.startLogin, ["email": email])
    guard let route = start.route, let handle = start.handle, let owner = start.owner,
      let salt = start.salt, let B = start.B, let kdf = start.kdf,
      UUID(uuidString: owner) != nil, B.count <= 512, salt.count <= 128
    else { throw cloudError }
    let pass = try deriveKey(password, kdf)
    let msg = try SRP.run(["login", owner, b64(expand(pass, "srp-login")), salt, B])
    guard let a = msg["A"], let proof = msg["M1"] else { throw cloudError }
    let finish = try await call(
      .finishLogin, ["route": route, "handle": handle, "A": a, "M1": proof])
    guard let m2 = finish.M2, let p = finish.snapshot, p.owner == owner, p.salt == kdf else {
      throw cloudError
    }
    _ = try SRP.run(["verify", json(msg), m2])
    return try Self(email: email, route: route, response: finish, mainKey: p.passwordMaster(pass))
  }
  static func credentials(
    owner: String, password: String, entries: [Entry], prior: CloudSnapshot? = nil,
    operation: String = UUID().uuidString
  ) throws -> (Fields, [UInt8]) {
    try NewPasswordPolicy.check(password)
    let salt = b64(try fresh(16))
    let pass = try deriveKey(password, salt)
    let master = try fresh(32)
    var signing = try fresh(32)
    defer { KeyEnvelope.wipe(&signing) }
    var fields = try SRP.run(["signup", owner, b64(expand(pass, "srp-login"))])
    var p = try CloudSnapshot(
      owner: owner, vault: prior?.vault ?? UUID().uuidString.lowercased(),
      version: (prior?.version ?? 0) + 1, epoch: (prior?.epoch ?? 0) + 1, salt: salt,
      master: "", auth: "",
      publicKey: signer(signing).publicKey.rawRepresentation.base64EncodedString(), box: "")
    p.master = try p.protect("password", master, under: pass)
    p.auth =
      try p.protect("auth", fresh(32), under: master) + "."
      + p.protect("signing", signing, under: master)
    guard try p.passwordMaster(pass) == master else { throw cloudError }
    try p.encrypt(entries, master, operation: operation)
    fields["snapshot"] = try json(p)
    return (fields, master)
  }
  static func signup(email: String, password: String, verified: CloudResponse) async throws -> Self
  {
    guard let grant = verified.grant, let route = verified.route, let owner = verified.owner else {
      throw cloudError
    }
    var (d, key) = try credentials(owner: owner, password: password, entries: [])
    d["signature"] = try sign(
      CloudCache.snapshot(d).signingSeed(key),
      ["signup/complete", grant, d["salt"]!, d["verifier"]!, d["snapshot"]!])
    d["email"] = email
    d["grant"] = grant
    let response = try await call(.createAccount, d)
    return try Self(email: email, route: route, response: response, mainKey: key)
  }
  func write(_ rows: [Entry]) throws -> Fields {
    var p = snapshot
    p.version += 1
    let operation = UUID().uuidString
    try p.encrypt(rows, mainKey, operation: operation)
    let value = try json(p)
    return try [
      "snapshot": value, "operation": operation,
      "signature": sign(signing, ["vault/write", operation, value]),
    ]
  }
  func submit(_ fields: Fields) async throws -> CloudSnapshot {
    let next = try CloudCache.snapshot(fields)
    guard next.owner == snapshot.owner, next.vault == snapshot.vault, next.epoch == snapshot.epoch,
      next.version == snapshot.version + 1, next.publicKey == snapshot.publicKey
    else { throw cloudError }
    do {
      let result = try await Self.call(.writeVault, fields, access: access)
      guard result.version == next.version else { throw cloudError }
    } catch let e as ServerError where e.status == 409 || e.status == 412 {
      // An expired receipt is still a success if exactly these bytes are current.
      guard try await Self.call(.readVault, access: access).snapshot == next else { throw e }
    }
    return next
  }
}

extension CloudClient {
  private static func sessionQuery(_ p: Profile) -> [String: Any] {
    var q = Store.query(p)
    q.removeValue(forKey: kSecAttrAccessGroup as String)
    q[kSecAttrService as String] = "foo.phooey.auth.session"
    return q
  }
  static func store(_ access: CloudAccess, for p: Profile) throws {
    guard access.matches(p) else { throw cloudError }
    var q = sessionQuery(p)
    let data = try JSONEncoder().encode(access)
    let result = SecItemUpdate(q as CFDictionary, [kSecValueData as String: data] as CFDictionary)
    if result == errSecSuccess { return }
    guard result == errSecItemNotFound else { throw Store.failure }
    q[kSecValueData as String] = data
    q[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
    guard SecItemAdd(q as CFDictionary, nil) == errSecSuccess else { throw Store.failure }
  }
  static func stored(_ p: Profile) throws -> CloudAccess {
    var q = sessionQuery(p)
    q[kSecReturnData as String] = true
    var result: CFTypeRef?
    guard SecItemCopyMatching(q as CFDictionary, &result) == errSecSuccess,
      let bytes = result as? Data
    else { throw cloudError }
    let access = try JSONDecoder().decode(CloudAccess.self, from: bytes)
    guard access.matches(p) else { throw cloudError }
    return access
  }
  @discardableResult static func clear(_ p: Profile) -> Bool {
    let status = SecItemDelete(sessionQuery(p) as CFDictionary)
    return status == errSecSuccess || status == errSecItemNotFound
  }
  static var wrongProfile: VaultFailure {
    VaultFailure("This belongs to a different profile. Switch profiles and try again.")
  }
  struct RecoverySlot: Codable {
    var id, publicKey: String
    var generation: Int
    var wrapped: String?
  }
  struct RecoveryCode {
    let route, id: String
    let owner: String?
    let generation: Int
    let secret: [UInt8]
    private static func checksum(_ payload: String) -> String {
      SHA256.hash(data: Data(("PHOOEY2-" + payload).utf8)).prefix(4).map {
        String(format: "%02x", $0)
      }.joined()
    }
    func render() throws -> String {
      guard let owner else { throw cloudError }
      let prefix =
        route + owner.replacingOccurrences(of: "-", with: "")
        + id.replacingOccurrences(of: "-", with: "")
      let body =
        prefix.lowercased() + String(format: "%08x", generation)
        + secret.map { String(format: "%02x", $0) }.joined()
      guard body.utf8.count == 200, body.allSatisfy({ $0.isHexDigit }) else { throw cloudError }
      let chars = Array((body + Self.checksum(body)).uppercased())
      return "PHOOEY2-"
        + stride(from: 0, to: chars.count, by: 8).map { String(chars[$0..<($0 + 8)]) }.joined(
          separator: "-")
    }
    static func document(_ code: String) -> Data {
      Data("""
        phooey! auth recovery code

        \(code)

        Keep this file private and separate from your email. Anyone with an active code can open your vault.
        To activate it, open Account security and choose Activate a saved code.
        At sign-in, choose Use recovery code. Open this file or paste only the line starting with PHOOEY2.
        Set a new password. This uses the code once and signs out your other devices.
        """.utf8)
    }
    static func fromFile(_ data: Data) throws -> String {
      let invalid = VaultFailure("Choose a Phooey recovery text file with one valid code.")
      guard data.count <= 8192, var text = String(data: data, encoding: .utf8),
        !text.utf8.contains(0) else { throw invalid }
      if text.first == "\u{feff}" { text.removeFirst() }
      let lines = text.split(whereSeparator: \.isNewline)
        .map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
      let candidates = lines.filter {
        $0.uppercased().hasPrefix("PHOOEY2") || $0.hasPrefix("PA1.")
      }
      guard candidates.count == 1, let code = candidates.first,
        lines == [code] || (lines.first == "phooey! auth recovery code" && lines.dropFirst().first == code),
        (try? parse(code)) != nil
      else { throw invalid }
      return code
    }
    static func parse(_ raw: String) throws -> Self {
      let bad = VaultFailure("Check your recovery code.")
      guard raw.utf8.count <= 512 else { throw bad }
      let code = raw.trimmingCharacters(in: .whitespacesAndNewlines)
      if code.hasPrefix("PA1.") {
        let pieces = code.components(separatedBy: ".")
        guard pieces.count == 4, pieces[1].utf8.count == 64,
          pieces[1].allSatisfy({ $0.isHexDigit }),
          UUID(uuidString: pieces[2]) != nil, pieces[3].count == 43
        else { throw bad }
        let secret = try data64(
          pieces[3].replacingOccurrences(of: "-", with: "+").replacingOccurrences(
            of: "_", with: "/") + "=", 32)
        return Self(route: pieces[1], id: pieces[2], owner: nil, generation: 1, secret: secret)
      }
      let clean = code.lowercased().filter { !$0.isWhitespace && $0 != "-" }
      guard clean.hasPrefix("phooey2"), clean.count == 215,
        clean.dropFirst(7).allSatisfy({ $0.isASCII && $0.isHexDigit })
      else { throw bad }
      let payload = String(clean.dropFirst(7).prefix(200))
      guard checksum(payload) == String(clean.suffix(8)) else { throw bad }
      let chars = Array(payload)
      func uuid(_ start: Int) -> String {
        let u = Array(chars[start..<(start + 32)])
        return [
          String(u[0..<8]), String(u[8..<12]), String(u[12..<16]), String(u[16..<20]),
          String(u[20..<32]),
        ].joined(separator: "-")
      }
      guard let generation = Int(String(chars[128..<136]), radix: 16), generation > 0 else {
        throw bad
      }
      var secret = [UInt8]()
      for index in stride(from: 136, to: 200, by: 2) {
        guard let byte = UInt8(String(chars[index..<(index + 2)]), radix: 16) else { throw bad }
        secret.append(byte)
      }
      return Self(
        route: String(chars.prefix(64)), id: uuid(96), owner: uuid(64), generation: generation,
        secret: secret)
    }
  }
  func challenge(_ intent: String) async throws -> (String, Int) {
    let r = try await Self.call(
      .authorizeRecovery, ["intent": intent, "version": String(snapshot.version)],
      access: access)
    guard let nonce = r.nonce, nonce.count == 64, let revision = r.revision, revision >= 0,
      revision < 0xffff_ffff
    else { throw cloudError }
    return (nonce, revision)
  }
  func recovery(
    _ operation: String, slot: String, challenge: (String, Int), proofKey: [UInt8]? = nil
  ) async throws {
    let path = "recovery/" + operation
    let version = String(snapshot.version)
    let revision = String(challenge.1)
    let fields = [path, access.session, version, revision, challenge.0, slot]
    var d = [
      "slot": slot, "version": version, "revision": revision, "nonce": challenge.0,
      "signature": try sign(signing, fields),
    ]
    if let proofKey { d["proof"] = try sign(proofKey, fields) }
    guard let endpoint = V1Endpoint(rawValue: path) else { throw cloudError }
    _ = try await Self.call(endpoint, d, access: access)
  }
  func prepare() async throws -> (String, String) {
    let authz = try await challenge("prepare")
    try Task.checkCancellation()
    var secret = try fresh(32)
    defer { KeyEnvelope.wipe(&secret) }
    let id = UUID().uuidString.lowercased()
    var proof = expand(secret, "recover-proof")
    defer { KeyEnvelope.wipe(&proof) }
    let generation = authz.1 + 1
    let slot = try json(
      RecoverySlot(
        id: id, publicKey: signer(proof).publicKey.rawRepresentation.base64EncodedString(),
        generation: generation))
    let code = try RecoveryCode(
      route: access.route, id: id, owner: snapshot.owner, generation: generation, secret: secret
    ).render()
    try await recovery("prepare", slot: slot, challenge: authz)
    return (code, slot)
  }
  func activate(_ code: String) async throws {
    let parsed = try RecoveryCode.parse(code)
    guard parsed.route == access.route,
      parsed.owner == nil || parsed.owner == snapshot.owner.lowercased()
    else { throw Self.wrongProfile }
    let authz = try await challenge("activate")
    try Task.checkCancellation()
    var proof = expand(parsed.secret, "recover-proof")
    var wrapping = expand(parsed.secret, "recover-wrap")
    defer {
      KeyEnvelope.wipe(&proof)
      KeyEnvelope.wipe(&wrapping)
    }
    let slot = try json(
      RecoverySlot(
        id: parsed.id, publicKey: signer(proof).publicKey.rawRepresentation.base64EncodedString(),
        generation: parsed.generation,
        wrapped: snapshot.protect(
          "recovery", mainKey, under: wrapping,
          slot: [parsed.id, String(parsed.generation)])))
    try await recovery("activate", slot: slot, challenge: authz, proofKey: proof)
  }
  static func reserve(_ code: String, password: String, profile: Profile? = nil) async throws
    -> ResetJournal
  {
    try NewPasswordPolicy.check(password)
    let parsed = try RecoveryCode.parse(code)
    if let profile, let owner = parsed.owner, profile.cloudOwner?.lowercased() != owner {
      throw wrongProfile
    }
    let (route, slot, secret) = (parsed.route, parsed.id, parsed.secret)
    let generation = String(parsed.generation)
    let proof = expand(secret, "recover-proof")
    let wrap = expand(secret, "recover-wrap")
    let operation = UUID().uuidString
    let capability = try fresh(32).map { String(format: "%02x", $0) }.joined()
    let cap = SHA256.hash(data: Data(capability.utf8)).map { String(format: "%02x", $0) }.joined()
    let privateKey = ResponseReceiver.key()
    let responseKey = privateKey.publicKey.x963Representation.base64EncodedString()
    let start = try await call(.startRecovery, ["route": route, "slot": slot])
    guard let nonce = start.nonce else { throw cloudError }
    let result = try await call(
      .proveRecovery,
      [
        "route": route, "slot": slot, "nonce": nonce, "operation": operation, "cap": cap,
        "generation": generation, "responseKey": responseKey,
        "proof": sign(
          proof, ["recovery/prove", route, slot, generation, nonce, operation, cap, responseKey]),
      ])
    guard let p = result.snapshot, let wrapped = result.wrapped, let email = result.email else {
      throw cloudError
    }
    guard parsed.owner == nil || parsed.owner == p.owner.lowercased() else { throw cloudError }
    if let profile, profile.cloudOwner != p.owner || profile.name != email { throw wrongProfile }
    try ResetJournal.check(p)
    let prior = try p.reveal("recovery", wrapped, under: wrap, slot: [slot, generation])
    let rows = try p.decrypt(prior)
    var (d, key) = try credentials(
      owner: p.owner, password: password, entries: rows, prior: p, operation: operation)
    let fields = [d["salt"]!, d["verifier"]!, d["snapshot"]!]
    guard let revision = result.revision else { throw cloudError }
    let message =
      ["recovery/commit", route, slot, operation, cap, responseKey, nonce, String(revision)]
      + fields
    d["responseKey"] = responseKey
    d["nonce"] = nonce
    d["revision"] = String(revision)
    d["route"] = route
    d["slot"] = slot
    d["operation"] = operation
    d["capability"] = capability
    d["proof"] = try sign(proof, message)
    d["signature"] = try sign(p.signingSeed(prior), message)
    d["replacement"] = try sign(CloudCache.snapshot(d).signingSeed(key), ["replacement"] + fields)
    return try ResetJournal(
      email: email, request: d, receiver: ResponseReceiver(privateKey, message: message, request: d)
    )
  }
  static func recover(_ code: String, password: String, profile: Profile? = nil) async throws
    -> Self
  {
    let record: ResetJournal
    if let pending = try ResetJournal.read() {
      try pending.checkProfile(profile)
      record = pending
    } else {
      record = try await reserve(code, password: password, profile: profile)
      try record.save()
    }
    let client = try await record.finish(password)
    try record.clear()
    return client
  }
  func reauthenticate(_ password: String) async throws -> Int {
    let start = try await Self.call(.startReauthentication, access: access)
    guard start.owner == snapshot.owner, start.kdf == snapshot.salt, let handle = start.handle,
      let salt = start.salt, let B = start.B, B.count <= 512, salt.count <= 128
    else { throw cloudError }
    let pass = try deriveKey(password, snapshot.salt)
    let msg = try SRP.run(["login", snapshot.owner, b64(expand(pass, "srp-login")), salt, B])
    guard let a = msg["A"], let proof = msg["M1"] else { throw cloudError }
    let reply: CloudResponse
    do {
      reply = try await Self.call(
        .reauthenticate, ["handle": handle, "A": a, "M1": proof], access: access)
    } catch let error as ServerError where error.status == 403 {
      throw VaultFailure("Check your current password.")
    }
    guard let m2 = reply.M2, let revision = reply.revision, reply.until == access.until,
      reply.version == snapshot.version, reply.epoch == snapshot.epoch
    else { throw VaultFailure("Sync this profile first.") }
    _ = try SRP.run(["verify", json(msg), m2])
    return revision
  }
  func stagePassword(password: String, revision: Int) async throws -> ResetJournal {
    try NewPasswordPolicy.check(password)
    let id = UUID().uuidString
    let capability = try fresh(32).map { String(format: "%02x", $0) }.joined()
    let cap = SHA256.hash(data: Data(capability.utf8)).map { String(format: "%02x", $0) }.joined()
    let privateKey = ResponseReceiver.key()
    let responseKey = privateKey.publicKey.x963Representation.base64EncodedString()
    let reservation = try await Self.call(
      .reservePassword,
      [
        "operation": id, "revision": String(revision), "cap": cap, "responseKey": responseKey,
        "version": String(snapshot.version), "epoch": String(snapshot.epoch),
      ], access: access)
    guard let nonce = reservation.nonce else { throw cloudError }
    var (d, key) = try Self.credentials(
      owner: snapshot.owner, password: password, entries: entries, prior: snapshot, operation: id)
    let fields = [d["salt"]!, d["verifier"]!, d["snapshot"]!]
    let message =
      ["security/password", access.session, id, String(revision), cap, responseKey, nonce] + fields
    d["operation"] = id
    d["revision"] = String(revision)
    d["responseKey"] = responseKey
    d["nonce"] = nonce
    d["capability"] = capability
    d["route"] = access.route
    d["signature"] = try sign(signing, message)
    d["replacement"] = try sign(CloudCache.snapshot(d).signingSeed(key), ["replacement"] + fields)
    return try ResetJournal(
      email: access.email, request: d,
      receiver: ResponseReceiver(privateKey, message: message, request: d),
      boundSession: access.session)
  }
}
struct ResetJournal: Codable {
  let email: String
  let request: Fields
  let receiver: ResponseReceiver?
  var boundSession: String? = nil
  func checkProfile(_ profile: Profile?) throws {
    guard let profile else { return }
    guard email == profile.name, let raw = request["snapshot"],
      try JSONDecoder().decode(CloudSnapshot.self, from: Data(raw.utf8)).owner == profile.cloudOwner
    else { throw CloudClient.wrongProfile }
  }
  static func check(_ p: CloudSnapshot) throws {
    #if os(iOS)
      if let local = try Store.profiles().first(where: { $0.cloudOwner == p.owner }),
        try CloudCache.load(local).pending != nil
      {
        throw VaultFailure("Sync or export your pending changes before recovery.")
      }
    #endif
  }
  private static func scope(_ email: String?) -> String {
    guard let email else { return "operation" }
    return "password-"
      + SHA256.hash(data: Data(email.lowercased().utf8)).map { String(format: "%02x", $0) }.joined()
  }
  private var scope: String { Self.scope(boundSession == nil ? nil : email) }
  static func lookup(_ scope: String) -> [String: Any] {
    [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: "foo.phooey.auth.reset", kSecAttrAccount as String: scope,
    ]
  }
  static func file(_ scope: String = "operation") throws -> URL {
    try Store.root().appendingPathComponent(
      scope == "operation" ? "reset-journal" : scope + "-journal")
  }
  static var pending: Bool { (try? FileManager.default.fileExists(atPath: file().path)) ?? false }
  private static let fileLock = NSLock()
  func save() throws {
    Self.fileLock.lock()
    defer { Self.fileLock.unlock() }
    let url = try Self.file(scope)
    guard !FileManager.default.fileExists(atPath: url.path) else {
      throw VaultFailure("Finish the pending change before starting another.")
    }
    let key = SymmetricKey(size: .bits256)
    let record = try AES.GCM.seal(JSONEncoder().encode(self), using: key)
    guard let data = record.combined else { throw cloudError }
    var q = Self.lookup(scope)
    q[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
    q[kSecValueData as String] = key.withUnsafeBytes { Data($0) }
    SecItemDelete(Self.lookup(scope) as CFDictionary)
    guard SecItemAdd(q as CFDictionary, nil) == errSecSuccess else { throw Store.failure }
    do { try data.write(to: url, options: [.atomic, .completeFileProtection]) } catch {
      SecItemDelete(Self.lookup(scope) as CFDictionary)
      throw error
    }
  }
  static func read(passwordFor email: String? = nil) throws -> Self? {
    fileLock.lock()
    defer { fileLock.unlock() }
    return try load(scope(email))
  }
  private static func load(_ scope: String) throws -> Self? {
    let url = try file(scope)
    guard FileManager.default.fileExists(atPath: url.path) else { return nil }
    var q = lookup(scope)
    q[kSecReturnData as String] = true
    var result: CFTypeRef?
    guard SecItemCopyMatching(q as CFDictionary, &result) == errSecSuccess,
      let key = result as? Data
    else { throw Store.failure }
    let box = try AES.GCM.SealedBox(combined: Data(contentsOf: url))
    let value = try JSONDecoder().decode(
      Self.self, from: AES.GCM.open(box, using: SymmetricKey(data: key)))
    guard value.scope == scope else { throw cloudError }
    return value
  }
  func clear() throws {
    Self.fileLock.lock()
    defer { Self.fileLock.unlock() }
    if try Self.load(scope)?.request["operation"] == request["operation"] {
      try FileManager.default.removeItem(at: Self.file(scope))
      SecItemDelete(Self.lookup(scope) as CFDictionary)
    }
  }
  func passwordStatus(cancel: Bool = false) async throws -> String {
    guard boundSession != nil else { throw cloudError }
    let fields = request.filter { ["route", "operation", "capability"].contains($0.key) }
    do {
      let result = try await CloudClient.call(
        cancel ? .passwordCancelOperation : .passwordStatusOperation, fields)
      guard let status = result.status, ["pending", "committed", "canceled"].contains(status) else {
        throw cloudError
      }
      return status
    } catch let e as ServerError where e.status == 401 { return "expired" }
  }
  func finishPassword(_ password: String, access: CloudAccess) async throws -> CloudClient {
    guard let raw = request["snapshot"], let receiver, boundSession == access.session,
      request["route"] == access.route, email == access.email
    else { throw cloudError }
    let proposal = try JSONDecoder().decode(CloudSnapshot.self, from: Data(raw.utf8))
    guard access.owner == proposal.owner else { throw cloudError }
    try Self.check(proposal)
    let key = try proposal.passwordMaster(deriveKey(password, proposal.salt))
    let reply: CloudResponse
    do { reply = try await CloudClient.call(.changePassword, request, access: access) } catch {
      if let e = error as? ServerError, e.status < 500 { throw e }
      try Task.checkCancellation()
      reply = try await CloudClient.call(.changePassword, request, access: access)
    }
    let outcome = try receiver.open(reply)
    guard outcome.status == "committed", outcome.session == access.session,
      outcome.until == access.until,
      outcome.epoch == proposal.epoch, outcome.version == proposal.version
    else { throw cloudError }
    let remote = try await CloudClient.call(.readVault, access: access)
    guard let p = remote.snapshot, p.follows(proposal)
    else { throw cloudError }
    return try CloudClient(access: access, snapshot: p, mainKey: key, entries: p.decrypt(key))
  }
  func cancel() async throws -> String {
    do {
      let r = try await CloudClient.call(
        .recoveryCancelOperation,
        request.filter { ["route", "operation", "capability"].contains($0.key) })
      guard let status = r.status else { throw cloudError }
      try clear()
      return status == "committed"
        ? "Your reset succeeded. Sign in with your new password." : "Reset canceled."
    } catch let e as ServerError where e.status == 401 {
      try clear()
      return "The reset window closed. Try your new password before using the original code again."
    }
  }
  func finish(_ password: String) async throws -> CloudClient {
    guard let raw = request["snapshot"], let route = request["route"] else { throw cloudError }
    let p = try JSONDecoder().decode(CloudSnapshot.self, from: Data(raw.utf8))
    try Self.check(p)
    let key = try p.passwordMaster(deriveKey(password, p.salt))
    guard let receiver else {
      throw VaultFailure("This reset has expired. Try signing in with your new password.")
    }
    let sealed = try await CloudClient.call(.commitRecovery, request)
    var reply = try receiver.open(sealed)
    guard let session = reply.session, let token = reply.token, let csrf = reply.csrf,
      let until = reply.until,
      until > Date().timeIntervalSince1970 * 1000
    else { throw cloudError }
    let access = CloudAccess(
      route: route, session: session, token: token, csrf: csrf, email: email, until: until,
      revoke: reply.revoke, owner: p.owner)
    let latest = try await CloudClient.call(.readVault, access: access)
    guard let snapshot = latest.snapshot, snapshot.follows(p)
    else { throw cloudError }
    reply.snapshot = snapshot
    return try CloudClient(email: email, route: route, response: reply, mainKey: key)
  }
}

// These app-only Keychain items contain no bearer, password or decryption key.
// A queued item can only terminate the one session for which it was issued.
struct PendingLogout: Codable {
  let route, session, revoke: String
  let until: Double
  init?(_ access: CloudAccess) {
    guard let value = access.revoke, !value.isEmpty else { return nil }
    route = access.route
    session = access.session
    until = access.until
    revoke = value
  }
  private static var base: [String: Any] {
    [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: "foo.phooey.auth.pending-logout",
    ]
  }
  private var query: [String: Any] {
    var q = Self.base
    q[kSecAttrAccount as String] = session
    return q
  }
  func enqueue() throws {
    var q = query
    q[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
    q[kSecValueData as String] = try JSONEncoder().encode(self)
    let result = SecItemAdd(q as CFDictionary, nil)
    guard result == errSecSuccess || result == errSecDuplicateItem else { throw Store.failure }
  }
  static func pending() -> [Self] {
    var q = base
    q[kSecReturnData as String] = true
    q[kSecMatchLimit as String] = kSecMatchLimitAll
    var result: CFTypeRef?
    guard SecItemCopyMatching(q as CFDictionary, &result) == errSecSuccess,
      let values = result as? [Data]
    else { return [] }
    return values.compactMap { try? JSONDecoder().decode(Self.self, from: $0) }
  }
  func send() async throws {
    if until > Date.now.timeIntervalSince1970 * 1000 {
      _ = try await CloudClient.call(
        .finishSignOut, ["route": route, "session": session, "revoke": revoke])
    }
    let status = SecItemDelete(query as CFDictionary)
    guard status == errSecSuccess || status == errSecItemNotFound else { throw Store.failure }
  }
  static func retry() async {
    for item in pending() {
      do { try await item.send() } catch { if (error as? ServerError)?.status == 429 { return } }
    }
  }
}
