import SwiftUI
import UniformTypeIdentifiers

// Selecting a file only fills the current field. The user must still choose
// activation or recovery. Never place the contents on the clipboard.
private struct RecoveryInput: View {
  @ObservedObject var model: VaultModel
  @Binding var value: String
  let title: String
  @State private var picking = false
  @State private var loading = false
  @State private var request: UUID?
  @State private var issue = ""
  @State private var fromFile = false
  @State private var generation: UUID?

  var body: some View {
    Group {
      if fromFile && !value.isEmpty {
        Label("Recovery file loaded", systemImage: "doc.badge.checkmark")
        Button("Clear recovery file") { clear() }
      } else {
        SecureField(title, text: $value)
          .autocorrectionDisabled().textInputAutocapitalization(.never)
          .onChange(of: value) { _, _ in issue = "" }
        Button("Choose recovery file", systemImage: "doc") {
          generation = model.generation
          picking = true
        }
      }
      if loading { ProgressView("Reading file…") }
      if !issue.isEmpty { Text(issue).foregroundStyle(.red) }
    }
    .disabled(loading)
    .fileImporter(isPresented: $picking, allowedContentTypes: [.plainText]) { result in
      guard generation == model.generation else { return }
      clear()
      guard case .success(let url) = result else {
        issue = "Couldn’t open the file. Choose it again or paste the code."
        return
      }
      let id = UUID()
      request = id
      loading = true
      Task {
        let candidate = await Task.detached { try? Self.read(url) }.value
        guard request == id, generation == model.generation else { return }
        loading = false
        request = nil
        if let candidate {
          value = candidate
          fromFile = true
        } else {
          issue = "Choose a Phooey recovery text file with one valid code, or paste the code."
        }
      }
    }
    .onDisappear { request = nil; generation = nil; loading = false }
  }
  private func clear() {
    value = ""
    fromFile = false
    issue = ""
  }
  private nonisolated static func read(_ url: URL) throws -> String {
    let granted = url.startAccessingSecurityScopedResource()
    defer { if granted { url.stopAccessingSecurityScopedResource() } }
    let handle = try FileHandle(forReadingFrom: url)
    defer { try? handle.close() }
    var data = Data()
    while let part = try handle.read(upToCount: 8193 - data.count), !part.isEmpty {
      data.append(part)
      guard data.count <= 8192 else { throw cloudError }
    }
    return try CloudClient.RecoveryCode.fromFile(data)
  }
}

