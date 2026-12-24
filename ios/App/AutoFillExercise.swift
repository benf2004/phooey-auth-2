#if DEBUG && targetEnvironment(simulator)
  import AuthenticationServices
  import SwiftUI

  // This local harness uses the actual provider sheet and encrypted cache. The
  // only substitute is the final system callback. No biometric bypass is used.
  @MainActor final class AutoFillExercise {
    static let firstPassword = "disposable home 123"
    static let secondPassword = "disposable work 456"
    let host = "login.example.test"
    let firstRow = Entry(
      issuer: "Example", account: "Personal", seed: "JBSWY3DPEHPK3PXP",
      domains: ["login.example.test"])
    let unrelated = Entry(
      issuer: "Private", account: "Personal", seed: "JBSWY3DPEHPK3PXQ",
      domains: ["example.test"])
    let secondRow = Entry(
      issuer: "Studio", account: "Team", seed: "JBSWY3DPEHPK3PXR",
      digits: 8, domains: ["login.example.test"])
    var profiles = [Profile]()
    var replies = [String?]()

    func create(many: Bool = false) throws {
      let more = many ? ["studio", "support", "finance", "design", "events", "team"].map {
        Entry(issuer: "Northstar", account: $0 + "@example.test", seed: "JBSWY3DPEHPK3PXP",
          domains: [host])
      } : []
      for (name, password, rows) in [
        ("home@example.test", Self.firstPassword, [firstRow, unrelated] + more),
        ("work@example.test", Self.secondPassword, [secondRow] + more),
      ] {
        let owner = UUID().uuidString.lowercased()
        let (proposal, _) = try CloudClient.credentials(
          owner: owner, password: password, entries: rows)
        let profile = Profile(name: name, cloudOwner: owner, suggestions: true)
        profiles.append(
          try CloudCache.commit(
            profile, remote: CloudCache.snapshot(proposal),
            pending: nil, rows: rows, creating: true))
      }
    }

    func remove() {
      for profile in profiles { try? Store.remove(profile) }
      profiles = []
    }

    func site() throws -> AutoFillTarget {
      try AutoFillTarget(services: [ASCredentialServiceIdentifier(identifier: host, type: .domain)])
    }

    func prepare(_ target: AutoFillTarget) throws -> AutoFillSession {
      replies = []
      return try AutoFillSession(target: target, profiles: profiles) { [weak self] value in
        self?.replies.append(value)
      }
    }

    func wait(_ session: AutoFillSession) async throws {
      for _ in 0..<200 {
        if case .verifying = session.stage {
          try await Task.sleep(for: .milliseconds(25))
        } else {
          return
        }
      }
      throw Store.failure
    }

    nonisolated static func capacityDiagnostic() -> String {
      var phase = "encrypt"
      do {
        let names = "abcdefghijklmnopqrst".map { String($0) + ".test" }
        let rows = (0..<3000).map {
          Entry(issuer: "Example", account: "User \($0)", seed: "JBSWY3DPEHPK3PXP", domains: names)
        }
        let initial = Profile(name: "Capacity QA", suggestions: true)
        var saved = try Store.commit(initial, rows, creating: true)
        defer { try? Store.remove(saved) }
        phase = "open"
        var restored = try Store.open(saved)
        guard restored == rows else { throw Store.failure }
        phase = "lookup"
        let batch = try Suggestion.all().filter { $0.profile == saved.id }
        guard batch.count == 60_000, let last = batch.last, last.entry == rows.last?.id,
          last.domain == names.last else { throw Store.failure }
        let target = try AutoFillTarget(identity: last.identity)
        try target.validate(saved)
        guard target.allows(restored[2999], in: saved), !target.allows(restored[0], in: saved)
        else { throw Store.failure }
        phase = "revoke"
        restored[2999].domains.removeLast()
        saved = try Store.commit(saved, restored)
        guard (try? target.validate(saved)) == nil,
          (try? AutoFillTarget(identity: last.identity)) == nil,
          try Store.open(saved) == restored,
          try Suggestion.all().filter({ $0.profile == saved.id }).count == 59_999
        else { throw Store.failure }
        return "3,000 encrypted entries, 60,000 approvals and permission removal passed."
      } catch {
        return "Capacity failed at " + phase + ". " + error.localizedDescription
      }
    }

    func diagnostic() async -> String {
      var phase = "create"
      defer { remove() }
      do {
        try create()
        let a = profiles[0]
        let b = profiles[1]
        phase = "incorrect password"
        let wrong = try prepare(site())
        wrong.select(a)
        wrong.unlock(a, password: Self.secondPassword)
        try await wait(wrong)
        guard replies == [nil] else { throw Store.failure }

        phase = "cancel during decryption"
        let canceled = try prepare(site())
        canceled.select(a)
        canceled.unlock(a, password: Self.firstPassword)
        await Task.yield()
        canceled.conceal()
        canceled.cancel()
        canceled.reveal()
        canceled.fill(firstRow.id, profile: a)
        try await Task.sleep(for: .milliseconds(300))
        guard case .closed = canceled.stage, replies == [nil] else { throw Store.failure }

        phase = "switch during decryption"
        let switched = try prepare(site())
        switched.select(a)
        switched.unlock(a, password: Self.firstPassword)
        await Task.yield()
        switched.switchProfile()
        switched.select(b)
        switched.unlock(b, password: Self.secondPassword)
        try await wait(switched)
        guard case .accounts(let current, let choices) = switched.stage, current == b,
          choices.map(\.id) == [secondRow.id]
        else { throw Store.failure }
        switched.fill(firstRow.id, profile: a)
        switched.conceal()
        switched.fill(secondRow.id, profile: b)
        guard replies.isEmpty else { throw Store.failure }
        switched.reveal()
        let before = try secondRow.code()
        switched.fill(secondRow.id, profile: b)
        switched.fill(secondRow.id, profile: b)
        switched.cancel()
        guard replies.count == 1, let value = replies[0],
          try [before, secondRow.code()].contains(value)
        else { throw Store.failure }

        phase = "manual list"
        let manual = try prepare(AutoFillTarget(services: []))
        manual.select(a)
        manual.unlock(a, password: Self.firstPassword)
        try await wait(manual)
        guard case .accounts(_, let all) = manual.stage, all.count == 2 else { throw Store.failure }
        manual.switchProfile()
        manual.fill(firstRow.id, profile: a)
        guard replies.isEmpty, case .profiles = manual.stage else { throw Store.failure }
        manual.cancel()

        phase = "no approved site"
        let none = try prepare(
          AutoFillTarget(services: [
            ASCredentialServiceIdentifier(identifier: "other.example.test", type: .domain)
          ]))
        none.select(a)
        none.unlock(a, password: Self.firstPassword)
        try await wait(none)
        guard case .accounts(_, let list) = none.stage, list.isEmpty else { throw Store.failure }
        none.fill(firstRow.id, profile: a)
        guard replies.isEmpty else { throw Store.failure }
        none.cancel()

        phase = "selected identity and revocation"
        let records = try Suggestion.all()
        guard let record = records.first(where: { $0.profile == a.id && $0.entry == firstRow.id })
        else { throw Store.failure }
        let selected = try prepare(AutoFillTarget(identity: record.identity))
        guard selected.options == [a], !selected.canSwitch else { throw Store.failure }
        selected.select(a)
        selected.unlock(a, password: Self.firstPassword)
        try await wait(selected)
        guard case .accounts(_, let only) = selected.stage, only.map(\.id) == [firstRow.id],
          !selected.canSwitch
        else { throw Store.failure }
        var changed = firstRow
        changed.domains = []
        changed.binding = UUID()
        let (key, _) = try await CloudCache.unlock(a, password: Self.firstPassword)
        var remote = try CloudCache.load(a).remote
        remote.version += 1
        try remote.encrypt([changed, unrelated], key)
        profiles[0] = try CloudCache.commit(
          a, remote: remote, pending: nil, rows: [changed, unrelated])
        selected.fill(firstRow.id, profile: a)
        guard replies == [nil], try !Suggestion.all().contains(record) else { throw Store.failure }
        phase = "removed while inactive"
        let removed = try prepare(site())
        removed.select(b)
        removed.unlock(b, password: Self.secondPassword)
        try await wait(removed)
        removed.conceal()
        try Store.remove(b)
        profiles.removeLast()
        removed.reveal()
        removed.fill(secondRow.id, profile: b)
        guard replies == [nil], case .closed = removed.stage else { throw Store.failure }
        return "AutoFill isolation, cancellation, exact matching and fresh code passed."
      } catch {
        return "AutoFill failed at " + phase + ". " + error.localizedDescription
      }
    }
  }

  struct AutoFillExerciseView: View {
    @State private var session: AutoFillSession?
    @State private var status = "Opening"
    @Environment(\.scenePhase) private var phase
    var body: some View {
      Group {
        if let session {
          AutoFillSheet(session: session)
            .preferredColorScheme(CommandLine.arguments.contains("-test-midnight") ? .dark : .light)
        } else {
          Text(status)
        }
      }.task {
        guard session == nil, status == "Opening" else { return }
        let fixture = AutoFillExercise()
        do {
          let flags = CommandLine.arguments
          if !flags.contains("-test-fill-empty") {
            try fixture.create(many: flags.contains("-test-fill-many"))
          }
          session = try AutoFillSession(target: fixture.site(), profiles: fixture.profiles) {
            result in
            let expected = try? fixture.secondRow.code()
            status =
              result == nil
              ? "Request canceled"
              : result == expected ? "Verified fresh Studio code" : "Unexpected result"
            session = nil
            fixture.remove()
          }
        } catch {
          fixture.remove()
          status = "Setup failed"
        }
      }.onChange(of: phase) { _, next in
        if next == .background { session?.cancel() }
        if next == .inactive { session?.conceal() }
        if next == .active { session?.reveal() }
      }
    }
  }
