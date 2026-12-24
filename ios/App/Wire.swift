import CryptoKit
import Foundation

struct WireContract {
  let path, method: String
  let headers: Fields
  let kind: String
  let authenticated: Bool
  let request, response: WireRule
}

// The generated endpoint definitions use this small subset of JSON Schema.
// Validate the complete object before decoding into the shared response model.
indirect enum WireRule {
  case boolean
  case integer(Int)
  case text(Int, Int, String?)
  case choice([String])
  case list(Int, WireRule)
  case object([String], [String: WireRule])

  func accepts(_ value: Any) -> Bool {
    switch self {
    case .boolean:
      return (value as? NSNumber).map { CFGetTypeID($0) == CFBooleanGetTypeID() } ?? false
    case .integer(let min):
      guard let n = value as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(),
        let i = value as? Int
      else { return false }
      return (min...9_007_199_254_740_991).contains(i)
    case .text(let min, let max, let pattern):
      guard let s = value as? String, (min...max).contains(s.utf16.count) else { return false }
      guard let pattern else { return true }
      return s.range(of: pattern, options: .regularExpression) == s.startIndex..<s.endIndex
    case .choice(let choices):
      return (value as? String).map(choices.contains) ?? false
    case .list(let limit, let item):
      guard let list = value as? [Any], list.count <= limit else { return false }
      return list.allSatisfy(item.accepts)
    case .object(let required, let properties):
      guard let obj = value as? [String: Any], required.allSatisfy({ obj[$0] != nil }) else {
        return false
      }
      return obj.allSatisfy { key, value in properties[key]?.accepts(value) == true }
    }
  }
}
extension CloudSnapshot {
  func tag(_ delta: Int = 0) -> String { "\"\(vault).\(epoch).\(version+delta)\"" }
  func digest() throws -> String {
    guard box.utf8.count <= 2_000_000, let bytes = Data(base64Encoded: box), bytes.count >= 41,
      bytes.base64EncodedString() == box
    else { throw cloudError }
    return SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
  }
}
extension CloudClient {
  static func call(
    _ action: V1Endpoint, _ data: Fields = [:], access: CloudAccess? = nil,
    known: CloudSnapshot? = nil
  ) async throws -> CloudResponse {
    try Task.checkCancellation()
    let endpoint = action.contract
    let token = WireRule.text(64, 64, "^[0-9a-f]{64}$")
    guard endpoint.authenticated == (access != nil), let url = URL(string: origin + endpoint.path)
    else { throw cloudError }
    var req = URLRequest(url: url)
    req.httpMethod = endpoint.method
    req.timeoutInterval = 18
    req.httpShouldHandleCookies = false
    req.cachePolicy = .reloadIgnoringLocalCacheData
    req.setValue("apple", forHTTPHeaderField: "X-Client")
    var fields = data
    if let access {
      guard token.accepts(access.token), token.accepts(access.csrf) else {
        throw ServerError(status: 401)
      }
      fields["route"] = access.route
      fields["session"] = access.session
      req.setValue("Bearer " + access.token, forHTTPHeaderField: "Authorization")
      req.setValue(access.csrf, forHTTPHeaderField: "X-CSRF")
    }
    for (field, header) in endpoint.headers {
      guard let value = fields.removeValue(forKey: field), token.accepts(value) else {
        throw ServerError(status: 401)
      }
      req.setValue(value, forHTTPHeaderField: header)
    }
    if !endpoint.kind.isEmpty {
      req.setValue(endpoint.kind, forHTTPHeaderField: "X-Operation-Kind")
    }
    guard endpoint.request.accepts(fields) else { throw cloudError }
    if endpoint.method != "GET" {
      req.setValue("application/json", forHTTPHeaderField: "Content-Type")
      // The queue survives process restarts, including dictionary hash changes.
      // Keep the body byte-for-byte stable when retrying the same upload.
      let encoder = JSONEncoder()
      if action == .writeVault { encoder.outputFormatting = [.sortedKeys] }
      let data = try encoder.encode(fields)
      guard data.count <= 2_100_000 else { throw ServerError(status: 413) }
      req.httpBody = data
    }
    if let known {
      guard action == .readVault else { throw cloudError }
      req.setValue(known.tag(), forHTTPHeaderField: "If-None-Match")
    }
    var proposed: CloudSnapshot?
    if action == .writeVault {
      let next = try CloudCache.snapshot(fields)
      guard next.version > 1 else { throw cloudError }
      req.setValue(next.tag(-1), forHTTPHeaderField: "If-Match")
      req.setValue(String(next.epoch), forHTTPHeaderField: "X-Vault-Epoch")
      req.setValue(try next.digest(), forHTTPHeaderField: "X-Vault-Digest")
      proposed = next
    }
    let session = URLSession(configuration: .ephemeral, delegate: NoRedirect(), delegateQueue: nil)
    defer { session.invalidateAndCancel() }
    try Task.checkCancellation()
    let (bytes, response) = try await session.bytes(for: req)
    try Task.checkCancellation()
    guard let r = response as? HTTPURLResponse else { throw cloudError }
    func header(_ name: String) -> String? { r.value(forHTTPHeaderField: name) }
    guard r.statusCode == 200 || r.statusCode == 304 else {
      let retry = Double(header("Retry-After") ?? "") ?? 0
      throw ServerError(status: r.statusCode, retryAfter: retry.isFinite && retry >= 0 ? retry : 0)
    }
    guard UUID(uuidString: header("X-Request-ID") ?? "") != nil else { throw cloudError }
    if r.statusCode == 304 {
      guard let known, header("ETag") == known.tag(),
        header("X-Vault-Digest") == ((try known.digest()))
      else { throw cloudError }
      return CloudResponse(unchanged: true)
    }
    guard r.mimeType == "application/json", r.expectedContentLength <= 2_100_000 else {
      throw cloudError
    }
    var body = Data()
    for try await byte in bytes {
      guard body.count < 2_100_000 else { throw cloudError }
      body.append(byte)
    }
    try Task.checkCancellation()
    try checkWireJSON(body)
    guard endpoint.response.accepts(try JSONSerialization.jsonObject(with: body)) else {
      throw cloudError
    }
    var decoded = try JSONDecoder().decode(CloudResponse.self, from: body)
    if action == .verifyEmail {
      guard
        decoded.existing == true
          ? decoded.grant == nil && decoded.owner == nil
          : decoded.grant != nil && decoded.owner != nil
      else { throw cloudError }
    }
    if action == .finishLogin || action == .createAccount {
      guard decoded.token != nil else { throw cloudError }
    }
    if action == .readAccess {
      guard let metadata = decoded.access, metadata.epoch == decoded.epoch,
        metadata.version == decoded.version
      else { throw cloudError }
    }
    if action == .readVault {
      guard let p = decoded.snapshot, p.epoch == decoded.epoch, p.version == decoded.version,
        header("ETag") == p.tag(), header("X-Vault-Digest") == decoded.digest,
        try p.digest() == decoded.digest
      else { throw cloudError }
      if let revoke = header("X-Phooey-Revoke") {
        guard token.accepts(revoke) else { throw cloudError }
        decoded.revoke = revoke
      }
    }
    if let proposed {
      guard proposed.epoch == decoded.epoch, proposed.version == decoded.version,
        req.value(forHTTPHeaderField: "X-Vault-Digest") == decoded.digest
      else { throw cloudError }
    }
    return decoded
  }
}