struct CloudSignIn: View {
  @Environment(\.colorScheme) private var scheme
  @Environment(\.dismiss) var dismiss
  @ObservedObject var model: VaultModel
  @State var mode: String
  @State var email = ""
  @State var password = ""
  @State var confirm = ""
  @State var code = ""
  @State var recovery = ""
  @State var awaitingDelivery = false
  @State var useRecovery = false
  @State var pendingReset = ResetJournal.pending
  @State var ticket: CloudResponse?
  @State var verified: CloudResponse?
  @State var status = ""
  @State var working = false
  var local: Profile?
  @State private var repaired: Profile?
  @State var change: ResetJournal?
  @State var result = ""
  @State var cancelRequested = false
  var interrupted: some View {
    Group {
      if let change {
        Section {
          Text(change.email).font(.headline)
          if result == "committed" {
            Text("Your password changed. Enter your new password to reopen your vault.")
          } else if result == "pending" {
            Text(
              "Your password change was interrupted. Finish it with the new password, or cancel to keep your current one."
            )
          }
          if result == "pending" || result == "committed" {
            SecureField("New password", text: $password).textContentType(.password)
            Button(result == "pending" ? "Finish password change" : "Reopen vault") {
              work(change, finish: true)
            }
            Button(result == "pending" ? "Cancel password change" : "Continue with sign-in") {
              work(change, cancel: true)
            }
          } else if !working {
            Button(cancelRequested ? "Retry cancellation" : "Check password change") {
              work(change, cancel: cancelRequested)
            }
          }
        }
        if working { ProgressView() }
        if !status.isEmpty { Text(status).foregroundStyle(.secondary) }
      }
    }
  }
  func work(_ record: ResetJournal, finish: Bool = false, cancel: Bool = false) {
    guard !working else { return }
    let token = model.generation
    working = true
    status = ""
    cancelRequested = cancel
    Task {
      defer { working = false }
      do {
        try record.checkProfile(local)
        let outcome = try await record.passwordStatus(cancel: cancel)
        guard token == model.generation else { return }
        result = outcome
        let profile = model.profiles.first { $0.cloudOwner != nil && $0.name == record.email }
        let access = profile.flatMap { try? CloudClient.stored($0) }
        if outcome == "expired" || outcome == "canceled"
          || (outcome == "committed" && (cancel || access?.session != record.boundSession))
        {
          try record.clear()
          mode = local == nil ? "Sign in" : "Sign in to sync"
          email = record.email
          useRecovery = false
          change = nil
          password = ""
          status =
            outcome == "canceled"
            ? "Change canceled. Sign in with your current password."
            : outcome == "committed"
              ? "Password changed. Sign in with your new password."
              : "The change window closed. Try signing in with your new password first."
          return
        }
        if !finish { return }
        guard let access, access.session == record.boundSession else {
          throw VaultFailure("Cancel the pending change and sign in again.")
        }
        let updated = try await record.finishPassword(password, access: access)
        guard token == model.generation else { return }
        try model.accept(updated)
        try? record.clear()
        model.offerDeviceAccess(
          after: "Password changed. Create a new recovery code in Account security.")
        finishEntry()
      } catch {
        if cancel {
          result = ""
          status = "Cancellation is pending. Reconnect to confirm it."
        } else {
          status = error.localizedDescription
        }
      }
    }
  }
  @Environment(\.scenePhase) private var scene
  @State private var leaveSetup = false
  @FocusState private var nextField: String?
  private var dark: Bool { scheme == .dark }
  private var registering: Bool { mode != "Sign in" }
  private var waiting: Bool { mode == "Verify email" }
  private var newPass: Bool { mode == "Set password" }
  private var hasProgress: Bool { waiting || newPass }
  private var ink: Color { dark ? Color.white : Color(red: 0.14, green: 0.20, blue: 0.29) }
  @ViewBuilder func input<Content: View>(
    _ title: String, _ icon: String, @ViewBuilder field: () -> Content
  ) -> some View {
    VStack(alignment: .leading, spacing: 8) {
      Text(title).accessibilityHidden(true).font(.subheadline.weight(.semibold)).foregroundStyle(
        ink)
      HStack(spacing: 12) {
        Image(systemName: icon).frame(width: 22).foregroundStyle(Color.authSecondary(dark))
          .accessibilityHidden(true)
        field().accessibilityLabel(Text(title)).accessibilityIdentifier(title)
      }.padding(.horizontal, 16).frame(minHeight: 54).background(
        Color.vaultPaper(scheme), in: RoundedRectangle(cornerRadius: 14)
      ).overlay(RoundedRectangle(cornerRadius: 14).stroke(.tint.opacity(0.32)))
    }.padding(.top, 20)
  }
  var entry: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 0) {
        HStack(spacing: 6) {
          Image("Mark").resizable().scaledToFit().frame(width: 98)
          Text("auth").font(.system(size: 26, weight: .black, design: .rounded)).foregroundStyle(
            .tint)
        }.accessibilityElement(children: .ignore).accessibilityLabel("Phooey Auth")
          .padding(.top, 23).padding(.bottom, 30)
        let heading = Text(mode).font(.system(.largeTitle, design: .rounded, weight: .bold))
          .foregroundStyle(ink).accessibilityAddTraits(.isHeader)
        let back = Button(hasProgress ? "Leave setup" : "Back") {
          if hasProgress { leaveSetup = true } else { finishEntry() }
        }.frame(minHeight: 44)
        ViewThatFits(in: .horizontal) {
          HStack(alignment: .firstTextBaseline, spacing: 14) {
            heading.fixedSize()
            Spacer(minLength: 0)
            back.fixedSize()
          }
          VStack(alignment: .leading) {
            back
            heading
          }
        }
        if waiting || newPass {
          Text(newPass ? "Email verified" : "We sent a six-digit code to").foregroundStyle(
            Color.authSecondary(dark)
          ).padding(.top, 12)
          Text(verbatim: email).font(.body.weight(.semibold)).foregroundStyle(ink).padding(.top, 3)
        } else {
          if registering {
            Text("We’ll send a code to verify your email.").foregroundStyle(
              Color.authSecondary(dark)
            ).padding(.top, 8)
          }
          #if DEBUG && targetEnvironment(simulator)
            Text("Local preview. Use an address ending in @example.test.").font(.footnote)
              .foregroundStyle(.secondary).padding(.top, 8)
          #endif
          input("Email", "envelope") {
            TextField(
              "Email", text: $email,
              prompt: Text(verbatim: "name@example.com").foregroundStyle(Color.authSecondary(dark))
            ).textContentType(.username).keyboardType(.emailAddress).autocorrectionDisabled()
              .textInputAutocapitalization(.never).submitLabel(registering ? .send : .next).onSubmit
            { if registering { run(device: false) } else { nextField = "password" } }
          }
        }
        if waiting {
          input("Six-digit code", "number") {
            TextField(
              "Six-digit code", text: $code,
              prompt: Text("6 digits").foregroundStyle(Color.authSecondary(dark))
            ).textContentType(.oneTimeCode).keyboardType(.numberPad).monospacedDigit()
          }
          Text("Use the latest code. It expires in 10 minutes.").font(.subheadline).foregroundStyle(
            Color.authSecondary(dark)
          ).padding(.top, 10)
        } else if !registering || newPass {
          input(newPass ? "New password" : "Password", "lock") {
            SecureField(
              newPass ? "New password" : "Password", text: $password,
              prompt: Text(newPass ? "At least 15 characters" : "Enter your password")
                .foregroundStyle(Color.authSecondary(dark))
            ).textContentType(newPass ? .newPassword : .password).focused(
              $nextField, equals: "password"
            ).submitLabel(newPass ? .next : .go).onSubmit {
              if newPass { nextField = "confirm" } else { run(device: false) }
            }
          }
          if newPass {
            input("Confirm password", "lock") {
              SecureField(
                "Confirm password", text: $confirm,
                prompt: Text("Re-enter your password").foregroundStyle(Color.authSecondary(dark))
              ).textContentType(.newPassword).focused($nextField, equals: "confirm").submitLabel(
                .go
              ).onSubmit { run(device: false) }
            }
            Text("Use at least 15 characters. Save a recovery code after signing in.").font(
              .subheadline
            ).foregroundStyle(Color.authSecondary(dark)).padding(.top, 10)
          }
        }
        if !status.isEmpty {
          Text(status).foregroundStyle(awaitingDelivery ? Color.secondary : Color.red).padding(
            .top, 14)
        }
        if working { ProgressView().frame(maxWidth: .infinity).padding(.top, 12) }
        Button {
          nextField = nil
          run(device: false)
        } label: {
          Text(
            waiting
              ? "Verify email" : newPass ? "Set password" : registering ? "Send code" : "Sign in"
          ).font(.headline).frame(maxWidth: .infinity, minHeight: 54).foregroundStyle(
            Color.vaultCanvas(scheme)
          ).background(.tint, in: RoundedRectangle(cornerRadius: 16))
        }.padding(.top, 24)
        if waiting {
          #if DEBUG && targetEnvironment(simulator)
            if let pin = ticket?.testCode { Text("Local test code " + pin) }
          #endif
          Button("Send another code") {
            code = ""
            run(device: false, resend: true)
          }.frame(maxWidth: .infinity, minHeight: 46).padding(.top, 9)
          Button("Change email") {
            ticket = nil
            mode = "Create account"
            code = ""
            status = ""
          }.frame(maxWidth: .infinity, minHeight: 46)
        } else if !registering {
          Button {
            useRecovery = true
            mode = "Recover account"
            status = ""
            password = ""
          } label: {
            Label("Use recovery code", systemImage: "key").font(.body.weight(.medium)).frame(
              maxWidth: .infinity, minHeight: 48)
          }.padding(.top, 12)
        }
      }.disabled(working).frame(maxWidth: 440).padding(.horizontal, 26).padding(.vertical, 16)
        .frame(maxWidth: .infinity)
    }.background(Color.vaultCanvas(scheme).ignoresSafeArea()).scrollDismissesKeyboard(
      .interactively
    )
    .onChange(of: scene) { _, v in
      if v == .background {
        password = ""
        confirm = ""
        code = ""
        recovery = ""
        nextField = nil
      }
    }
    .alert("Leave account setup?", isPresented: $leaveSetup) {
      Button("Keep setting up", role: .cancel) {}
      Button("Leave setup", role: .destructive) { finishEntry() }
    } message: {
      Text("You’ll need to request a new email code if you start again.")
    }
  }
  var onExit: (() -> Void)? = nil
  private func finishEntry() {
    if let onExit { onExit() } else { dismiss() }
  }
  @ViewBuilder var body: some View {
    if change == nil && local == nil && repaired == nil && !useRecovery
      && mode != "Recover account"
    {
      entry
    } else {
      accountAccess.onChange(of: scene) { _, value in
        if value == .background {
          password = ""
          confirm = ""
          recovery = ""
          code = ""
        }
      }
    }
  }
  var accountAccess: some View {
    NavigationStack {
      Form {
        Group {
          if change != nil {
            interrupted
          } else {
            if let p = repaired ?? local, !useRecovery {
              Section {
                Text(p.name)
                if p.needsVerification && mode == "Unlock" {
                  Button("Use " + DeviceUnlock.method.name, systemImage: DeviceUnlock.method.icon) {
                    run(device: true)
                  }
                }
                if !model.hasSession(p) {
                  Text(
                    mode == "Unlock"
                      ? "This copy is signed out. You can still open it offline."
                      : "Sign in to sync changes saved on this device."
                  )
                  .font(.footnote).foregroundStyle(.secondary)
                }
              }
            } else if mode == "Recover account" {
              if let local { Text(local.name).font(.headline) }
              if pendingReset {
                Text("Enter the new password you chose before the reset was interrupted.")
                Button("Cancel pending reset") {
                  Task {
                    working = true
                    defer { working = false }
                    do {
                      if let r = try ResetJournal.read() {
                        try r.checkProfile(local)
                        status = try await r.cancel()
                      }
                      pendingReset = ResetJournal.pending
                      useRecovery = false
                      mode = local == nil ? "Sign in" : "Unlock"
                      password = ""
                      confirm = ""
                      recovery = ""
                    } catch { status = error.localizedDescription }
                  }
                }
              } else {
                Section {
                  RecoveryInput(model: model, value: $recovery, title: "Recovery code")
                } footer: {
                  Text(
                    "Resetting your password uses this code once and signs out your other devices."
                  )
                }
              }
            }
            Section {
              if isNew {
                SecureField("New password", text: $password)
                  .textContentType(.newPassword)
                SecureField("Confirm password", text: $confirm)
                  .textContentType(.newPassword)
                  .submitLabel(.go).onSubmit { run(device: false) }
              } else {
                SecureField("Password", text: $password).textContentType(.password)
                  .submitLabel(.go).onSubmit { run(device: false) }
              }
            } footer: {
              if isNew {
                Text("Use at least 15 characters. Save a recovery code after signing in.")
              }
            }
            if !status.isEmpty {
              Text(status).foregroundStyle(awaitingDelivery ? Color.secondary : Color.red)
            }
            if working {
              ProgressView()
            } else {
              Button(mode == "Unlock" ? "Unlock with password" : mode) { run(device: false) }
            }
            if let local, !useRecovery,
              !model.hasSession(local) || mode == "Sign in to sync" || !status.isEmpty
            {
              if mode == "Unlock", model.hasSession(local) {
                Text("Changed your password elsewhere? Sign in to get the latest cloud copy.")
                  .font(.footnote).foregroundStyle(.secondary)
              }
              Button(mode == "Unlock" ? "Sign in to sync" : "Open offline copy") {
                mode = mode == "Unlock" ? "Sign in to sync" : "Unlock"
                status = ""
              }
            }
            if mode == "Sign in" || mode == "Unlock" || mode == "Sign in to sync" {
              Button("Use recovery code") {
                useRecovery = true
                mode = "Recover account"
                status = ""
                password = ""
              }
            }
          }
        }.listRowBackground(Color.vaultPaper(scheme))
      }.scrollContentBackground(.hidden).background(Color.vaultCanvas(scheme))
        .id(mode).navigationTitle(change == nil ? mode : "Password change").disabled(working)
        .task {
          if let local {
            do {
              if let saved = try ResetJournal.read(passwordFor: local.name) {
                change = saved
                work(saved)
              }
            } catch { status = error.localizedDescription }
          }
        }
        .toolbar { Button("Cancel") { finishEntry() }.disabled(working) }
        .interactiveDismissDisabled()
    }
  }
  var isNew: Bool { mode == "Set password" || mode == "Recover account" }
  func run(device: Bool, resend: Bool = false) {
    guard !working else { return }
    let token = model.generation
    status = ""
    awaitingDelivery = false
    working = true
    let local = repaired ?? self.local
    let address = local?.name ?? email.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    Task {
      defer { working = false }
      do {
        if isNew && !(mode == "Recover account" && pendingReset) {
          try NewPasswordPolicy.check(password, confirmation: confirm)
        } else if isNew && !password.utf8.elementsEqual(confirm.utf8) {
          throw VaultFailure("Enter the same password twice.")
        }
        if mode != "Recover account" && local == nil {
          let raw = email.trimmingCharacters(in: .whitespacesAndNewlines)
          let parts = address.components(separatedBy: "@")
          guard raw.utf8.allSatisfy({ $0 >= 33 && $0 <= 126 }), address.utf8.count <= 254,
            parts.count == 2,
            parts[0].utf8.count <= 64,
            parts[0].wholeMatch(of: /[-a-z0-9+_]+(?:\.[-a-z0-9+_]+)*/) != nil,
            (try? Entry.host(parts[1])) != nil
          else { throw VaultFailure("Enter a valid email address.") }
          email = address
        }
        if mode == "Sign in" || mode == "Unlock" || mode == "Sign in to sync",
          let saved = try ResetJournal.read(
            passwordFor: useRecovery ? address : local?.name ?? address)
        {
          password = ""
          change = saved
          status = "Check the status of your previous change."
          return
        }
        if let local, mode == "Unlock" {
          let entered = password
          password = ""
          try await model.unlockCloud(local, password: device ? nil : entered)
          finishEntry()
          return
        }
        if mode == "Sign in" && password.isEmpty { throw VaultFailure("Enter your password.") }
        let cloud: CloudClient
        switch resend ? "Create account" : mode {
        case "Create account":
          ticket = try await CloudClient.call(.sendVerification, ["email": address])
          mode = "Verify email"
          return
        case "Verify email":
          guard code.wholeMatch(of: /[0-9]{6}/) != nil else {
            throw VaultFailure("Enter all six digits from the email.")
          }
          guard let handle = ticket?.handle else { throw cloudError }
          verified = try await CloudClient.call(
            .verifyEmail, ["email": address, "handle": handle, "code": code])
          code = ""
          if verified?.existing == true {
            ticket = nil
            status = "This email already has an account. Sign in with your password."
            mode = "Sign in"
          } else {
            mode = "Set password"
          }
          return
        case "Set password":
          guard let verified else { throw cloudError }
          cloud = try await CloudClient.signup(
            email: address, password: password, verified: verified)
        case "Recover account":
          cloud = try await CloudClient.recover(recovery, password: password, profile: local)
        default: cloud = try await CloudClient.login(email: address, password: password)
        }
        guard token == model.generation else { return }
        if let local, !cloud.access.matches(local) { throw CloudClient.wrongProfile }
        try model.accept(cloud)
        if mode == "Recover account" {
          recovery = ""
          model.offerDeviceAccess(
            after:
              "Recovery complete. Your code was used. Create a replacement in Account security.")
        } else {
          model.offerAccess = model.active?.needsVerification == false
        }
        finishEntry()
      } catch let retry as DeviceRetry {
        guard token == model.generation else { return }
        model.load()
        if retry.removed { repaired = retry.profile }
        status = retry.localizedDescription
      } catch {
        pendingReset = ResetJournal.pending
        awaitingDelivery = (error as? ServerError)?.status == 425
        if mode == "Verify email", let e = error as? ServerError, e.status == 401 {
          status = "Check the six digits. If the code has expired, send another one."
        } else {
          status = error.localizedDescription
        }
      }
    }
  }
}

