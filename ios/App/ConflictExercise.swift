#if DEBUG && targetEnvironment(simulator)
  import SwiftUI

  extension RootView {
    func conflictDiagnostic() async {
      let manual = CommandLine.arguments.contains("-test-conflict-ui")
      let mail = "studio-" + UUID().uuidString.lowercased().prefix(8) + "@example.test"
      func waitUntil(_ done: () -> Bool) async throws {
        for _ in 0..<450 {
          if done() { return }
          try await Task.sleep(for: .milliseconds(100))
        }
        throw cloudError
      }
      let pass = UUID().uuidString
      let newPass = manual ? "sample vault only 1234" : UUID().uuidString
      var phase = "sign up"
      func settle() async throws {
        for _ in 0..<150 {
          if !model.syncing { return }
          try await Task.sleep(for: .milliseconds(100))
        }
        throw cloudError
      }
      defer {
        for p in model.profiles where p.name == mail {
          try? Store.remove(p)
          CloudClient.clear(p)
          try? CloudCache.forget(p)
        }
        model.load()
        model.reconcile()
      }
      do {
        let challenge = try await CloudClient.call(.sendVerification, ["email": mail])
        guard let pin = challenge.testCode, let handle = challenge.handle else { throw cloudError }
        let verified = try await CloudClient.call(
          .verifyEmail, ["email": mail, "code": pin, "handle": handle])
        try model.accept(
          try await CloudClient.signup(email: mail, password: pass, verified: verified))
        var original = Entry(
          issuer: "GitHub", account: "studio@example.test", seed: "JBSWY3DPEHPK3PXP",
          domains: ["login.example.test"])
        var other = Entry(issuer: "Linear", account: "work@example.test", seed: "JBSWY3DPEHPK3PXQ")
        if original.id.uuidString > other.id.uuidString { swap(&original.id, &other.id) }
        try model.update([original, other])
        try await settle()
        phase = "concurrent updates"
        let peer = try await CloudClient.login(email: mail, password: pass)
        var theirs = original
        theirs.issuer = "GitHub Team"
        let latest = try await peer.submit(peer.write([theirs]))
        var mine = original
        mine.issuer = "GitHub Studio"
        var edited = other
        edited.favorite = true
        try model.update([mine, edited])
        try await settle()
        guard let p = model.active, let c = model.cloud, model.syncLabel == "Review changes",
          try CloudCache.load(p).conflict == true
        else { throw cloudError }
        phase = "conflict choices"
        let review = try Reconciliation(client: c, latest: latest)
        let picks = [original.id: 2, other.id: 0]
        let keep = try review.selected(picks)
        guard review.choices.count == 2, keep.count == 3,
          keep.contains(mine), keep.contains(edited),
          keep.contains(where: {
            $0.issuer == "GitHub Team" && $0.domains.isEmpty && $0.id != mine.id
              && $0.binding != mine.binding
          }),
          (try? review.selected([original.id: 2, other.id: 2])) == nil,
          (try? review.selected([original.id: 0, other.id: -1])) == nil,
          try review.selected([original.id: 1, other.id: 1]).count == 1,
          (try? model.update([])) == nil
        else { throw cloudError }
        var changed = latest
        changed.master = "invalid"
        guard (try? Reconciliation(client: c, latest: changed)) == nil else { throw cloudError }
        phase = "cancel reload"
        let cancel = Task { try await model.discardConflict(p, reviewed: latest) }
        cancel.cancel()
        _ = try? await cancel.value
        guard model.active == p, try CloudCache.load(p).conflict == true else { throw cloudError }
        phase = "merge"
        if manual {
          try await waitUntil { model.active != p }
        } else {
          try model.merge(review, picks: picks, profile: p)
        }
        try await settle()
        let merged = try await CloudClient.login(email: mail, password: pass)
        guard merged.entries.count == 3,
          merged.entries.contains(where: { $0.id == edited.id && $0.favorite }),
          model.syncLabel == "Synced"
        else { throw cloudError }
        phase = "confirmed reload"
        let remote = try await merged.submit(merged.write([original]))
        try model.update([other])
        try await settle()
        guard let conflicted = model.active else { throw cloudError }
        if manual {
          try await waitUntil { model.active == nil }
        } else {
          try await model.discardConflict(conflicted, reviewed: remote)
        }
        guard model.active == nil, let clean = model.profiles.first(where: { $0.id == p.id }),
          try CloudCache.load(clean).remote == remote, try CloudCache.load(clean).pending == nil
        else { throw cloudError }
        phase = "two queued revisions"
        try await model.unlockCloud(clean, password: pass)
        try await settle()
        model.holdUntil = .distantFuture
        var preferences = clean
        preferences.suggestions = true
        try model.preferences(preferences)
        try model.update([mine])
        try model.update([mine, edited])
        guard let queued = model.active, try CloudCache.load(queued).successor != nil,
          try Suggestion.all().contains(where: { $0.profile == p.id })
        else { throw cloudError }
        let bytes = try Registry.access { try $0.packet(queued) }
        model.close()
        phase = "password change on another device"
        let device = try await CloudClient.login(email: mail, password: pass)
        let revision = try await device.reauthenticate(pass)
        let staged = try await device.stagePassword(password: newPass, revision: revision)
        _ = try await CloudClient.call(.changePassword, staged.request, access: device.access)
        let fresh = try await CloudClient.login(email: mail, password: newPass)
        phase = "freeze old packet"
        try model.accept(fresh)
        guard let copy = model.previous, let floor = copy.profile.newerVault,
          floor.epoch == fresh.snapshot.epoch,
          !copy.profile.needsVerification, !copy.profile.suggestions, model.active == nil,
          try !Suggestion.all().contains(where: { $0.profile == p.id }),
          (try? CloudClient.stored(copy.profile)) == nil,
          try Registry.access({ try $0.packet(copy.profile) }) == bytes,
          (try? await model.unlockCloud(copy.profile, password: pass)) == nil
        else { throw cloudError }
        phase = "export prior credentials"
        guard (try? await copy.backup(password: newPass)) == nil else { throw cloudError }
        let backup = try await copy.backup(password: pass)
        let restored = try Portable.restore(backup, password: pass)
        guard restored.map(\.id) == [mine.id, edited.id], restored.first?.issuer == "GitHub Studio",
          restored.last?.favorite == true
        else { throw cloudError }
        phase = "reopen and reject old sign-in"
        if manual {
          try await waitUntil { model.previous == nil }
        } else {
          model.close()
        }
        model.load()
        guard let saved = model.profiles.first(where: { $0.id == p.id }), saved == copy.profile
        else { throw cloudError }
        if manual {
          try await waitUntil { model.previous?.profile == saved }
        } else {
          model.previous = PreviousCopy(profile: saved, verified: nil)
        }
        guard (try? await model.replacePrevious(saved, password: pass)) == nil,
          try Registry.access({ try $0.packet(saved) }) == bytes
        else { throw cloudError }
        phase = "verified adoption"
        if manual {
          try await waitUntil { model.previous == nil }
        } else {
          try await model.replacePrevious(saved, password: newPass)
        }
        guard model.active == nil, model.previous == nil,
          let adopted = model.profiles.first(where: { $0.id == p.id }),
          adopted.newerVault == nil, (try? await CloudCache.unlock(adopted, password: pass)) == nil,
          try CloudCache.load(adopted).remote == fresh.snapshot,
          try CloudCache.load(adopted).pending == nil
        else { throw cloudError }
        try await model.unlockCloud(adopted, password: newPass)
        try await settle()
        guard model.entries.count == 1, model.entries.first?.issuer == original.issuer,
          model.syncLabel == "Synced"
        else { throw cloudError }
        model.close()
        model.error = "Conflict choices, reload and password change with pending edits passed."
      } catch {
        model.close()
        model.error = "Conflict test failed at " + phase + ". " + error.localizedDescription
      }
    }
  }
#endif
