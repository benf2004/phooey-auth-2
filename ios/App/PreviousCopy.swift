import SwiftUI
import UniformTypeIdentifiers

extension CloudSnapshot {
  func meets(_ floor: NewerVault?) -> Bool {
    guard let floor else { return true }
    if epoch == floor.epoch { return version >= floor.version && publicKey == floor.publicKey }
    return epoch > floor.epoch && version > floor.version
  }
}

struct PreviousCopy {
  let profile: Profile
  let verified: CloudClient?

  func backup(password: String) async throws -> Data {
    guard profile.newerVault != nil, !password.isEmpty else { throw cloudError }
    let cache = try CloudCache.load(profile)
    guard cache.pending != nil, let vault = UUID(uuidString: cache.remote.vault) else {
      throw cloudError
    }
    let (_, rows) = try await CloudCache.unlock(profile, password: password)
    let data = try await Task.detached {
      try Portable.package(rows, vault: vault, password: password)
    }.value
    guard try Store.profiles().contains(profile) else { throw cloudError }
    return data
  }
}

extension VaultModel {
  func releaseTemporary(_ access: CloudAccess) {
    if let ticket = PendingLogout(access) {
      try? ticket.enqueue()
      Task { try? await ticket.send() }
    } else {
      Task { _ = try? await CloudClient.call(.signOut, access: access) }
    }
  }

  // Do not re-encode the original packet. It may include two signed, unsent revisions.
  func preservePrevious(_ profile: Profile, verified: CloudClient) throws {
    let latest = verified.snapshot
    let cache = try CloudCache.load(profile)
    guard verified.access.matches(profile), cache.pending != nil, latest.epoch > cache.remote.epoch,
      latest.follows(cache.remote, allowRotation: true), latest.meets(profile.newerVault)
    else { throw cloudError }
    var saved = profile
    saved.newerVault = NewerVault(
      epoch: latest.epoch, version: latest.version, publicKey: latest.publicKey)
    saved.needsVerification = false
    saved.deviceBinding = nil
    saved.suggestions = false
    saved.revision = UUID()
    try Registry.access(write: true) { db in
      try db.save(
        profile, saved, packet: db.packet(profile), vault: cache.remote.vault, entries: [],
        creating: false)
    }
    let cleaned = CloudClient.clear(profile)
    let forgotten = (try? CloudCache.forget(profile)) != nil
    close()
    load()
    reconcile()
    previous = PreviousCopy(profile: saved, verified: verified)
    if !cleaned || !forgotten {
      error = "Device unlock is disabled. Couldn’t confirm removal of all previous sign-in data."
    }
  }

  func replacePrevious(_ profile: Profile, password: String) async throws {
    let token = generation
    guard let copy = previous, copy.profile == profile, let floor = profile.newerVault else {
      throw cloudError
    }
    let cache = try CloudCache.load(profile)
    let client: CloudClient
    if let verified = copy.verified {
      client = verified
    } else {
      client = try await CloudClient.login(email: profile.name, password: password)
    }
    var savedSession = false
    defer {
      if !savedSession && copy.verified == nil { releaseTemporary(client.access) }
    }
    guard generation == token, !Task.isCancelled, client.access.matches(profile),
      client.snapshot.meets(floor), client.snapshot.follows(cache.remote, allowRotation: true),
      client.snapshot.epoch > cache.remote.epoch,
      let latest = try await CloudClient.call(.readVault, access: client.access).snapshot,
      latest.follows(client.snapshot)
    else { throw cloudError }
    let rows = try latest.decrypt(client.mainKey)
    guard generation == token, previous?.profile == profile, !Task.isCancelled,
      try Store.profiles().contains(profile)
    else { throw cloudError }
    // Fail closed if a previous Keychain deletion was interrupted.
    try CloudCache.forget(profile)
    guard CloudClient.clear(profile) else { throw cloudError }
    var next = profile
    next.newerVault = nil
    let saved = try CloudCache.commit(next, remote: latest, pending: nil, rows: rows)
    if (try? CloudClient.store(client.access, for: saved)) != nil {
      savedSession = true
      previous = nil
    }
    close()
    load()
    reconcile()
    if !savedSession { error = "Cloud copy downloaded. Sign in again to resume sync." }
  }
}