extension VaultModel {
  func deviceVerification(_ profile: Profile, enabled: Bool) async throws {
    guard profile == active, !devicePrompt, !securityBusy, profile.needsVerification != enabled,
      !enabled || profile.cloudOwner == nil || passwordVerified
    else { throw Store.failure }
    devicePrompt = true
    let token = generation
    defer { if token == generation { devicePrompt = false } }
    try await Store.verify(profile)
    guard generation == token, profile == active, !securityBusy, !Task.isCancelled else {
      throw Store.failure
    }
    if profile.cloudOwner != nil {
      guard let c = cloud, profile.cloudOwner == c.snapshot.owner else { throw Store.failure }
      do {
        active =
          try enabled ? CloudCache.remember(profile, key: c.mainKey) : CloudCache.disable(profile)
      } catch {
        load()
        if !profiles.contains(profile) {
          close()
          self.error = "Device access changed. Reopen this profile with your password."
        }
        throw error
      }
      load()
    } else {
      var next = profile
      next.needsVerification = enabled
      if enabled { next.reopenOnReturn = nil }
      try update(entries, profile: next)
    }
  }
  func signOutCloud() {
    guard let profile = active, let access = cloud?.access else { return }
    let ticket = PendingLogout(access)
    var cleaned = true
    do { try ticket?.enqueue() } catch { cleaned = false }
    if !CloudClient.clear(profile) { cleaned = false }
    do {
      _ = try CloudCache.disable(profile)
    } catch { cleaned = false }
    close()
    load()
    let token = generation
    let persisted = cleaned
    Task {
      var confirmed = false
      do {
        if let ticket {
          try await ticket.send()
        } else if !access.session.isEmpty {
          _ = try await CloudClient.call(.signOut, access: access)
        }
        confirmed = true
      } catch {}
      guard token == generation else { return }
      if !persisted {
        error =
          "Locked. Couldn’t verify all local cleanup. Check your device access and signed-in sessions."
      } else if !confirmed {
        error =
          ticket == nil
          ? "Locked locally. Check your cloud sessions when online."
          : "Locked. Your encrypted copy remains on this device. Cloud sign-out will retry when you reconnect."
      } else {
        error = "Signed out. Your encrypted copy remains on this device."
      }
    }
  }
  func accept(_ value: CloudClient) throws {
    guard value.access.owner == value.snapshot.owner else { throw cloudError }
    let existing = profiles.first { $0.cloudOwner == value.snapshot.owner }
    var p = existing ?? Profile(name: value.access.email, cloudOwner: value.snapshot.owner)
    if let saved = existing {
      let cache = try CloudCache.load(saved)
      guard value.access.matches(saved),
        value.snapshot.follows(cache.remote, allowRotation: true),
        value.snapshot.meets(saved.newerVault)
      else { throw cloudError }
      let existing: Profile
      if saved.newerVault == nil
        && (saved.offerReenrollment == true
          || (saved.needsVerification && saved.deviceBinding == nil))
      {
        existing = try CloudCache.disable(saved)
        p = existing
        load()
      } else {
        existing = saved
      }
      if cache.pending != nil {
        if cache.remote.epoch != value.snapshot.epoch {
          try preservePrevious(existing, verified: value)
          return
        }
        guard existing.newerVault == nil else { throw cloudError }
        let rows = try cache.rows(value.mainKey)
        try CloudClient.store(value.access, for: existing)
        close()
        cloud = CloudClient(
          access: value.access, snapshot: cache.remote, mainKey: value.mainKey, entries: rows)
        entries = rows
        active = p
        passwordVerified = true
        load()
        sync()
        return
      }
      if cache.remote.epoch != value.snapshot.epoch {
        try CloudCache.forget(p)
        p.needsVerification = false
        p.deviceBinding = nil
      }
    }
    try CloudClient.store(value.access, for: p)
    p = try CloudCache.commit(
      p, remote: value.snapshot, pending: nil, rows: value.entries, creating: existing == nil)
    close()
    cloud = value
    passwordVerified = true
    active = p
    entries = value.entries
    syncLabel = "Synced"
    load()
    reconcile()
  }
  func unlockCloud(_ p: Profile, password: String?) async throws {
    let token = generation
    guard p.newerVault == nil else { throw cloudError }
    let (key, rows) = try await CloudCache.unlock(p, password: password)
    guard token == generation else { throw cloudError }
    let shouldOffer =
      password != nil
      && (p.offerReenrollment == true || (p.needsVerification && p.deviceBinding == nil))
    let p = try shouldOffer ? CloudCache.disable(p) : p
    let cache = try CloudCache.load(p)
    let access =
      (try? CloudClient.stored(p))
      ?? CloudAccess(route: "", session: "", token: "", csrf: "", email: p.name, until: 0)
    close()
    cloud = CloudClient(access: access, snapshot: cache.remote, mainKey: key, entries: rows)
    passwordVerified = password != nil
    entries = rows
    active = p
    if shouldOffer {
      load()
      offerAccess = true
    }
    syncLabel = "Checking sync"
    reconcile()
    sync()
  }
  func sync(immediate: Bool = false) {
    guard cloud != nil, let profile = active, !syncing, !securityBusy, syncLabel != "Review changes"
    else { return }
    guard Date() >= holdUntil, immediate || Date() >= nextRetry else { return }
    let token = generation
    retryTask?.cancel()
    retryTask = nil
    syncing = true
    Task {
      defer { if token == generation { syncing = false } }
      do {
        while token == generation, let p = active, p.id == profile.id, let c = cloud {
          let cache = try CloudCache.load(p)
          if cache.conflict == true {
            syncLabel = "Review changes"
            return
          }
          guard c.access.until > Date.now.timeIntervalSince1970 * 1000 else {
            syncLabel = cache.pending == nil ? "Sign in to sync" : "Pending · Sign in to sync"
            return
          }
          if let deadline = try Registry.access({ try $0.syncAfter(p.id) }), deadline > Date() {
            holdUntil = deadline
            nextRetry = deadline
            syncLabel = cache.pending == nil ? "Sync paused" : "Pending sync"
            armRetry(token)
            return
          }
          if let submitted = cache.pending {
            let ack = try await c.submit(submitted)
            guard token == generation, let current = active, current.id == p.id else { return }
            let live = try CloudCache.load(current)
            let promoted = try live.acknowledging(submitted, ack)
            // The local copy may have advanced while the first response was in transit.
            // Persist the receipt and successor under the latest local revision.
            let updated = try CloudCache.commit(
              current, remote: ack, pending: promoted, rows: entries)
            active = updated
            cloud?.snapshot = ack
            load()
            reconcile()
            resetRetry()
            if promoted != nil {
              syncLabel = "Pending sync"
              continue
            }
            syncLabel = "Synced"
            return
          }
          let remote = try await CloudClient.call(.readVault, access: c.access, known: c.snapshot)
          guard token == generation else { return }
          if active != p { continue }
          if remote.unchanged == true {
            resetRetry()
            syncLabel = "Synced"
            return
          }
          guard let snapshot = remote.snapshot else { throw cloudError }
          guard snapshot.follows(c.snapshot), snapshot.version > c.snapshot.version,
            try CloudCache.load(p).pending == nil
          else { throw cloudError }
          let rows = try snapshot.decrypt(c.mainKey).map { entry in
            var row = entry
            if let old = entries.first(where: { $0.id == row.id }), old.domains == row.domains {
              row.binding = old.binding
            }
            return row
          }
          active = try CloudCache.commit(p, remote: snapshot, pending: nil, rows: rows)
          entries = rows
          cloud?.snapshot = snapshot
          cloud?.entries = rows
          syncLabel = "Synced"
          resetRetry()
          load()
          reconcile()
          return
        }
      } catch {
        guard token == generation, let current = active, current.id == profile.id else { return }
        let server = error as? ServerError
        if server?.status == 401 || server?.status == 403 {
          CloudClient.clear(current)
          close()
          load()
          self.error = "Your cloud session ended. Sign in again."
          return
        }
        let saved = try? CloudCache.load(current)
        if server?.status == 409 || server?.status == 412, let saved, saved.pending != nil {
          syncLabel = "Review changes"
          do {
            active = try CloudCache.commit(
              current, remote: saved.remote, pending: saved.pending, rows: entries,
              successor: saved.successor, conflict: true)
            load()
            reconcile()
          } catch { self.error = "Your edits were retained. Reopen the profile to review changes." }
          return
        }
        if error is URLError || server?.status == 429 || (server?.status ?? 0) >= 500 {
          syncLabel =
            saved?.pending == nil
            ? (server?.status == 429 ? "Sync paused" : "Offline") : "Pending sync"
          scheduleRetry(after: server?.retryAfter ?? 0, token: token)
        } else {
          syncLabel = "Sign in to sync"
          self.error = "Couldn’t verify the update. Reopen this profile before syncing."
        }
      }
    }
  }
  func resetRetry() {
    retryTask?.cancel()
    retryTask = nil
    failures = 0
    nextRetry = .distantPast
    holdUntil = .distantPast
  }
  func scheduleRetry(after seconds: Double, token: UUID) {
    failures = min(failures + 1, 7)
    let delay = max(seconds, min(90, pow(2, Double(failures))) * Double.random(in: 0.65...1))
    let now = Date()
    holdUntil = now.addingTimeInterval(seconds)
    if seconds > 0, let p = active {
      do {
        holdUntil = try Registry.access(write: true) { try $0.deferSync(p, until: holdUntil) }
      } catch {
        self.error = "Couldn’t save the retry time. Keep this profile open to retry automatically."
      }
    }
    nextRetry = max(holdUntil, now.addingTimeInterval(delay))
    armRetry(token)
  }
  func armRetry(_ token: UUID) {
    retryTask?.cancel()
    let delay = min(3600, max(0, nextRetry.timeIntervalSinceNow))
    retryTask = Task { [weak self] in
      try? await Task.sleep(for: .seconds(delay + 0.05))
      guard !Task.isCancelled, let self, token == self.generation else { return }
      if self.nextRetry > Date() { self.armRetry(token) }
      else { self.sync(immediate: true) }
    }
  }
  func saveCloud(_ p: Profile, _ rows: [Entry]) throws {
    guard var client = cloud, !securityBusy, syncLabel != "Review changes" else {
      throw VaultFailure("Review changes before editing.")
    }
    let cache = try CloudCache.load(p)
    guard cache.conflict != true else { throw VaultFailure("Review changes before editing.") }
    if let submitted = cache.pending {
      client.snapshot = try CloudCache.snapshot(submitted)
    }
    let proposal = try client.write(rows)
    active = try CloudCache.commit(
      p, remote: cache.remote, pending: cache.pending ?? proposal, rows: rows,
      successor: cache.pending == nil ? nil : proposal)
    entries = rows
    cloud?.entries = rows
    load()
    reconcile()
    syncLabel = "Pending sync"
    sync(immediate: true)
  }
  func preferences(_ profile: Profile) throws {
    guard active?.id == profile.id else { throw cloudError }
    let next = try CloudCache.load(active!)
    active = try CloudCache.commit(
      profile, remote: next.remote, pending: next.pending, rows: entries, successor: next.successor,
      conflict: next.conflict == true)
    load()
    reconcile()
  }
}
struct CloudSecurity: View {
  @Environment(\.colorScheme) private var scheme
  private var paper: Color { Color.vaultPaper(scheme) }
  @ObservedObject var model: VaultModel
  @State private var owner = UUID()
  @State private var exportGeneration: UUID?
  @State var code = ""
  @State private var hasActiveCode = false
  @State private var prepared = false
  @State private var showActivation = false
  @State private var revealing = false
  @State private var statusQuery = UUID()
  @State private var exportName = "phooey-recovery"
  @State var exporting = false
  @State var saved = false
  @State var confirmation = ""
  @State var password = ""
  @State var again = ""
  @State var current = ""
  @State var devices = [CloudResponse.Device]()
  @State var note = ""
  @State var recoveryStatus = "Checking recovery…"
  @State var verifyPassword = ""
  @State var needsPassword = false
  func verified(_ client: CloudClient) async throws {
    let token = model.generation
    let info = try await CloudClient.call(.session, access: client.access)
    guard !Task.isCancelled, token == model.generation else { throw cloudError }
    if (info.freshUntil ?? 0) < Date().timeIntervalSince1970 * 1000 + 5000 {
      needsPassword = true
      guard !verifyPassword.isEmpty else {
        throw VaultFailure("Enter your cloud password, then try again.")
      }
      let entered = verifyPassword
      verifyPassword = ""
      _ = try await client.reauthenticate(entered)
      guard !Task.isCancelled, token == model.generation else { throw cloudError }
    }
    needsPassword = false
    verifyPassword = ""
  }
  @State var busy = false
  @Environment(\.dismiss) var dismiss
  func handleRejection(_ error: Error, client: CloudClient) -> Bool {
    guard (error as? ServerError)?.status == 401, let current = model.cloud,
      current.access.session == client.access.session, let profile = model.active,
      client.access.matches(profile)
    else { return false }
    CloudClient.clear(profile)
    model.close()
    model.load()
    model.error = "Your cloud session ended. Sign in again."
    return true
  }
  func task(_ body: @escaping (CloudClient) async throws -> Void) {
    guard let client = model.cloud, !busy, !model.securityBusy else { return }
    guard !model.syncing else {
      note = "Checking sync. Try again in a moment."
      return
    }
    let token = model.generation
    busy = true
    note = ""
    model.startSecurity(owner: owner) {
      defer { if !Task.isCancelled && model.generation == token { busy = false } }
      guard model.generation == token else { return }
      do { try await body(client) } catch {
        if !Task.isCancelled && model.generation == token && !handleRejection(error, client: client)
        {
          note = error.localizedDescription
        }
      }
    }
  }
  private func activate(_ candidate: String) {
    task { client in
      guard let p = model.active, try CloudCache.load(p).pending == nil else {
        throw VaultFailure("Sync edits before activating recovery.")
      }
      let parsed = try CloudClient.RecoveryCode.parse(candidate)
      guard parsed.route == client.access.route,
        parsed.owner == nil || parsed.owner == client.snapshot.owner.lowercased()
      else { throw CloudClient.wrongProfile }
      try await verified(client)
      do {
        try await client.activate(candidate)
      } catch let e as ServerError where e.status == 409 {
        throw VaultFailure("Check for newer changes. Only the most recently prepared code can be activated.")
      } catch is URLError {
        throw VaultFailure("Couldn’t confirm activation. Check your connection and try again.")
      }
      try Task.checkCancellation()
      statusQuery = UUID()
      hasActiveCode = true
      prepared = false
      showActivation = false
      revealing = false
      confirmation = ""
      saved = false
      code = ""
      exportGeneration = nil
      recoveryStatus = "Recovery code active."
    }
  }
  private func createCode() {
    task { client in
      guard let profile = model.active, try CloudCache.load(profile).pending == nil else {
        throw VaultFailure("Sync edits before preparing recovery.")
      }
      try await verified(client)
      let result = try await client.prepare()
      try Task.checkCancellation()
      statusQuery = UUID()
      exportGeneration = model.generation
      confirmation = ""
      code = result.0
      saved = false
      revealing = false
      prepared = true
      recoveryStatus = "Save this file before activating your code."
      exportName = "phooey-recovery-" + String(UUID().uuidString.prefix(8))
      #if DEBUG && targetEnvironment(simulator)
        if CommandLine.arguments.contains("-test-worker"),
          let run = ProcessInfo.processInfo.environment["PA_RECOVERY_FILE"],
          let id = UUID(uuidString: run)
        { exportName = "phooey-recovery-" + id.uuidString }
      #endif
      exporting = true
    }
  }
  private var recoverySection: some View {
    Section {
      Label(recoveryStatus, systemImage: hasActiveCode ? "checkmark.shield" : "shield")
        .fixedSize(horizontal: false, vertical: true)
      if needsPassword {
        SecureField("Cloud password", text: $verifyPassword).textContentType(.password)
      }
      if code.isEmpty {
        DisclosureGroup("Activate a saved code", isExpanded: $showActivation) {
          RecoveryInput(model: model, value: $confirmation, title: "Paste the saved code")
          Button("Activate code") { activate(confirmation) }
            .disabled(confirmation.isEmpty)
        }
        .onChange(of: showActivation) { _, open in if !open { confirmation = "" } }
        Button("Create recovery code", action: createCode)
      } else {
        if saved {
          Button("Activate recovery code") { activate(code) }
        }
        Button(saved ? "Save another copy" : "Save to Files", systemImage: "square.and.arrow.down") {
          exporting = true
        }
        DisclosureGroup("Show code", isExpanded: $revealing) {
          Text(verbatim: code).font(.system(.footnote, design: .monospaced))
            .textSelection(.enabled).privacySensitive()
        }
      }
    } header: {
      Text("Recovery")
    } footer: {
      if prepared && code.isEmpty {
        Text("Use your most recent file. Creating a new code cancels the one waiting for activation.")
      } else if hasActiveCode && !code.isEmpty {
        Text("Your current code still works. Activating this one replaces it. Keep the file private and separate from email.")
      } else {
        Text("An active code can reset your password once. Keep the file private and separate from email.")
      }
    }
  }
  var body: some View {
    Form {
      if busy { ProgressView().listRowBackground(paper) }
      if !note.isEmpty { Text(note).listRowBackground(paper) }
      if let c = model.cloud {
        Text(verbatim: c.access.email).font(.headline).listRowBackground(paper)
      }
      recoverySection.listRowBackground(paper)
      Section {
        SecureField("Current password", text: $current).textContentType(.password)
        SecureField("New password", text: $password).textContentType(.newPassword)
        SecureField("Confirm password", text: $again).textContentType(.newPassword)
        Button("Change password") {
          task { c in
            try NewPasswordPolicy.check(password, confirmation: again)
            guard let p = model.active,
              try CloudCache.load(p).pending == nil
            else {
              throw VaultFailure(
                "Sync first and enter matching passwords of 15 or more characters.")
            }
            let token = model.generation
            let revision = try await c.reauthenticate(current)
            guard !Task.isCancelled, token == model.generation else { return }
            let record = try await c.stagePassword(password: password, revision: revision)
            guard !Task.isCancelled, token == model.generation, model.active == p,
              try CloudCache.load(p).pending == nil
            else { throw cloudError }
            try record.save()
            do {
              let next = try await record.finishPassword(password, access: c.access)
              try Task.checkCancellation()
              guard token == model.generation else { return }
              try model.accept(next)
              try? record.clear()
            } catch {
              if token == model.generation {
                model.close()
                model.error = "Password change interrupted. Open this profile to check its status."
              }
              return
            }
            model.offerDeviceAccess(after: "Password changed. Create a new recovery code in Account security.")
            dismiss()
          }
        }
      } header: {
        Text("Password")
      } footer: {
        Text("Changing passwords signs out other sessions and invalidates your recovery code.")
      }.listRowBackground(paper)
      Section("Sessions") {
        Button("Show signed-in devices") {
          task { c in
            let rows = try await CloudClient.call(.sessions, access: c.access).sessions ?? []
            try Task.checkCancellation()
            devices = rows
          }
        }
        ForEach(devices) { d in
          let me = d.id == model.cloud?.access.session
          HStack {
            VStack(alignment: .leading) {
              Text(me ? "This device" : d.kind == "web" ? "Browser" : "Apple device")
              Text(Date(timeIntervalSince1970: d.created / 1000), style: .relative).font(.caption)
            }
            Spacer()
            if !me {
              Button("Sign out") {
                task { c in
                  _ = try await CloudClient.call(.revokeSession, ["id": d.id], access: c.access)
                  try Task.checkCancellation()
                  devices.removeAll { $0.id == d.id }
                }
              }
            }
          }
        }
        Button("Sign out of cloud") { model.signOutCloud() }
      }.listRowBackground(paper)
    }.scrollContentBackground(.hidden).background(Color.vaultCanvas(scheme))
      .disabled(busy).navigationTitle("Account security")
      .task {
        guard let c = model.cloud else { return }
        let query = statusQuery
        do {
          let info = try await CloudClient.call(.security, access: c.access)
          guard !Task.isCancelled, model.cloud?.access.session == c.access.session,
            query == statusQuery, code.isEmpty else { return }
          needsPassword = (info.freshUntil ?? 0) < Date().timeIntervalSince1970 * 1000 + 5000
          hasActiveCode = info.recovery == true
          prepared = info.prepared == true
          if prepared {
            recoveryStatus = hasActiveCode
              ? "Your current code works. A replacement is waiting for activation."
              : "A code is waiting for activation."
            showActivation = true
          } else {
            recoveryStatus = hasActiveCode ? "Recovery code active." : "No active recovery code"
          }
        } catch {
          guard !Task.isCancelled, query == statusQuery, code.isEmpty,
            !handleRejection(error, client: c) else { return }
          recoveryStatus = "Sign in online to manage recovery."
        }
      }
      .onDisappear {
        model.cancelSecurity(owner: owner)
        busy = false
        verifyPassword = ""
        current = ""
        password = ""
        again = ""
        confirmation = ""
        devices = []
        if !exporting {
          code = ""
          revealing = false
          saved = false
          exportGeneration = nil
        }
      }
      .fileExporter(
        isPresented: $exporting,
        document: code.isEmpty ? nil : VaultDocument(CloudClient.RecoveryCode.document(code)),
        contentTypes: [.plainText], defaultFilename: exportName,
        onCompletion: { result in
          guard exportGeneration == model.generation, !code.isEmpty else { return }
          if case .success = result {
            saved = true
            note = ""
            recoveryStatus = "File saved. Activate the code to finish setup."
          } else {
            note = "Couldn’t save the file. Try Save to Files again."
          }
        },
        onCancellation: {
          guard exportGeneration == model.generation, !code.isEmpty else { return }
          if !saved { recoveryStatus = "File not saved. Save it before activating." }
        }
      )
  }
}

