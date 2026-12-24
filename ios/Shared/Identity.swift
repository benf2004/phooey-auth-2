import AuthenticationServices
import Foundation

struct Suggestion: Codable, Equatable {
  var id = UUID()
  var profile, entry, binding: UUID
  var domain, label: String
  var identity: ASOneTimeCodeCredentialIdentity {
    ASOneTimeCodeCredentialIdentity(
      serviceIdentifier: .init(identifier: domain, type: .domain), label: label,
      recordIdentifier: id.uuidString)
  }
  static func all() throws -> [Suggestion] { try Registry.access { try $0.projection().items } }
  static func project(_ p: Profile, _ entries: [Entry], previous: [Suggestion]) -> [Suggestion] {
    guard p.newerVault == nil, p.suggestions else { return [] }
    struct Approval: Hashable {
      let entry, binding: UUID
      let domain: String
    }
    var prior = [Approval: Suggestion]()
    for s in previous where s.profile == p.id {
      prior[Approval(entry: s.entry, binding: s.binding, domain: s.domain)] = s
    }
    var list = [Suggestion]()
    for e in entries {
      for site in e.domains {
        let key = Approval(entry: e.id, binding: e.binding, domain: site)
        let label = "\(e.issuer) · \(e.label) · \(p.name)"
        let old = prior[key]
        let id = old.flatMap { $0.label.utf8.elementsEqual(label.utf8) ? $0.id : nil } ?? UUID()
        let item = Suggestion(
          id: id, profile: p.id, entry: e.id, binding: e.binding, domain: site, label: label)
        list.append(item)
      }
    }
    return list
  }
}

// Only an explicitly empty service list permits manual selection. A request
// for a saved suggestion may never fall back to the general site list.
struct AutoFillTarget {
  let host: String?
  let suggestion: Suggestion?

  private static func domain(_ service: ASCredentialServiceIdentifier) throws -> String {
    let text = service.identifier
    if service.type == .domain { return try Entry.host(text) }
    guard service.type == .URL, text.lowercased().hasPrefix("https://"),
      let url = URLComponents(string: text), url.scheme?.lowercased() == "https",
      let host = url.host, url.user == nil, url.password == nil
    else { throw Store.failure }
    let authority = text.dropFirst(8).prefix { !"/?#".contains($0) }
    let parts = authority.split(separator: ":", omittingEmptySubsequences: false)
    guard parts.count == 1 || parts.count == 2,
      authority.utf8.allSatisfy({ $0 > 32 && $0 < 127 }),
      String(parts[0]).lowercased() == host.lowercased()
    else { throw Store.failure }
    if parts.count == 2 {
      guard let port = UInt16(parts[1]), port > 0, url.port == Int(port),
        parts[1].allSatisfy(\.isNumber)
      else { throw Store.failure }
    }
    return try Entry.host(host)
  }

  init(services: [ASCredentialServiceIdentifier]) throws {
    let hosts = Set(try services.map(Self.domain))
    guard hosts.count <= 1 else { throw Store.failure }
    host = hosts.first
    suggestion = nil
  }

  init(identity: ASOneTimeCodeCredentialIdentity, root: URL? = nil) throws {
    guard let record = identity.recordIdentifier,
      let id = UUID(uuidString: record), id.uuidString == record,
      let item = try Registry.access(root: root, { try $0.approval(id) }), item.id == id,
      try Self.domain(identity.serviceIdentifier) == item.domain
    else { throw Store.failure }
    host = item.domain
    suggestion = item
  }

  func allows(_ profile: Profile) -> Bool {
    guard profile.lockedBackup == nil, profile.newerVault == nil else { return false }
    guard let suggestion else { return true }
    return profile.suggestions && profile.id == suggestion.profile
  }

  func allows(_ entry: Entry, in profile: Profile) -> Bool {
    guard allows(profile), host.map({ entry.domains.contains($0) }) ?? true else { return false }
    guard let suggestion else { return true }
    return suggestion.entry == entry.id && suggestion.binding == entry.binding
  }

  func validate(_ profile: Profile, root: URL? = nil) throws {
    guard allows(profile) else { throw Store.failure }
    try Registry.access(root: root) { db in
      guard try db.contains(profile) else { throw Store.failure }
      if let suggestion {
        guard try db.approval(suggestion.id) == suggestion else { throw Store.failure }
      }
    }
  }
}