#endif

#if DEBUG && targetEnvironment(simulator)
  extension AutoFillExercise {
    // Exercise encrypted material, profile revisions and policy transitions locally.
    // This does not synthesize a successful LAContext or read a real user's Keychain.
    func bindingDiagnostic() async -> String {
      var phase = "create"
      let model = VaultModel()
      defer {
        model.close()
        remove()
      }
      do {
        phase = "new password policy"
        guard (try? NewPasswordPolicy.check("Maple river 4🌱")) == nil,
          (try? NewPasswordPolicy.check("PHOOEY AUTH PASSWORD")) == nil,
          (try? NewPasswordPolicy.check(String(repeating: "x", count: 15))) == nil,
          (try? NewPasswordPolicy.check("123456789012345")) == nil,
          (try? NewPasswordPolicy.check(
            "test cafe\u{301} password", confirmation: "test café password")) == nil
        else { throw Store.failure }
        try NewPasswordPolicy.check("Maple river 42🌱")
        try NewPasswordPolicy.check("phooey auth password is only part of this phrase")
        try NewPasswordPolicy.check(String(repeating: "word ", count: 30))
        phase = "create"
        try create()
        let a = profiles[0]
        let b = profiles[1]
        let cache = try CloudCache.load(a)
        let (master, _) = try await CloudCache.unlock(a, password: Self.firstPassword)
        let device = try fresh(32)
        let wrapped = try DeviceBinding(
          master: master, device: device, profile: a, snapshot: cache.remote)
        let before = try Registry.access { try $0.packet(a) }
        let suggestions = try Suggestion.all().filter { $0.profile == a.id }
        let enrolled = try Registry.access(write: true) { try $0.setDeviceBinding(a, wrapped) }
        profiles[0] = enrolled
        phase = "binding"
        var changed = cache.remote
        changed.epoch += 1
        var moved = cache.remote
        moved.vault = UUID().uuidString
        var renamed = enrolled
        renamed.id = UUID()
        var newer = cache.remote
        newer.version += 1
        let other = try CloudCache.load(b)
        guard try wrapped.open(device: device, profile: enrolled, snapshot: newer) == master,
          (try? wrapped.open(device: device, profile: enrolled, snapshot: changed)) == nil,
          (try? wrapped.open(device: device, profile: enrolled, snapshot: moved)) == nil,
          (try? wrapped.open(device: device, profile: renamed, snapshot: cache.remote)) == nil,
          (try? wrapped.open(device: device, profile: enrolled, snapshot: other.remote)) == nil,
          (try? wrapped.open(device: fresh(32), profile: enrolled, snapshot: cache.remote)) == nil,
          try Registry.access({ try $0.packet(enrolled) }) == before,
          (try? CloudCache.load(a)) == nil,
          try Suggestion.all().filter({ $0.profile == a.id }) == suggestions
        else { throw Store.failure }

        phase = "cancellation and stale permission"
        let canceled = try CloudCache.retry(enrolled, stale: false)
        guard canceled.profile == enrolled, !canceled.removed else { throw Store.failure }
        let target = try site()
        let flow = try prepare(target)
        flow.select(enrolled)
        flow.unlock(enrolled, password: Self.firstPassword)
        try await wait(flow)
        guard case .accounts = flow.stage else { throw Store.failure }
        let disabled = try CloudCache.disable(enrolled)
        profiles[0] = disabled
        flow.fill(firstRow.id, profile: enrolled)
        guard replies == [nil], !disabled.needsVerification, disabled.deviceBinding == nil,
          (try? CloudCache.disable(enrolled)) == nil,
          try Registry.access({ try $0.packet(disabled) }) == before,
          try Store.profiles().contains(b)
        else { throw Store.failure }

        // Reproduce a profile saved by the earlier preview with no bound wrapper.
        phase = "provider password retry"
        var legacy = disabled
        legacy.needsVerification = true
        let stale = try CloudCache.commit(
          legacy, remote: cache.remote, pending: nil, rows: cache.rows(master))
        profiles[0] = stale
        let retry = try prepare(target)
        retry.select(stale)
        retry.unlock(stale, password: nil)
        try await wait(retry)
        guard case .password(let repaired) = retry.stage, !repaired.needsVerification,
          repaired.offerReenrollment == true, replies.isEmpty, !retry.retryMessage.isEmpty
        else { throw Store.failure }
        profiles[0] = repaired
        retry.unlock(repaired, password: Self.firstPassword)
        try await wait(retry)
        guard case .accounts = retry.stage else { throw Store.failure }
        retry.cancel()
        phase = "offer re-enrollment"
        try await model.unlockCloud(repaired, password: Self.firstPassword)
        guard let live = model.active, live.offerReenrollment == nil, model.offerAccess,
          model.passwordVerified
        else { throw Store.failure }
        profiles[0] = live
        model.passwordVerified = false
        phase = "backup passwords"
        guard (try? await model.deviceVerification(live, enabled: true)) == nil,
          (try? await model.encryptedBackup(live, password: Self.secondPassword, confirmation: nil))
            == nil,
          (try? await model.encryptedBackup(b, password: Self.secondPassword, confirmation: nil))
            == nil
        else { throw Store.failure }
        let backup = try await model.encryptedBackup(
          live, password: Self.firstPassword, confirmation: nil)
        let restored = try Portable.restore(backup, password: Self.firstPassword)
        guard restored.map(\.id) == [firstRow.id, unrelated.id],
          restored.first?.domains == firstRow.domains,
          !String(decoding: backup, as: UTF8.self).contains(firstRow.seed)
        else { throw Store.failure }
        phase = "lock during export"
        let interrupted = Task {
          try await model.encryptedBackup(live, password: Self.firstPassword, confirmation: nil)
        }
        try await Task.sleep(for: .milliseconds(15))
        model.close()
        guard (try? await interrupted.value) == nil, model.entries.isEmpty else {
          throw Store.failure
        }
        phase = "local password rules"
        let saved = try Store.commit(
          Profile(name: "Backup QA " + UUID().uuidString.prefix(10)), [firstRow], creating: true)
        defer { try? Store.remove(saved) }
        model.select(saved)
        for _ in 0..<100 {
          if model.active == saved { break }
          try await Task.sleep(for: .milliseconds(20))
        }
        guard model.active == saved,
          (try? await model.encryptedBackup(saved, password: "short", confirmation: "short"))
            == nil,
          (try? await model.encryptedBackup(
            saved, password: Self.firstPassword, confirmation: Self.secondPassword)) == nil
        else { throw Store.failure }
        let data = try await model.encryptedBackup(
          saved, password: Self.firstPassword, confirmation: Self.firstPassword)
        guard try Portable.restore(data, password: Self.firstPassword).first?.id == firstRow.id
        else { throw Store.failure }
        return "Device binding, stale access, password retry and export checks passed."
      } catch {
        return "Device policy test failed at " + phase + ". " + error.localizedDescription
      }
    }
  }
#endif