// Binding identifiers are local AutoFill permissions, never cloud conflict data.
struct Reconciliation {
  struct Choice: Identifiable {
    let id: UUID
    let local, remote: Entry?
  }
  let latest: CloudSnapshot
  var resolved = [Entry]()
  var choices = [Choice]()
  init(client: CloudClient, latest: CloudSnapshot) throws {
    self.latest = latest
    guard latest.follows(client.snapshot), latest.version > client.snapshot.version
    else { throw cloudError }
    func index(_ rows: [Entry]) -> [UUID: Entry] {
      Dictionary(uniqueKeysWithValues: rows.map { ($0.id, $0) })
    }
    func equal(_ lhs: Entry?, _ rhs: Entry?) -> Bool {
      guard var a = lhs, let b = rhs else { return lhs == rhs }
      a.binding = b.binding
      a.modifiedAt = b.modifiedAt
      return a == b
    }
    let base = try index(client.snapshot.decrypt(client.mainKey))
    let local = index(client.entries)
    let cloud = try index(latest.decrypt(client.mainKey))
    for id in Set(base.keys).union(local.keys).union(cloud.keys).sorted(by: {
      $0.uuidString < $1.uuidString
    }) {
      let mine = local[id]
      let remote = cloud[id]
      if equal(mine, remote) || equal(base[id], remote) {
        if let mine { resolved.append(mine) }
      } else if equal(base[id], mine) {
        if var remote {
          if let mine, mine.domains == remote.domains { remote.binding = mine.binding }
          resolved.append(remote)
        }
      } else {
        choices.append(Choice(id: id, local: mine, remote: remote))
      }
    }
  }