struct PreviousCopyView: View {
  @ObservedObject var model: VaultModel
  let profile: Profile
  @Environment(\.colorScheme) private var scheme
  @State private var oldPassword = ""
  @State private var password = ""
  @State private var file: VaultDocument?
  @State private var exporting = false
  @State private var confirming = false
  @State private var busy = false
  @State private var note = ""
  private var signedIn: Bool { model.previous?.verified != nil }

  var body: some View {
    NavigationStack {
      Form {
        Section {
          Label(profile.name, systemImage: "icloud.slash").font(.headline)
          Text(
            "Your password changed on another device while you had unsynced edits."
          )
          Text("Choose Later to keep them on this device.").foregroundStyle(
            Color.authSecondary(scheme == .dark))
        }.listRowBackground(Color.vaultPaper(scheme))
        Section {
          SecureField("Previous password", text: $oldPassword).textContentType(.password)
          Button("Export encrypted copy", systemImage: "square.and.arrow.up") { export() }
            .disabled(oldPassword.isEmpty || busy)
        } header: {
          Text("Keep your edits")
        } footer: {
          Text(
            "The previous password protects the backup. You can restore it as a separate profile, even offline."
          ).foregroundStyle(Color.authSecondary(scheme == .dark))
        }.listRowBackground(Color.vaultPaper(scheme))
        Section {
          if !signedIn {
            SecureField("Current password", text: $password).textContentType(.password)
          }
          Button("Reload from cloud", role: .destructive) { confirming = true }
            .disabled(busy || (!signedIn && password.isEmpty))
        } header: {
          Text("Use the current vault")
        } footer: {
          Text(
            "Reloading replaces this device’s copy and locks the vault. Export first to keep your edits."
          ).foregroundStyle(Color.authSecondary(scheme == .dark))
        }.listRowBackground(Color.vaultPaper(scheme))
        if busy { ProgressView() }
        if !note.isEmpty { Text(note).font(.callout) }
      }
      .scrollDismissesKeyboard(.interactively)
      .scrollContentBackground(.hidden)
      .background(Color.vaultCanvas(scheme))
      .navigationTitle("Unsynced edits")
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Later") { model.close() }
        }
      }
      .alert("Discard all unsynced edits on this device?", isPresented: $confirming) {
        Button("Discard changes and lock", role: .destructive) { replace() }
        Button("Cancel", role: .cancel) {}
      } message: {
        Text("Only an exported copy can restore these edits.")
      }
      .fileExporter(
        isPresented: $exporting, document: file, contentType: .json,
        defaultFilename: "phooey-unsynced"
      ) { result in
        file = nil
        if case .success = result {
          note = "Encrypted copy saved."
        } else {
          note = "File not saved. Your edits are still here."
        }
      }
    }
    .task {
      let token = model.generation
      try? await Task.sleep(for: .seconds(300))
      if !Task.isCancelled && token == model.generation { model.close() }
    }
  }

  func export() {
    guard !busy, let copy = model.previous, copy.profile == profile else { return }
    busy = true
    note = ""
    let token = model.generation
    let key = oldPassword
    oldPassword = ""
    Task {
      defer { busy = false }
      do {
        let data = try await copy.backup(password: key)
        guard token == model.generation, model.previous?.profile == profile else { return }
        file = VaultDocument(data)
        exporting = true
      } catch { note = "Couldn’t export. Check your previous password and try again." }
    }
  }

  func replace() {
    guard !busy else { return }
    busy = true
    note = ""
    let key = password
    password = ""
    Task {
      defer { busy = false }
      do { try await model.replacePrevious(profile, password: key) } catch {
        note =
          signedIn
          ? "Couldn’t reload. Your edits are safe here. Check your connection or choose Later and sign in again."
          : "Couldn’t reload. Check your current password and connection. Your edits are safe here."
      }
    }
  }
}