  func selectionComplete(_ picks: [UUID: Int]) -> Bool {
    choices.allSatisfy { pair in
      switch picks[pair.id] {
      case 0, 1: return true
      case 2: return pair.local != nil && pair.remote != nil
      default: return false
      }
    }
  }
  func selected(_ picks: [UUID: Int]) throws -> [Entry] {
    guard selectionComplete(picks) else {
      throw VaultFailure("Choose a version for every conflict.")
    }
    var rows = resolved
    for pair in choices {
      let choice = picks[pair.id]
      if choice != 1, let item = pair.local { rows.append(item) }
      if choice != 0, var item = pair.remote {
        if choice == 2 {
          item.id = UUID()
          item.binding = UUID()
          item.domains = []
        }
        rows.append(item)
      }
    }
    return rows
  }
}
extension VaultModel {
  func merge(_ review: Reconciliation, picks: [UUID: Int], profile: Profile) throws {
    guard active == profile, var c = cloud, !syncing, !securityBusy, c.access.matches(profile),
      review.latest.follows(c.snapshot), review.latest.version > c.snapshot.version,
      try CloudCache.load(profile).conflict == true
    else { throw cloudError }
    let rows = try review.selected(picks)
    c.snapshot = review.latest
    c.entries = rows
    let next = try CloudCache.commit(
      profile, remote: c.snapshot, pending: c.write(rows), rows: rows)
    active = next
    entries = rows
    cloud = c
    load()
    reconcile()
    syncLabel = "Pending sync"
    sync()
  }

  func discardConflict(_ profile: Profile, reviewed: CloudSnapshot) async throws {
    let token = generation
    guard let c = cloud, active == profile, c.access.matches(profile), !syncing, !securityBusy,
      try CloudCache.load(profile).conflict == true,
      let remote = try await CloudClient.call(.readVault, access: c.access).snapshot,
      token == generation, active == profile, !Task.isCancelled,
      reviewed.follows(c.snapshot), reviewed.version > c.snapshot.version, remote.follows(reviewed)
    else { throw cloudError }
    let rows = try remote.decrypt(c.mainKey)
    try Task.checkCancellation()
    _ = try CloudCache.commit(profile, remote: remote, pending: nil, rows: rows)
    close()
    load()
    reconcile()
  }
}
extension Color {
  static func vaultPaper(_ scheme: ColorScheme) -> Color {
    scheme == .dark
      ? Color(red: 0.129, green: 0.145, blue: 0.227) : Color(red: 0.984, green: 0.992, blue: 1)
  }
  static func vaultCanvas(_ scheme: ColorScheme) -> Color {
    scheme == .dark
      ? Color(red: 0.071, green: 0.082, blue: 0.149)
      : Color(red: 0.949, green: 0.965, blue: 0.98)
  }
}
struct ReviewChanges: View {
  @Environment(\.colorScheme) private var scheme
  @ObservedObject var model: VaultModel
  let profile: Profile
  @Environment(\.dismiss) var dismiss
  @State var discarding = false
  @State var exporting = false
  @State var reload: Task<Void, Never>?
  @State var retry = UUID()
  @State var signInRequired = false
  @State var review: Reconciliation?
  @State var picks = [UUID: Int]()
  @State var note = ""
  func version(_ side: String, _ item: Entry?, _ other: Entry?) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(side).font(.caption.weight(.semibold)).foregroundStyle(.tint)
      if let item {
        Text(item.issuer).font(.headline)
        Text(item.label).font(.subheadline).foregroundStyle(Color.authSecondary(scheme == .dark))
        if let other,
          item.algorithm != other.algorithm || item.digits != other.digits
            || item.period != other.period
        {
          Text("\(item.algorithm) · \(item.digits) digits · \(item.period)s").font(.subheadline)
        }
        if item.favorite { Label("Favorite", systemImage: "star.fill").font(.subheadline) }
        if item.domains != (other?.domains ?? []) {
          Text(item.domains.isEmpty ? "No AutoFill domains" : item.domains.joined(separator: ", "))
            .font(.subheadline)
        }
      } else {
        Text("Removed").foregroundStyle(Color.authSecondary(scheme == .dark))
      }
    }.accessibilityElement(children: .combine)
  }
  var body: some View {
    NavigationStack {
      Form {
        Section {
          Button("Export local changes", systemImage: "square.and.arrow.up") { exporting = true }
            .disabled(reload != nil)
        } footer: {
          Text("Both copies changed. Export first to keep a backup of your edits.")
            .foregroundStyle(Color.authSecondary(scheme == .dark))
        }.listRowBackground(Color.vaultPaper(scheme))
        if !note.isEmpty { Text(note) }
        if let review {
          if review.choices.isEmpty {
            Text("These edits affect different accounts. You can combine them in one vault.")
          }
          forEachConflict(review)
          Section {
            Button("Merge and sync") { commit(review) }.disabled(
              !review.selectionComplete(picks) || model.syncing || reload != nil)
            Button("Reload from cloud", role: .destructive) { discarding = true }.disabled(
              reload != nil)
            if reload != nil { ProgressView("Checking cloud copy…") }
          }.listRowBackground(Color.vaultPaper(scheme))
        } else if note.isEmpty {
          ProgressView()
        } else if signInRequired {
          Button("Lock and return to profiles") { model.close() }
        } else {
          Button("Try again") { retry = UUID() }
        }
      }.scrollContentBackground(.hidden).background(Color.vaultCanvas(scheme))
        .navigationTitle("Review changes").navigationBarTitleDisplayMode(.inline)
        .sheet(isPresented: $exporting) { Transfers(model: model) }
        .alert("Discard unsynced changes?", isPresented: $discarding) {
          Button("Discard changes and lock", role: .destructive) { discard() }
          Button("Cancel", role: .cancel) {}
        } message: {
          Text(
            "Export first to keep a copy. Reloading replaces your local edits and locks the vault.")
        }
        .toolbar {
          Button("Cancel") {
            reload?.cancel()
            dismiss()
          }
        }
    }.interactiveDismissDisabled(reload != nil)
      .onDisappear { reload?.cancel() }
      .task(id: retry) {
        let token = model.generation
        note = ""
        do {
          guard let c = model.cloud, c.access.valid else {
            signInRequired = true
            note =
              "Sign in again to compare the cloud copy. You can export your edits here while offline."
            return
          }
          guard let latest = try await CloudClient.call(.readVault, access: c.access).snapshot,
            model.active == profile, token == model.generation, !Task.isCancelled
          else { throw cloudError }
          review = try Reconciliation(client: c, latest: latest)
        } catch {
          guard model.active == profile, token == model.generation, !Task.isCancelled else {
            return
          }
          if let server = error as? ServerError, [401, 403].contains(server.status) {
            CloudClient.clear(profile)
            model.load()
            signInRequired = true
            note = "Your session ended. Return to profiles and sign in again to compare changes."
          } else {
            note = "Can’t check the cloud copy. Your edits are safe on this device."
          }
        }
      }
  }
  func discard() {
    guard let review, reload == nil else { return }
    reload = Task {
      defer { reload = nil }
      do {
        try await model.discardConflict(profile, reviewed: review.latest)
      } catch { note = "Can’t reload. Your edits are still on this device." }
    }
  }
  func forEachConflict(_ review: Reconciliation) -> some View {
    ForEach(review.choices) { choice in
      Section {
        version("This device", choice.local, choice.remote)
        version("Cloud", choice.remote, choice.local)
        if let mine = choice.local, let remote = choice.remote, mine.seed != remote.seed {
          Label("The setup keys differ.", systemImage: "key").foregroundStyle(
            Color.authSecondary(scheme == .dark))
        }
        Picker(
          "Keep",
          selection: Binding(get: { picks[choice.id] ?? -1 }, set: { picks[choice.id] = $0 })
        ) {
          Text("Choose").tag(-1)
          Text("This device").tag(0)
          Text("Cloud").tag(1)
          if choice.local != nil && choice.remote != nil { Text("Both").tag(2) }
        }.accessibilityIdentifier(
          choice.local == nil || choice.remote == nil ? "chooseRemoval" : "chooseEdit")
      } footer: {
        if picks[choice.id] == 2 {
          Text("The extra copy won’t have AutoFill domains.").foregroundStyle(
            Color.authSecondary(scheme == .dark))
        }
      }.listRowBackground(Color.vaultPaper(scheme))
    }
  }
  func commit(_ review: Reconciliation) {
    do {
      try model.merge(review, picks: picks, profile: profile)
      dismiss()
    } catch { note = error.localizedDescription }
  }
}
