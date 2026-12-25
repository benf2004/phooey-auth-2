import AuthenticationServices
import Network
import SwiftUI
import UniformTypeIdentifiers

@main struct Phooey: App {
  var body: some Scene {
    WindowGroup {
      #if DEBUG && targetEnvironment(simulator)
        if CommandLine.arguments.contains("-test-fill-sheet") {
          AutoFillExerciseView()
        } else {
          RootView()
        }
      #else
        RootView()
      #endif
    }
  }
}

@MainActor final class VaultModel: ObservableObject {
  @Published var profiles: [Profile] = []
  @Published var active: Profile? {
    didSet {
      if active?.id != oldValue?.id { startIdleLock() }
    }
  }
  private var idleDeadline: ContinuousClock.Instant?
  private var idleTask: Task<Void, Never>?
  private var returning: (id: UUID, revision: UUID, until: ContinuousClock.Instant)?
  // Keep no entries, keys, query, open sheets or automatic login across background.
  func background() {
    let local = active
    let until = idleDeadline
    let eligible = !demo && cloud == nil && !devicePrompt && !securityBusy
    close()
    if eligible, let p = local, p.canReopen, let until, until > .now {
      returning = (p.id, p.revision, until)
    }
  }
  func resumeLocal(available: Bool, now: ContinuousClock.Instant = .now) {
    let saved = returning
    returning = nil
    guard let saved, available, now < saved.until, active == nil, previous == nil,
      pendingSetup == nil,
      let p = profiles.first(where: { $0.id == saved.id && $0.revision == saved.revision }),
      p.canReopen
    else { return }
    select(p)
  }
  private var idleInterval: Duration {
    #if DEBUG && targetEnvironment(simulator)
      if demo && CommandLine.arguments.contains("-sample-idle") { return .seconds(7) }
    #endif
    return .seconds(300)
  }
  func startIdleLock() {
    idleTask?.cancel()
    idleDeadline = nil
    guard active != nil else { return }
    idleDeadline = .now.advanced(by: idleInterval)
    let token = generation
    idleTask = Task { [weak self] in
      while let deadline = self?.idleDeadline, self?.generation == token {
        do { try await Task.sleep(until: deadline, clock: .continuous) } catch { return }
        guard !Task.isCancelled, let self, self.generation == token else { return }
        if self.lockIfExpired() { return }
      }
    }
  }
  @discardableResult func lockIfExpired(now: ContinuousClock.Instant = .now) -> Bool {
    guard let deadline = idleDeadline, now >= deadline else { return false }
    close()
    return true
  }
  func interacted() {
    guard idleDeadline != nil, !lockIfExpired() else { return }
    idleDeadline = .now.advanced(by: idleInterval)
  }
  @Published var previous: PreviousCopy?
  @Published var entries: [Entry] = []
  @Published var error: String?
  @Published var offerAccess = false
  @Published var accessMessage: String?
  // A completed password change or reset and the enrollment choice share one
  // presentation. Two alerts presented together can hide the recovery advice.
  func offerDeviceAccess(after message: String) {
    guard active?.needsVerification == false else {
      error = message
      return
    }
    accessMessage = message
    offerAccess = true
  }
  @Published var passwordVerified = false
  @Published var devicePrompt = false
  @Published var linkedEntry: Entry?
  @Published var pendingSetup: Entry?
  var setupDeadline = ContinuousClock.now
  func receiveSetup(_ raw: String) {
    pendingSetup = nil
    guard !demo, raw.utf8.count <= 8192, let entry = try? Entry.parse(raw) else {
      error =
        demo ? "Choose a saved profile before opening a setup link." : "Check the TOTP setup link."
      return
    }
    if active != nil {
      linkedEntry = entry
      return
    }
    setupDeadline = ContinuousClock.now.advanced(by: .seconds(120))
    pendingSetup = entry
    let id = entry.id
    Task { [weak self] in
      try? await Task.sleep(for: .seconds(120))
      if self?.pendingSetup?.id == id { self?.pendingSetup = nil }
    }
  }
  func reviewSetup(_ p: Profile) {
    defer { pendingSetup = nil }
    guard let entry = pendingSetup, active == p, !demo, ContinuousClock.now < setupDeadline else {
      return
    }
    linkedEntry = entry
  }
  private var clipboardChange: Int?
  @Published var copied: UUID?
  @Published var cloud: CloudClient?
  @Published var syncLabel = "Checking sync"
  @Published var syncing = false
  private let pathMonitor = NWPathMonitor()
  private var reachable: Bool?
  init() {
    pathMonitor.pathUpdateHandler = { [weak self] path in
      let up = path.status == .satisfied
      Task { @MainActor in
        guard let self else { return }
        if up && self.reachable == false {
          self.sync(immediate: true)
          await PendingLogout.retry()
        }
        self.reachable = up
      }
    }
    pathMonitor.start(queue: DispatchQueue(label: "foo.phooey.auth.network"))
  }
  deinit {
    idleTask?.cancel()
    securityWork?.task.cancel()
    pathMonitor.cancel()
  }
  var retryTask: Task<Void, Never>?
  var failures = 0
  var nextRetry = Date.distantPast
  @Published var holdUntil = Date.distantPast
  // Only the sheet that started a request can dismiss it. A later sheet
  // or another profile must never inherit its result or cleanup callback.
  private var securityWork: (owner: UUID, id: UUID, task: Task<Void, Never>)?
  var securityBusy: Bool { securityWork != nil }
  @discardableResult
  func startSecurity(owner: UUID, _ operation: @escaping @MainActor () async -> Void) -> Task<
    Void, Never
  >? {
    guard securityWork == nil else { return nil }
    let id = UUID()
    let token = generation
    let running = Task { @MainActor in
      defer { if securityWork?.id == id { securityWork = nil } }
      guard generation == token, !Task.isCancelled else { return }
      await operation()
    }
    securityWork = (owner, id, running)
    return running
  }
  func cancelSecurity(owner: UUID? = nil) {
    guard let work = securityWork, owner == nil || owner == work.owner else { return }
    work.task.cancel()
    securityWork = nil
  }
  var generation = UUID()
  var demo = false
  private var deadlines = [UUID: Double]()
  func hasSession(_ p: Profile) -> Bool {
    (deadlines[p.id] ?? 0) > Date.now.timeIntervalSince1970 * 1000
  }
  func load() {
    do {
      let saved = try Store.profiles()
      deadlines = [:]
      for p in saved where p.cloudOwner != nil {
        deadlines[p.id] = (try? CloudClient.stored(p))?.until
      }
      profiles = saved
    } catch { self.error = error.localizedDescription }
  }
  func close() {
    returning = nil
    if clipboardChange == UIPasteboard.general.changeCount { UIPasteboard.general.items = [] }
    clipboardChange = nil
    linkedEntry = nil
    if active != nil || previous != nil { pendingSetup = nil }
    if let access = previous?.verified?.access { releaseTemporary(access) }
    previous = nil
    offerAccess = false
    accessMessage = nil
    passwordVerified = false
    devicePrompt = false
    cloud = nil
    resetRetry()
    cancelSecurity()
    syncLabel = "Checking sync"
    syncing = false
    copied = nil
    generation = UUID()
    entries = []
    active = nil
    demo = false
    error = nil
  }
  func removeProfile(_ p: Profile) throws {
    guard active == p else { throw Store.failure }
    if let access = cloud?.access, let ticket = PendingLogout(access) {
      try ticket.enqueue()
      Task { try? await ticket.send() }
    }
    try Store.remove(p)
    try? CloudCache.forget(p)
    let cleared = CloudClient.clear(p)
    close()
    load()
    reconcile()
    if !cleared { error = "Profile removed. Check your signed-in devices for this session." }
  }
  func select(_ p: Profile) {
    close()
    let token = generation
    Task {
      do {
        if p.needsVerification { try await Store.verify(p) }
        guard generation == token else { return }
        entries = try Store.open(p)
        active = p
        reconcile()
      } catch { if generation == token { self.error = error.localizedDescription } }
    }
  }
  func create(_ name: String) {
    let clean = name.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !clean.isEmpty, clean.count <= 40,
      !profiles.contains(where: { $0.name.lowercased() == clean.lowercased() })
    else {
      error = "Choose a unique name of up to 40 characters."
      return
    }
    do {
      let p = try Store.commit(Profile(name: clean), [], creating: true)
      load()
      select(p)
    } catch { self.error = error.localizedDescription }
  }
  func reconcile() {
    if !demo { SuggestionPublisher.shared.request() }
  }
  func update(_ next: [Entry], profile: Profile? = nil) throws {
    guard let p = profile ?? active, p.id == active?.id else { throw Store.failure }
    if p.cloudOwner != nil {
      try saveCloud(p, next)
      return
    }
    if !demo {
      active = try Store.commit(p, next)
      load()
    }
    entries = next
    if !demo { reconcile() }
  }
  func copy(_ e: Entry) {
    guard active != nil, entries.contains(e), let code = try? e.code() else { return }
    let before = UIPasteboard.general.changeCount
    UIPasteboard.general.setItems(
      [[UTType.plainText.identifier: code]],
      options: [.localOnly: true, .expirationDate: Date().addingTimeInterval(30)])
    guard UIPasteboard.general.changeCount != before, UIPasteboard.general.hasStrings else {
      self.error = "Couldn’t copy this code. Tap the account to try again."
      return
    }
    clipboardChange = UIPasteboard.general.changeCount
    let current = UUID()
    pulse = current
    copied = e.id
    UIAccessibility.post(notification: .announcement, argument: "Code copied")
    Task {
      try? await Task.sleep(for: .milliseconds(1200))
      if pulse == current { copied = nil }
    }
  }
  private var pulse = UUID()
  func sample() {
    pendingSetup = nil
    close()
    demo = true
    active = Profile(name: "Work")
    let names = ["Cloudflare", "Figma", "GitHub", "GitHub", "Google", "Linear", "Notion", "Slack"]
    entries = names.enumerated().map { i, name in
      Entry(
        issuer: name, account: i == 3 ? "studio@work.test" : "maya@work.test",
        seed: "JBSWY3DPEHPK3PX" + String(Array("PQRSTUVW")[i]), period: i == 3 ? 60 : 30,
        favorite: i == 0 || i == 2)
    }
  }
}
struct RootView: View {
  @StateObject var model = VaultModel()
  @StateObject var logos = Logos()
  @Environment(\.scenePhase) var phase
  @Environment(\.colorScheme) var scheme
  private var dark: Bool { scheme == .dark }
  @State var creating = false
  @State var restore = false
  @State var login = false
  @State var mode = "Sign in"
  @State var selected: Profile?
  @State var imported: Profile?
  @State var started = false
  @State var linkParts = [String]()
  @State var signInEmail = ""
  private var localDiagnostic: Bool {
    #if DEBUG && targetEnvironment(simulator)
      CommandLine.arguments.contains(where: { $0.hasPrefix("-test-local-") })
    #else
      false
    #endif
  }
  func startCloud(_ action: String) {
    selected = nil
    signInEmail = ""
    mode = action
    login = true
  }
  private var profileActions: some View {
    Menu {
      Button("Sign in", systemImage: "icloud") { startCloud("Sign in") }
      Button("Create account", systemImage: "person.badge.plus") { startCloud("Create account") }
      Button("Use on this device", systemImage: "iphone") {
        creating = true
      }
      Button("Restore backup", systemImage: "lock.doc") { restore = true }
      #if DEBUG
        Button("Explore sample accounts", systemImage: "rectangle.stack") { model.sample() }
      #endif
    } label: {
      Label("Add profile", systemImage: "plus").font(.headline).frame(
        maxWidth: .infinity, minHeight: 36)
    }.buttonStyle(.bordered).buttonBorderShape(.roundedRectangle(radius: 15))
  }
  private var choices: [Profile] {
    #if DEBUG && targetEnvironment(simulator)
      if CommandLine.arguments.contains("-sample-profiles") { return Self.examples }
    #endif
    return model.profiles
  }
  #if DEBUG && targetEnvironment(simulator)
    private static let examples = [
      Profile(name: "maya@work.test", cloudOwner: UUID().uuidString),
      Profile(name: "Personal"),
      Profile(name: "design-team-london-studio@example.test", cloudOwner: UUID().uuidString),
    ]
  #endif
  private func alternative(
    _ title: String, _ detail: String, _ symbol: String, action: @escaping () -> Void
  ) -> some View {
    Button(action: action) {
      HStack(spacing: 12) {
        Image(systemName: symbol).frame(width: 24).accessibilityHidden(true)
        VStack(alignment: .leading, spacing: 3) {
          Text(title).font(.headline)
          Text(detail).font(.subheadline).foregroundStyle(Color.authSecondary(dark))
        }
        Spacer(minLength: 0)
        Image(systemName: "chevron.right").font(.footnote.bold()).accessibilityHidden(true)
      }.padding(15).multilineTextAlignment(.leading)
    }.accessibilityLabel(Text(title)).accessibilityHint(Text(detail))
  }
  var landing: some View {
    ScrollView {
      VStack(spacing: 20) {
        HStack {
          Image("Mark").resizable().scaledToFit().frame(width: 111)
          Text("auth").font(.system(size: 29, weight: .black, design: .rounded)).foregroundStyle(
            .tint)
          Spacer()
        }.padding(.bottom, 26)
        if model.pendingSetup != nil {
          HStack {
            Text("Open a profile to review your setup link.").font(.subheadline)
            Spacer()
            Button("Dismiss setup link", systemImage: "xmark") { model.pendingSetup = nil }
              .labelStyle(.iconOnly).frame(width: 44, height: 44)
          }
        }
        if choices.isEmpty {
          Image("Symbol").resizable().scaledToFit().frame(width: 100, height: 100)
          Text("Your sign-in codes").font(.title.bold())
          Text("Keep codes on this device or sync them with end-to-end encryption.")
            .foregroundStyle(.secondary).multilineTextAlignment(.center)
        } else {
          Text("Profiles").font(.title.bold()).accessibilityAddTraits(.isHeader).frame(
            maxWidth: .infinity, alignment: .leading)
          VStack(spacing: 10) {
            ForEach(choices) { p in
              Button {
                #if DEBUG && targetEnvironment(simulator)
                  if CommandLine.arguments.contains("-sample-profiles") {
                    model.sample()
                    return
                  }
                #endif
                if p.newerVault != nil {
                  model.close()
                  model.previous = PreviousCopy(profile: p, verified: nil)
                } else if p.lockedBackup != nil {
                  imported = p
                } else if p.cloudOwner == nil {
                  model.select(p)
                } else {
                  selected = p
                  signInEmail = p.name
                  mode = "Unlock"
                  login = true
                }
              } label: {
                ProfileChoice(profile: p, connected: model.hasSession(p), dark: dark)
              }.buttonStyle(.plain)
            }
          }
          profileActions
        }
        if choices.isEmpty {
          VStack(spacing: 12) {
            Button {
              startCloud("Sign in")
            } label: {
              Text("Sign in").foregroundStyle(
                dark ? Color(red: 0.071, green: 0.082, blue: 0.149) : Color.white
              ).font(.headline).frame(maxWidth: .infinity, minHeight: 35)
            }
            .buttonStyle(.borderedProminent).buttonBorderShape(.roundedRectangle(radius: 15))
            Button {
              startCloud("Create account")
            } label: {
              Text("Create account").font(.headline).frame(maxWidth: .infinity, minHeight: 35)
            }
            .buttonStyle(.bordered).buttonBorderShape(.roundedRectangle(radius: 15))
            VStack(spacing: 0) {
              alternative(
                "Use on this device", "Keep codes here without a cloud account.", "iphone"
              ) { creating = true }
              Divider().padding(.leading, 52)
              alternative(
                "Restore backup", "Open an encrypted backup as a separate profile.", "lock.doc"
              ) { restore = true }
            }.background(Color.vaultPaper(scheme), in: RoundedRectangle(cornerRadius: 15))
            #if DEBUG
              Button("Explore sample accounts") { model.sample() }.font(.callout)
            #endif
          }.padding(.top, 10)
        }
      }.frame(maxWidth: 440).padding(.horizontal, 26).padding(.vertical, 16).frame(
        maxWidth: .infinity)
    }.background(
      (dark
        ? Color(red: 0.071, green: 0.082, blue: 0.149)
        : Color(red: 0.949, green: 0.965, blue: 0.98)).ignoresSafeArea())
  }
  var body: some View {
    ZStack {
      if let copy = model.previous {
        PreviousCopyView(model: model, profile: copy.profile).id(copy.profile.revision)
      } else if let p = model.active {
        Codes(model: model, p: p).id(p.id)
      } else if login {
        CloudSignIn(
          model: model, mode: mode, email: signInEmail, local: selected,
          onExit: {
            login = false
            selected = nil
            signInEmail = ""
          }
        ).id(signInEmail)
      } else {
        NavigationStack {
          landing.sheet(item: $imported) { profile in ImportedVault(model: model, profile: profile)
          }
          .sheet(isPresented: $restore) { Transfers(model: model) }
          .sheet(isPresented: $creating) {
            LocalProfileForm(model: model)
          }
        }
      }
    }
    .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
      guard let url = activity.webpageURL, url.scheme == "https", url.host == "auth.phooey.foo",
        url.path == "/sign-in/link", url.port == nil,
        let fragment = url.fragment, fragment.wholeMatch(of: /[a-f0-9]{64}\.[a-f0-9]{64}/) != nil
      else { return }
      linkParts = fragment.components(separatedBy: ".")
    }
    .alert(
      "Continue sign-in?",
      isPresented: Binding(get: { linkParts.count == 2 }, set: { if !$0 { linkParts = [] } })
    ) {
      Button("Use link") {
        let parts = linkParts
        guard parts.count == 2 else { return }
        model.close()
        let token = model.generation
        Task {
          do {
            let response = try await CloudClient.call(
              .selectAccount, ["route": parts[0], "key": parts[1]])
            guard token == model.generation, let address = response.email else { return }
            selected = nil
            signInEmail = address
            mode = "Sign in"
            login = true
          } catch {
            if token == model.generation {
              switch (error as? ServerError)?.status {
              case 425:
                model.error =
                  "Waiting for delivery confirmation. Open the link again in a few seconds."
              case 401, 410: model.error = "Link invalid or expired. Sign in with your password."
              default:
                model.error = "Couldn’t check this link. Try again or sign in with your password."
              }
            }
          }
        }
      }
      Button("Cancel", role: .cancel) {}
    } message: {
      Text("This link selects your account once. You still need your password.")
    }
    .onOpenURL { url in
      guard url.scheme?.lowercased() == "otpauth" else { return }
      model.receiveSetup(url.absoluteString)
    }
    .onChange(of: model.previous?.profile.id) { _, id in
      if id != nil {
        login = false
        selected = nil
        model.pendingSetup = nil
      }
    }
    .onChange(of: login) { _, open in
      if !open && model.active == nil { model.pendingSetup = nil }
    }
    .background(PrivacyCover(model: model).frame(width: 0, height: 0))
    .environmentObject(logos)
    .tint(dark ? Color(red: 0.76, green: 0.77, blue: 1) : Color(red: 0.19, green: 0.36, blue: 0.53))
    .overlay { if phase != .active { Color(uiColor: .systemBackground).ignoresSafeArea() } }
    .onChange(of: phase) { _, v in
      if v == .background {
        SuggestionPublisher.shared.suspend()
        model.pendingSetup = nil
        linkParts = []
        // Keep the unauthenticated flow mounted while retrieving an email code.
        // The child clears entered secrets. Never keep an unlock screen or an open vault.
        if selected != nil || model.active != nil {
          login = false
          selected = nil
          signInEmail = ""
        }
        creating = false
        restore = false
        imported = nil
        model.background()
      }
      if v == .active {
        model.lockIfExpired()
        #if DEBUG && targetEnvironment(simulator)
          // Keep the offline provider fixture out of the host app and OS suggestions.
          if CommandLine.arguments.contains("-test-local-fill")
            || CommandLine.arguments.contains("-test-local-access")
            || CommandLine.arguments.contains("-test-local-capacity")
          {
            return
          }
        #endif
        model.load()
        model.resumeLocal(
          available: UIApplication.shared.isProtectedDataAvailable && linkParts.isEmpty && !login
            && !creating && !restore && imported == nil)
        SuggestionPublisher.shared.resume()
        model.sync()
        if !localDiagnostic { Task { await PendingLogout.retry() } }
      }
    }
    .task {
      guard !started else { return }
      started = true
      if !localDiagnostic {
        if phase == .active { SuggestionPublisher.shared.resume() }
        Task { await PendingLogout.retry() }
      }
      model.load()
      #if DEBUG
        if CommandLine.arguments.contains("-sample") {
          model.sample()
          if CommandLine.arguments.contains("-sample-wide") {
            model.entries[0].digits = 8
            model.entries[0].period = 120
          }
          if CommandLine.arguments.contains("-sample-empty") { model.entries = [] }
          UserDefaults.standard.set(
            CommandLine.arguments.contains("-sample-compact"), forKey: "compact")
        }
        #if targetEnvironment(simulator)
          if let step = CommandLine.arguments.first(where: {
            ["-test-password-stage", "-test-password-commit", "-test-password-reopen"].contains($0)
          }) {
            await passwordRestart(step)
          }
          if CommandLine.arguments.contains("-test-local-scan") {
            model.error = await Task.detached { SetupImage.check() }.value
          } else if CommandLine.arguments.contains("-test-local-capacity") {
            model.error = await Task.detached { AutoFillExercise.capacityDiagnostic() }.value
          } else if CommandLine.arguments.contains("-test-local-access") {
            model.error = await AutoFillExercise().bindingDiagnostic()
          } else if CommandLine.arguments.contains("-test-local-fill") {
            model.error = await AutoFillExercise().diagnostic()
          } else if localDiagnostic {
            await localRestart()
          }
          if CommandLine.arguments.contains("-test-profiles")
            && CommandLine.arguments.contains("-test-worker")
          {
            await profileDiagnostic()
          }
          if CommandLine.arguments.contains("-test-conflicts")
            && CommandLine.arguments.contains("-test-worker")
          {
            await conflictDiagnostic()
          }
          if CommandLine.arguments.contains("-test-storage") { await diagnostic() }
          if let i = CommandLine.arguments.firstIndex(of: "-test-worker"),
            CommandLine.arguments.indices.contains(i + 1),
            let nonce = UUID(uuidString: CommandLine.arguments[i + 1])
          {
            let result = URL.cachesDirectory.appending(path: "pa-test-" + nonce.uuidString)
            try? Data((model.error ?? "No test ran").utf8).write(to: result, options: .atomic)
          }
        #endif
        if CommandLine.arguments.contains("-compact") {
          UserDefaults.standard.set(true, forKey: "compact")
        }
      #endif
      if !localDiagnostic { await logos.start() }
    }
    .alert(
      "Phooey Auth",
      isPresented: Binding(get: { model.error != nil }, set: { _ in model.error = nil })
    ) {
      Button("OK") { model.error = nil }
    } message: {
      Text(model.error ?? "")
    }
  }
}
#if DEBUG && targetEnvironment(simulator)
  extension RootView {
    // These phases run before the harness starts its Worker. Use only the
    // synthetic local profiles tagged with the random ID of this test run.
    func localRestart() async {
      let marker = "phooey-local-diagnostic"
      let defaults = UserDefaults.standard
      let base = "Offline QA "
      let restored = "Restore QA "
      let pass = "Disposable backup password"
      var phase = "create"
      do {
        if CommandLine.arguments.contains("-test-local-create") {
          let tag = String(UUID().uuidString.prefix(16))
          var entry = try Entry.parse(
            "otpauth://totp/Example:demo?secret=JBSWY3DPEHPK3PXP&algorithm=SHA256&digits=8&period=120"
          )
          entry.favorite = true
          entry.domains = ["login.example.test"]
          let p = try Store.commit(Profile(name: base + tag), [], creating: true)
          model.active = p
          try model.update([entry])
          guard let saved = model.active, try Store.open(saved) == [entry] else {
            throw Store.failure
          }
          model.close()
          defaults.set(tag, forKey: marker)
          model.error = "Local profile created without the Worker."
          return
        }
        phase = "reopen"
        guard let tag = defaults.string(forKey: marker), tag.count == 16,
          let original = model.profiles.first(where: {
            $0.name == base + tag && $0.cloudOwner == nil
          })
        else { throw Store.failure }
        let rows = try Store.open(original)
        guard rows.count == 1, let e = rows.first, e.issuer == "Example", e.account == "demo",
          e.favorite, e.domains == ["login.example.test"], e.seed == "JBSWY3DPEHPK3PXP",
          e.digits == 8, e.period == 120, e.algorithm == "SHA256"
        else { throw Store.failure }
        if CommandLine.arguments.contains("-test-local-restore") {
          phase = "copy"
          model.active = original
          model.entries = rows
          let initial = try e.code()
          model.copy(e)
          guard model.copied == e.id, let value = UIPasteboard.general.string,
            try [initial, e.code()].contains(value)
          else { throw Store.failure }
          model.close()
          phase = "export"
          let file = try Portable.package(rows, vault: original.id, password: pass)
          let staged = try Store.stage(file, name: restored + tag)
          let second = try Store.stage(file, name: "Copy QA " + tag)
          guard staged.id != original.id, second.id != staged.id, second.lockedBackup != nil,
            second.lockedBackup == staged.lockedBackup,
            (try? Store.open(staged)) == nil, (try? Store.commit(staged, [])) == nil
          else { throw Store.failure }
          try Store.remove(second)
          model.error = "Local clipboard, export and two independent locked imports passed."
          return
        }
        if CommandLine.arguments.contains("-test-local-unlock") {
          phase = "locked restore"
          guard
            let locked = model.profiles.first(where: {
              $0.name == restored + tag && $0.lockedBackup != nil
            }),
            (try? await Store.convert(locked, password: pass + "wrong") { true }) == nil,
            (try? await Store.convert(locked, password: pass) { false }) == nil,
            try Store.profiles().contains(locked),
            (try? Store.open(locked)) == nil
          else { throw Store.failure }
          let copy = try await Store.convert(locked, password: pass) { true }
          guard copy.id == locked.id, copy.lockedBackup == nil, copy.revision != locked.revision,
            try Store.open(original) == rows,
            (try? Store.readBackup(locked, password: pass)) == nil
          else { throw Store.failure }
          model.error =
            "Wrong password and interrupted unlock left the import locked. Conversion passed."
          return
        }
        phase = "verify both"
        guard CommandLine.arguments.contains("-test-local-reopen"),
          let copy = model.profiles.first(where: {
            $0.name == restored + tag && $0.cloudOwner == nil
          }), copy.id != original.id, !copy.needsVerification, !copy.suggestions
        else { throw Store.failure }
        let duplicate = try Store.open(copy)
        guard duplicate.count == 1, let d = duplicate.first, d.id == e.id, d.favorite,
          d.domains == e.domains, d.binding != e.binding, try d.link == e.link,
          try d.code(at: Date(timeIntervalSince1970: 12345))
            == e.code(at: Date(timeIntervalSince1970: 12345))
        else { throw Store.failure }
        try Store.remove(copy)
        guard try Store.open(original) == rows else { throw Store.failure }
        try Store.remove(original)
        defaults.removeObject(forKey: marker)
        model.load()
        model.error = "Both local profiles survived relaunch and remained independent."
      } catch {
        model.close()
        model.error = "Local test failed at " + phase + ". " + error.localizedDescription
      }
    }
    // Simulator only. Split the test across launches to ensure no secrets,
    // sessions or derived keys are accidentally reused from process memory.
    func passwordRestart(_ step: String) async {
      let marker = "phooey-test-password-profile"
      let defaults = UserDefaults.standard
      let replacement = "Simulator synthetic password 2"
      do {
        if step == "-test-password-stage" {
          // A simulator can terminate before UserDefaults flushes a completed
          // run. Never replace a live profile or its pending password journal.
          if let previous = defaults.string(forKey: marker) {
            guard let old = UUID(uuidString: previous),
              try !Store.profiles().contains(where: { $0.id == old })
            else { throw VaultFailure("An unfinished simulator restart profile is still present.") }
            defaults.removeObject(forKey: marker)
          }
          let email = "restart-" + UUID().uuidString.lowercased() + "@example.test"
          let initial = "Simulator synthetic password 1"
          let ticket = try await CloudClient.call(.sendVerification, ["email": email])
          guard let handle = ticket.handle, let pin = ticket.testCode else { throw cloudError }
          let verified = try await CloudClient.call(
            .verifyEmail, ["email": email, "handle": handle, "code": pin])
          let client = try await CloudClient.signup(
            email: email, password: initial, verified: verified)
          let e = Entry(
            issuer: "Restart", seed: "JBSWY3DPEHPK3PXP", domains: ["login.example.test"])
          let snapshot = try await client.submit(client.write([e]))
          let c = CloudClient(
            access: client.access, snapshot: snapshot, mainKey: client.mainKey, entries: [e])
          let revision = try await c.reauthenticate(initial)
          let change = try await c.stagePassword(password: replacement, revision: revision)
          let profile = try CloudCache.commit(
            Profile(name: email, cloudOwner: snapshot.owner), remote: snapshot, pending: nil,
            rows: [e], creating: true)
          try CloudClient.store(client.access, for: profile)
          try change.save()
          defaults.set(profile.id.uuidString, forKey: marker)
          guard defaults.synchronize() else { throw cloudError }
          model.error = "Password change saved. Ready for restart."
          return
        }
        guard let id = defaults.string(forKey: marker),
          let p = try Store.profiles().first(where: { $0.id.uuidString == id }),
          p.name.hasPrefix("restart-"), p.name.hasSuffix("@example.test"),
          let change = try ResetJournal.read(passwordFor: p.name)
        else { throw cloudError }
        let access = try CloudClient.stored(p)
        let status = try await change.passwordStatus()
        guard status == (step == "-test-password-commit" ? "pending" : "committed") else {
          throw cloudError
        }
        let result = try await change.finishPassword(replacement, access: access)
        guard result.access.session == access.session, result.access.until == access.until,
          result.entries.count == 1,
          result.entries.first?.issuer == "Restart"
        else { throw cloudError }
        if step == "-test-password-commit" {
          model.error = "Password change committed. Ready for restart."
          return
        }
        try model.accept(result)
        guard let saved = model.active else { throw cloudError }
        model.close()
        let (_, rows) = try await CloudCache.unlock(saved, password: replacement)
        guard rows.count == 1, rows.first?.issuer == "Restart" else { throw cloudError }
        try await PendingLogout(access)?.send()
        try change.clear()
        CloudClient.clear(saved)
        try Store.remove(saved)
        defaults.removeObject(forKey: marker)
        guard defaults.synchronize() else { throw cloudError }
        model.load()
        model.error = "Password change passed across three app launches."
      } catch {
        model.error = "Restart check failed at " + step + ". " + error.localizedDescription
      }
    }
    func profileDiagnostic() async {
      var phase = "create two profiles"
      let first = UUID().uuidString.lowercased() + "@example.test"
      let second = UUID().uuidString.lowercased() + "@example.test"
      let password = UUID().uuidString
      let other = UUID().uuidString
      defer {
        for profile in model.profiles where [first, second].contains(profile.name) {
          try? Store.remove(profile)
          CloudClient.clear(profile)
          try? CloudCache.forget(profile)
        }
        model.load()
        model.reconcile()
      }
      func create(_ email: String, _ pw: String) async throws -> CloudClient {
        let ticket = try await CloudClient.call(.sendVerification, ["email": email])
        guard let handle = ticket.handle, let pin = ticket.testCode else { throw cloudError }
        let verified = try await CloudClient.call(
          .verifyEmail, ["email": email, "handle": handle, "code": pin])
        return try await CloudClient.signup(email: email, password: pw, verified: verified)
      }
      func settle() async throws {
        for _ in 0..<100 {
          if !model.syncing { return }
          try await Task.sleep(for: .milliseconds(100))
        }
        throw cloudError
      }
      do {
        let a = try await create(first, password)
        let b = try await create(second, other)
        try model.accept(b)
        let row = Entry(issuer: "Work", seed: "JBSWY3DPEHPK3PXP")
        try model.update([row])
        try await settle()
        guard let work = model.active, let updated = model.cloud, model.syncLabel == "Synced"
        else { throw cloudError }
        let (code, _) = try await updated.prepare()
        try await updated.activate(code)
        model.close()
        try model.accept(a)
        guard var personal = model.active else { throw cloudError }
        phase = "account boundaries"
        guard (try? CloudClient.store(b.access, for: personal)) == nil,
          try CloudClient.stored(personal).session == a.access.session,
          (try? CloudCache.remember(personal, key: b.mainKey)) == nil,
          (try? await CloudCache.unlock(personal, password: other)) == nil
        else { throw cloudError }
        do {
          _ = try await CloudClient.reserve(code, password: password, profile: personal)
          throw cloudError
        } catch let error as VaultFailure where error.message == CloudClient.wrongProfile.message {}
        phase = "sign out"
        personal.suggestions = true
        try model.preferences(personal)
        model.signOutCloud()
        guard model.active == nil, model.entries.isEmpty, !model.hasSession(personal),
          model.hasSession(work), let copy = model.profiles.first(where: { $0.id == personal.id }),
          (try? CloudClient.stored(copy)) == nil
        else { throw cloudError }
        try await model.unlockCloud(copy, password: password)
        try await settle()
        phase = "pending edit"
        let home = Entry(
          issuer: "Home", seed: "JBSWY3DPEHPK3PXQ", favorite: true,
          domains: ["login.example.test"])
        try model.update([home])
        try await settle()
        guard let saved = model.active, try CloudCache.load(saved).pending != nil,
          try Suggestion.all().contains(where: { $0.profile == saved.id }),
          !model.hasSession(saved)
        else { throw cloudError }
        model.close()
        try await model.unlockCloud(work, password: other)
        try await settle()
        guard model.entries == [row], model.syncLabel == "Synced",
          model.cloud?.access.session == b.access.session, try CloudCache.load(work).pending == nil
        else { throw cloudError }
        model.close()
        phase = "resume pending edit"
        try model.accept(try await CloudClient.login(email: first, password: password))
        try await settle()
        guard let current = model.active, current.id == saved.id, model.entries == [home],
          try CloudCache.load(current).pending == nil, model.syncLabel == "Synced"
        else { throw cloudError }
        phase = "remove device copy"
        try model.removeProfile(current)
        guard !model.profiles.contains(where: { $0.id == current.id }),
          !model.hasSession(current), (try? CloudClient.stored(current)) == nil,
          try !Suggestion.all().contains(where: { $0.profile == current.id })
        else { throw cloudError }
        phase = "restore cloud account"
        try model.accept(try await CloudClient.login(email: first, password: password))
        guard let restored = model.active, restored.id != current.id, !restored.suggestions,
          model.entries.count == 1, model.entries.first?.id == home.id,
          model.entries.first?.domains == home.domains, model.entries.first?.favorite == true,
          try CloudClient.stored(work).session == b.access.session,
          try CloudCache.load(work).rows(b.mainKey) == [row]
        else { throw cloudError }
        model.close()
        model.error = "Two cloud profiles, offline changes, removal and re-sign-in passed."
      } catch {
        model.close()
        model.error = "Profile test failed at " + phase + ". " + error.localizedDescription
      }
    }
    func diagnostic() async {
      var phase = "index"
      var cleanup = [Profile]()
      defer {
        for p in cleanup {
          let latest = (try? Store.profiles().first { $0.id == p.id }) ?? p
          try? Store.remove(latest)
          CloudClient.clear(p)
        }
        model.load()
      }
      do {
        let e = try Entry.parse("otpauth://totp/Example:test?secret=JBSWY3DPEHPK3PXP")
        phase = "device"
        let local = try Store.commit(
          Profile(name: "Temporary test " + UUID().uuidString), [e], creating: true)
        cleanup.append(local)
        guard try Store.open(local) == [e] else { throw cloudError }
        phase = "local return guards"
        guard !local.canReopen else { throw cloudError }
        var opt = Profile(name: "Optional return " + UUID().uuidString)
        opt.reopenOnReturn = true
        let auto = try Store.commit(opt, [e], creating: true)
        cleanup.append(auto)
        model.load()
        guard auto.canReopen else { throw cloudError }
        var locked = auto
        locked.needsVerification = true
        var backup = auto
        backup.lockedBackup = UUID()
        var cloud = auto
        cloud.cloudOwner = "user@example.test"
        var stale = auto
        stale.newerVault = .init(epoch: 1, version: 1, publicKey: "")
        guard ![locked, backup, cloud, stale].contains(where: { $0.canReopen }) else {
          throw cloudError
        }
        for reason in ["expired", "unavailable", "changed"] {
          model.active = auto
          model.entries = [e]
          model.background()
          let before = model.generation
          guard model.active == nil, model.entries.isEmpty else { throw cloudError }
          if reason == "changed" {
            _ = try Store.commit(auto, [e])
            model.load()
          }
          model.resumeLocal(
            available: reason != "unavailable",
            now: .now.advanced(by: .seconds(reason == "expired" ? 301 : 0)))
          model.resumeLocal(available: true)
          guard model.generation == before, model.active == nil else { throw cloudError }
        }
        model.close()
        phase = "locked setup link"
        model.receiveSetup(try e.link)
        guard model.pendingSetup != nil, model.linkedEntry == nil else { throw cloudError }
        model.active = local
        model.reviewSetup(local)
        guard model.linkedEntry?.issuer == e.issuer, model.pendingSetup == nil,
          try Store.open(local) == [e]
        else { throw cloudError }
        model.close()
        guard model.linkedEntry == nil else { throw cloudError }
        phase = "signup"
        let email = UUID().uuidString.lowercased() + "@example.test"
        let ticket = try await CloudClient.call(.sendVerification, ["email": email])
        guard let handle = ticket.handle, let pin = ticket.testCode else { throw cloudError }
        let verified = try await CloudClient.call(
          .verifyEmail, ["email": email, "handle": handle, "code": pin])
        let password = UUID().uuidString
        let client = try await CloudClient.signup(
          email: email, password: password, verified: verified)
        phase = "write"
        let snapshot = try await client.submit(client.write([e]))
        phase = "shared"
        let p = try CloudCache.commit(
          Profile(name: email, cloudOwner: snapshot.owner), remote: snapshot, pending: nil,
          rows: [e], creating: true)
        cleanup.append(p)
        try CloudClient.store(client.access, for: p)
        guard try CloudClient.stored(p).session == client.access.session else { throw cloudError }
        phase = "offline"
        let (_, rows) = try await CloudCache.unlock(p, password: password)
        guard rows == [e] else { throw cloudError }
        phase = "login"
        let check = try await CloudClient.login(email: email, password: password)
        guard check.entries.first?.id == e.id else { throw cloudError }
        phase = "queued edits"
        model.load()
        try model.accept(check)
        let extra = Entry(issuer: "Second", seed: e.seed)
        var edited = extra
        edited.favorite = true
        try model.update([e, extra])
        guard let firstProfile = model.active, let sent = try CloudCache.load(firstProfile).pending
        else { throw cloudError }
        try model.update([e, edited])
        guard let saved = model.active else { throw cloudError }
        let cache = try CloudCache.load(saved)
        guard cache.pending == sent, cache.successor != nil,
          try cache.rows(check.mainKey) == [e, edited]
        else { throw cloudError }
        // A delayed callback for the old revision must not replace the new one.
        guard
          (try? CloudCache.commit(firstProfile, remote: snapshot, pending: nil, rows: [e])) == nil
        else { throw cloudError }
        model.close()
        phase = "lost write receipt"
        _ = try await check.submit(sent)
        try await model.unlockCloud(saved, password: password)
        for _ in 0..<90 {
          if !model.syncing { break }
          try await Task.sleep(for: .milliseconds(100))
        }
        guard let current = model.active, let synced = model.cloud, model.syncLabel == "Synced",
          try CloudCache.load(current).pending == nil,
          synced.snapshot.version == snapshot.version + 2,
          model.entries == [e, edited]
        else { throw cloudError }
        model.close()
        phase = "protected reset"
        guard !ResetJournal.pending else { throw Store.failure }
        let (code, _) = try await synced.prepare()
        phase = "canceled security operation"
        for closingProfile in [false, true] {
          let owner = UUID()
          var waiting = false
          var rejected = false
          guard
            let running = model.startSecurity(
              owner: owner,
              {
                waiting = true
                do {
                  try await Task.sleep(for: .seconds(10))
                } catch {}
                // Deliberately continue after cancellation. The transport must
                // still reject the next step of the operation.
                do { try await synced.activate(code) } catch is CancellationError {
                  rejected = true
                } catch {}
              })
          else { throw cloudError }
          for _ in 0..<100 where !waiting { try await Task.sleep(for: .milliseconds(5)) }
          model.cancelSecurity(owner: UUID())
          guard waiting, model.securityBusy, !running.isCancelled else { throw cloudError }
          if closingProfile { model.close() } else { model.cancelSecurity(owner: owner) }
          await running.value
          guard rejected, !model.securityBusy else { throw cloudError }
        }
        phase = "protected reset"
        try await synced.activate(code)
        let replacement = UUID().uuidString
        let recovery = try await CloudClient.reserve(code, password: replacement)
        try recovery.save()
        defer { try? recovery.clear() }
        let first = try await recovery.finish(replacement)
        guard let record = try ResetJournal.read() else { throw Store.failure }
        let second = try await record.finish(replacement)
        guard second.entries.first?.id == e.id, second.entries.last?.favorite == true,
          second.entries.count == 2, second.access.session == first.access.session
        else {
          throw cloudError
        }
        try record.clear()
        phase = "password verification"
        let revision = try await second.reauthenticate(replacement)
        let newPassword = UUID().uuidString
        let staged = try await second.stagePassword(password: newPassword, revision: revision)
        try staged.save()
        defer { try? staged.clear() }
        guard try ResetJournal.read() == nil,
          try ResetJournal.read(passwordFor: "other@example.test") == nil,
          let restored = try ResetJournal.read(passwordFor: email),
          try await restored.passwordStatus() == "pending"
        else { throw cloudError }
        _ = try await staged.finishPassword(newPassword, access: second.access)
        guard try await restored.passwordStatus() == "committed" else { throw cloudError }
        let rotated = try await restored.finishPassword(newPassword, access: second.access)
        try restored.clear()
        guard try ResetJournal.read(passwordFor: email) == nil else { throw cloudError }
        guard rotated.access.until == second.access.until,
          rotated.access.session == second.access.session, rotated.entries.count == 2
        else { throw cloudError }
        phase = "pending sign-out"
        guard let ticket = PendingLogout(second.access) else { throw cloudError }
        try ticket.enqueue()
        guard PendingLogout.pending().contains(where: { $0.session == second.access.session })
        else { throw cloudError }
        await PendingLogout.retry()
        guard !PendingLogout.pending().contains(where: { $0.session == second.access.session })
        else { throw cloudError }
        do {
          _ = try await CloudClient.call(.session, access: second.access)
          throw cloudError
        } catch let e as ServerError where e.status == 401 {}
        model.close()
        model.error = "Sync, settings cancellation, recovery, password change and sign-out passed."
      } catch {
        model.close()
        model.error = "Simulator test failed at " + phase + ". " + error.localizedDescription
      }
    }
  }
#endif
struct Codes: View {
  @ObservedObject var model: VaultModel
  let p: Profile
  @Environment(\.colorScheme) private var scheme
  private var dark: Bool { scheme == .dark }
  private var firstUse: Bool {
    model.entries.isEmpty && !favorites && query.isEmpty && !manage && model.pendingSetup == nil
  }
  @AppStorage("compact") var compact = false
  @State var query = ""
  @State var favorites = false
  @State var edit: Entry?
  @State var removal: Entry?
  @State var settings = false
  @State var reconnecting = false
  @State var transfers = false
  @State private var backupRequested = false
  @State var deleting = false
  @State var manage = false
  @Environment(\.horizontalSizeClass) var sizeClass
  @Environment(\.dynamicTypeSize) var typeSize
  @State var reviewing = false
  var visible: [Entry] {
    model.entries.filter {
      (!favorites || $0.favorite)
        && (query.isEmpty || ($0.issuer + " " + $0.label).localizedCaseInsensitiveContains(query))
    }
    .sorted {
      ($0.issuer.lowercased(), $0.label.lowercased()) < (
        $1.issuer.lowercased(), $1.label.lowercased()
      )
    }
  }
  var background: Color {
    dark
      ? Color(red: 0.071, green: 0.082, blue: 0.149) : Color(red: 0.949, green: 0.965, blue: 0.98)
  }
  @ViewBuilder var filters: some View {
    if typeSize >= .xxLarge {
      Menu {
        Button("All codes", systemImage: "list.bullet") { favorites = false }
        Button("Favorites", systemImage: "star") { favorites = true }
      } label: {
        HStack {
          Text(favorites ? "Favorites" : "All codes").font(.headline).lineLimit(1)
            .minimumScaleFactor(0.7)
          Image(systemName: "chevron.down").font(.system(size: 15, weight: .bold))
        }.frame(minHeight: 44)
      }.accessibilityLabel("Code filter").accessibilityValue(favorites ? "Favorites" : "All codes")
    } else {
      ForEach([false, true], id: \.self) { fav in
        Button(fav ? "Favorites" : "All codes") { favorites = fav }
          .font(.body.weight(fav == favorites ? .bold : .medium)).frame(minHeight: 44)
          .foregroundStyle(
            favorites == fav ? AnyShapeStyle(.tint) : AnyShapeStyle(Color.authSecondary(dark))
          )
          .overlay(alignment: .bottom) {
            if fav == favorites { Rectangle().fill(.tint).frame(height: 2) }
          }
          .accessibilityAddTraits(favorites == fav ? .isSelected : [])
      }
    }
  }
  var profileStatus: String {
    model.demo ? "Sample vault" : p.cloudOwner != nil ? model.syncLabel : "On this device"
  }
  var header: some View {
    VStack(spacing: 14) {
      HStack(spacing: 8) {
        if sizeClass == .regular {
          Text(favorites ? "Favorites" : "All codes").font(.largeTitle.bold()).lineLimit(1)
            .minimumScaleFactor(0.66)
        } else {
          Button {
            model.close()
          } label: {
            VStack(alignment: .leading, spacing: 0) {
              HStack(spacing: 6) {
                Text(
                  p.cloudOwner == nil ? p.name : String(p.name.split(separator: "@").first ?? "")
                )
                .font(typeSize.isAccessibilitySize ? .headline : .largeTitle.bold()).lineLimit(2)
                .truncationMode(.middle).minimumScaleFactor(0.7)
                Image(systemName: "chevron.down").font(.system(size: 14, weight: .bold))
              }
              Text(profileStatus).font(.footnote).foregroundStyle(Color.authSecondary(dark))
            }
          }.buttonStyle(.plain).accessibilityIdentifier("profileMenu").accessibilityLabel(
            Text(verbatim: p.name)
          ).accessibilityValue(Text(profileStatus)).accessibilityHint("Switch profile")
        }
        Spacer(minLength: 0)
        Menu {
          Button(
            manage ? "Done managing" : "Manage accounts",
            systemImage: manage ? "checkmark" : "pencil"
          ) { manage.toggle() }
          Button("Import and export", systemImage: "arrow.up.arrow.down") { transfers = true }
          if !model.demo {
            Button("Privacy and AutoFill", systemImage: "lock") { settings = true }
          }
          if let cloud = model.cloud {
            if cloud.access.valid {
              if model.holdUntil > Date() {
                Button("Sync paused", systemImage: "clock") {}.disabled(true)
              } else {
                Button("Sync now", systemImage: "arrow.clockwise") { model.sync(immediate: true) }
              }
            } else {
              Button("Sign in to sync", systemImage: "icloud") { reconnecting = true }
            }
            Button("Lock vault", systemImage: "lock") { model.close() }
          } else {
            Button("Hide codes", systemImage: "eye.slash") { model.close() }
          }
        } label: {
          Image(systemName: "ellipsis").font(.system(size: 19, weight: .semibold)).frame(
            width: 44, height: 44
          ).contentShape(Rectangle())
        }.accessibilityLabel("More").accessibilityIdentifier("vaultMore")
        if !firstUse {
          Button {
            edit = Entry()
          } label: {
            Image(systemName: "plus").font(.system(size: 22)).frame(width: 44, height: 44)
              .foregroundStyle(
                background
              ).background(.tint, in: Circle())
          }.accessibilityLabel("Add account")
        }
      }
      if !firstUse {
        HStack(spacing: 10) {
          HStack {
            Image(systemName: "magnifyingglass").font(.system(size: 17)).foregroundStyle(.secondary)
            TextField(
              "Search accounts", text: $query,
              prompt: Text(typeSize.isAccessibilitySize ? "Search" : "Search accounts")
                .foregroundStyle(
                  Color.authSecondary(dark))
            ).autocorrectionDisabled().textInputAutocapitalization(.never)
            if !query.isEmpty {
              Button("Clear", systemImage: "xmark.circle.fill") { query = "" }.labelStyle(.iconOnly)
                .font(.system(size: 18)).frame(width: 44, height: 44)
            }
          }.padding(.horizontal, 12).frame(minHeight: 44).background(
            .secondary.opacity(0.11), in: RoundedRectangle(cornerRadius: 13))
          let action = compact ? "Use spacious spacing" : "Use compact spacing"
          Button {
            compact.toggle()
          } label: {
            SpacingArrows(outward: compact)
              .stroke(style: StrokeStyle(lineWidth: 1.55, lineCap: .round, lineJoin: .round))
              .frame(width: 20, height: 20).foregroundStyle(Color.authSecondary(dark))
              .frame(width: 44, height: 44)
              .overlay(RoundedRectangle(cornerRadius: 13).stroke(.secondary.opacity(0.35)))
              .contentShape(Rectangle())
          }.accessibilityLabel(Text(action)).accessibilityValue(compact ? "Compact" : "Spacious")
            .help(action)
        }
      }
      if sizeClass != .regular && !firstUse {
        HStack(spacing: 22) {
          filters
          Spacer()
          if manage { Button("Done") { manage = false } }
        }.overlay(alignment: .bottom) { Divider() }
      }
      if model.holdUntil > Date() {
        Label(
          "Sync will retry at " + model.nextRetry.formatted(date: .omitted, time: .standard),
          systemImage: "clock"
        )
        .font(.footnote).foregroundStyle(Color.authSecondary(dark))
        .frame(maxWidth: .infinity, alignment: .leading).accessibilityAddTraits(.isStaticText)
      }
      if model.syncLabel == "Review changes" {
        Button("Review changes", systemImage: "arrow.triangle.2.circlepath") { reviewing = true }
          .frame(minHeight: 44)
      }
    }.padding(.horizontal, 20)
  }
  func favorite(_ entry: Entry) {
    var next = model.entries
    if let i = next.firstIndex(of: entry) {
      next[i].favorite.toggle()
      next[i].modifiedAt = Int64(Date().timeIntervalSince1970 * 1000)
    }
    do { try model.update(next) } catch { model.error = error.localizedDescription }
  }
  @ViewBuilder func actions(_ e: Entry) -> some View {
    Button(e.favorite ? "Unfavorite" : "Favorite", systemImage: e.favorite ? "star.slash" : "star")
    { favorite(e) }
    Button("Edit", systemImage: "pencil") { edit = e }
    Button("Remove", systemImage: "trash", role: .destructive) { removal = e }
  }
  var body: some View {
    Group {
      if sizeClass == .regular {
        NavigationSplitView {
          List {
            Button {
              model.close()
            } label: {
              HStack(spacing: 12) {
                Image(systemName: p.cloudOwner == nil ? "iphone" : "icloud").font(.title3)
                  .frame(width: 40, height: 40).background(
                    .tint.opacity(0.1), in: RoundedRectangle(cornerRadius: 12))
                VStack(alignment: .leading, spacing: 3) {
                  Text(p.name).font(.headline).lineLimit(2).truncationMode(.middle).foregroundStyle(
                    .primary)
                  Text(profileStatus)
                    .font(.subheadline).foregroundStyle(Color.authSecondary(dark))
                }
                Spacer(minLength: 0)
                Image(systemName: "chevron.up.chevron.down").font(.footnote)
              }.padding(.vertical, 10)

            }.accessibilityIdentifier("profileMenu").accessibilityLabel(Text(verbatim: p.name))
              .accessibilityValue(Text(profileStatus)).accessibilityHint("Switch profile")
            Button {
              favorites = false
            } label: {
              Label("All codes", systemImage: "list.bullet")
            }.listRowBackground(
              RoundedRectangle(cornerRadius: 12).fill(
                !favorites ? AnyShapeStyle(.tint.opacity(0.13)) : AnyShapeStyle(Color.clear)))
            Button {
              favorites = true
            } label: {
              Label("Favorites", systemImage: "star")
            }.listRowBackground(
              RoundedRectangle(cornerRadius: 12).fill(
                favorites ? AnyShapeStyle(.tint.opacity(0.13)) : AnyShapeStyle(Color.clear)))

          }.listStyle(.sidebar).navigationBarTitleDisplayMode(.inline)
            .toolbar {
              ToolbarItem(placement: .principal) {
                HStack(spacing: 5) {
                  Image("Mark").resizable().scaledToFit().frame(width: 86)
                  Text("auth").font(.system(size: 22, weight: .black, design: .rounded))
                    .foregroundStyle(.tint)
                }.accessibilityElement(children: .ignore).accessibilityLabel("Phooey Auth")
              }
            }
            .safeAreaInset(edge: .bottom) {
              HStack {
                if !model.demo { Button("Settings", systemImage: "gear") { settings = true } }
                Spacer()
              }.padding(.horizontal, 22).padding(.bottom, 10)
            }
            .navigationSplitViewColumnWidth(min: 245, ideal: 270, max: 330)
        } detail: {
          listContent
        }
      } else {
        listContent
      }
    }.sheet(isPresented: $reviewing) { ReviewChanges(model: model, profile: p) }
  }
  var listContent: some View {
    VStack(spacing: 0) {
      header
      if let setup = model.pendingSetup {
        HStack {
          Button("Review " + setup.issuer + " for " + p.name) { model.reviewSetup(p) }
            .font(.subheadline.weight(.semibold)).multilineTextAlignment(.leading).frame(
              minHeight: 44)
          Spacer()
          Button("Dismiss setup link", systemImage: "xmark") { model.pendingSetup = nil }
            .labelStyle(.iconOnly).frame(width: 44, height: 44)
        }.padding(.horizontal, 20)
      }
      if visible.isEmpty {
        if model.entries.isEmpty && query.isEmpty && !favorites {
          GeometryReader { region in
            ScrollView {
              VStack(spacing: 12) {
                Image(systemName: "key")
                  .font(.system(size: 27, weight: .medium))
                  .foregroundStyle(.tint)
                  .frame(width: 64, height: 64)
                  .background(.tint.opacity(0.12), in: Circle())
                  .accessibilityHidden(true)
                Text("No codes yet").font(.title2.bold()).accessibilityAddTraits(.isHeader)
                Text("Scan a QR code or enter a setup key from a service you use.")
                  .font(.body).foregroundStyle(Color.authSecondary(dark))
                  .fixedSize(horizontal: false, vertical: true)
                  .frame(maxWidth: 305)
                Button {
                  edit = Entry()
                } label: {
                  Label("Add account", systemImage: "plus")
                    .font(.headline)
                    .foregroundStyle(dark ? Color(red: 0.071, green: 0.082, blue: 0.149) : .white)
                    .padding(.horizontal, 8)
                    .frame(minHeight: 34)
                }
                .buttonStyle(.borderedProminent)
                .buttonBorderShape(.roundedRectangle(radius: 15))
                .accessibilityIdentifier("emptyAdd")
                .padding(.top, 8)
                if !model.demo {
                  Button("Import accounts") { transfers = true }.frame(minHeight: 44)
                }
              }
              .multilineTextAlignment(.center)
              .padding(.horizontal, 20).padding(.vertical, 24)
              .frame(maxWidth: .infinity, minHeight: region.size.height)
            }
            .scrollBounceBehavior(.basedOnSize)
          }
        } else {
          ContentUnavailableView(
            query.isEmpty ? (favorites ? "No favorites" : "No codes yet") : "No matches",
            systemImage: "key",
            description: Text(
              !query.isEmpty
                ? "Try another account name."
                : favorites
                  ? "Hold an account to mark it as a favorite." : "Tap + to add your first account."
            ))
        }
      } else {
        let issuers = Dictionary(grouping: model.entries) { $0.issuer.lowercased() }
        List(visible) { entry in
          HStack {
            CodeRow(
              entry: entry, compact: compact, showFavorite: !favorites, showCopy: !manage,
              showAccount: !entry.account.isEmpty
                || (issuers[entry.issuer.lowercased()]?.count ?? 0) > 1,
              action: { model.copy(entry) },
              copied: model.copied == entry.id)
            if manage {
              Menu {
                actions(entry)
              } label: {
                Image(systemName: "ellipsis.circle").frame(width: 44, height: 44)
              }.accessibilityLabel("Manage " + entry.issuer + ", " + entry.label).buttonStyle(
                .borderless)
            }
          }.listRowBackground(Color.clear).listRowInsets(
            EdgeInsets(top: 1, leading: 20, bottom: 1, trailing: 20)
          )
          .contextMenu { actions(entry) }
          .swipeActions(edge: .leading) {
            Button(
              entry.favorite ? "Unfavorite" : "Favorite",
              systemImage: entry.favorite ? "star.slash" : "star"
            ) { favorite(entry) }.tint(.orange)
          }
          .swipeActions(edge: .trailing, allowsFullSwipe: false) {
            Button("Remove", systemImage: "trash", role: .destructive) { removal = entry }
            Button("Edit", systemImage: "pencil") { edit = entry }
          }
          .accessibilityActions { actions(entry) }
        }.listStyle(.plain).scrollContentBackground(.hidden).scrollDismissesKeyboard(.immediately)
          .modifier(ServiceMarks())
      }
    }.background(background.ignoresSafeArea())
      .onReceive(Timer.publish(every: 15, on: .main, in: .common).autoconnect()) { _ in
        if model.cloud != nil, !model.lockIfExpired(), !reviewing, !settings, edit == nil,
          !transfers,
          model.syncLabel != "Review changes"
        {
          model.sync()
        }
      }
      .foregroundStyle(
        dark ? Color(red: 0.97, green: 0.97, blue: 1) : Color(red: 0.14, green: 0.20, blue: 0.29)
      )
      .alert("Use " + DeviceUnlock.method.name + "?", isPresented: $model.offerAccess) {
        Button("Enable") {
          Task {
            let token = model.generation
            do {
              try await model.deviceVerification(p, enabled: true)
            } catch {
              if token == model.generation {
                model.error =
                  "You can keep using your password. Enable device unlock later in Privacy and AutoFill."
              }
            }
          }
        }
        Button("Not now", role: .cancel) {}
      } message: {
        Text(
          (model.accessMessage.map { $0 + "\n\n" } ?? "")
            + "Anyone who knows this device’s passcode can open this profile in Phooey Auth and AutoFill. You’ll still need your vault password for backups."
            + (model.accessMessage == nil ? " Set up a recovery code in Account security." : "")
        )
      }
      .onChange(of: model.offerAccess) { _, offered in
        if !offered { model.accessMessage = nil }
      }
      .onChange(of: model.linkedEntry) { _, value in
        guard let value else { return }
        defer { model.linkedEntry = nil }
        guard edit == nil && !settings && !transfers && !reviewing && removal == nil else {
          model.error = "Finish this action and reopen the setup link."
          return
        }
        edit = value
      }
      .sheet(item: $edit) { e in
        let new = !model.entries.contains(where: { $0.id == e.id })
        Editor(entry: e, isNew: new) { saved in
          guard model.active?.id == p.id, new || model.entries.contains(e) else {
            throw VaultFailure("Reopen this account to see its latest changes.")
          }
          var next = model.entries
          if let i = next.firstIndex(where: { $0.id == saved.id }) {
            next[i] = saved
          } else {
            guard
              !next.contains(where: {
                $0.issuer == saved.issuer && $0.seed == saved.seed && $0.account == saved.account
              })
            else { throw VaultFailure("Already in this vault.") }
            next.append(saved)
          }
          try model.update(next)
          query = ""
          favorites = false
        }
      }
      .alert(
        "Remove " + (removal?.issuer ?? "") + "?",
        isPresented: Binding(get: { removal != nil }, set: { if !$0 { removal = nil } }),
        presenting: removal
      ) { e in
        Button("Cancel", role: .cancel) {}
        Button("Remove account", role: .destructive) {
          guard model.active?.id == p.id, model.entries.contains(e) else {
            model.error = "This account changed. Check it again before removing it."
            return
          }
          do { try model.update(model.entries.filter { $0.id != e.id }) } catch {
            model.error = error.localizedDescription
          }
        }
      } message: { e in
        Text(
          e.label + " · " + p.name
            + "\n\nBack up this account first. You may need its code to sign in.")
      }
      .sheet(isPresented: $settings, onDismiss: { backupRequested = false }) {
        if backupRequested {
          Transfers(model: model, openBackup: true) {}
        } else {
          options
        }
      }
      .sheet(isPresented: $reconnecting) {
        CloudSignIn(model: model, mode: "Sign in to sync", email: p.name, local: p)
      }
      .sheet(isPresented: $transfers) {
        Transfers(model: model) {
          query = ""
          favorites = false
        }
      }
  }
  var options: some View {
    NavigationStack {
      Form {
        Section {
          VStack(alignment: .leading, spacing: 4) {
            Text(verbatim: p.name).font(.headline).fixedSize(horizontal: false, vertical: true)
            Label(
              p.cloudOwner == nil ? "On this device" : model.syncLabel,
              systemImage: p.cloudOwner == nil ? "iphone" : "icloud"
            )
            .font(.subheadline).foregroundStyle(Color.authSecondary(dark))
          }.padding(.vertical, 4).accessibilityElement(children: .combine)
          if let cloud = model.cloud {
            if cloud.access.valid {
              NavigationLink("Account security") { CloudSecurity(model: model) }
            } else {
              Text(
                "Signed out. Choose Sign in to sync in the More menu to manage account security."
              )
              .font(.subheadline).foregroundStyle(Color.authSecondary(dark))
            }
          } else {
            Button("Save encrypted backup", systemImage: "lock.doc") {
              guard model.active?.id == p.id, !model.lockIfExpired() else { return }
              backupRequested = true
            }
          }
        }.listRowBackground(Color.vaultPaper(scheme))
        if p.cloudOwner == nil && !p.needsVerification {
          Section {
            Toggle(
              "Reopen on return",
              isOn: Binding(
                get: { p.canReopen },
                set: { value in
                  do {
                    var next = p
                    next.reopenOnReturn = value
                    try model.update(model.entries, profile: next)
                  } catch {
                    settings = false
                    model.error = error.localizedDescription
                  }
                }))
          } footer: {
            Text(
              "Reopen for five minutes on an unlocked device. Hide codes ends this window."
            ).foregroundStyle(Color.authSecondary(dark))
          }.listRowBackground(Color.vaultPaper(scheme))
        }
        Section {
          if p.cloudOwner != nil && !p.needsVerification && !model.passwordVerified {
            Text("Unlock with your vault password before enabling device unlock again.")
            Button("Lock vault") { model.close() }
          } else {
            Button(
              p.needsVerification
                ? "Turn off device verification"
                : (p.cloudOwner == nil ? "Require " : "Enable ") + DeviceUnlock.method.name
            ) {
              let token = model.generation
              Task {
                do { try await model.deviceVerification(p, enabled: !p.needsVerification) } catch {
                  guard token == model.generation else { return }
                  settings = false
                  model.error = error.localizedDescription
                }
              }
            }.disabled(model.devicePrompt)
          }
        } header: {
          Text("Device verification").foregroundStyle(Color.authSecondary(dark))
        } footer: {
          if p.cloudOwner != nil {
            Text(
              p.needsVerification
                ? "Device verification is on. Anyone who knows this device’s passcode can open this profile in the app and AutoFill."
                : "Device verification is off. If enabled, anyone who knows this device’s passcode can open this profile in the app and AutoFill."
            ).foregroundStyle(Color.authSecondary(dark))
          } else {
            Text(
              p.needsVerification
                ? "Verify your identity each time you open this profile."
                : "Anyone with this device unlocked can reopen hidden codes."
            ).foregroundStyle(Color.authSecondary(dark))
          }
        }.listRowBackground(Color.vaultPaper(scheme))
        Section {
          Toggle(
            "Suggest codes",
            isOn: Binding(
              get: { p.suggestions },
              set: { value in
                var next = p
                next.suggestions = value
                do {
                  if model.cloud != nil {
                    try model.preferences(next)
                  } else {
                    try model.update(model.entries, profile: next)
                  }
                } catch {
                  settings = false
                  model.error = error.localizedDescription
                }
              }))
          SuggestionSettings(enabled: p.suggestions)
        } footer: {
          Text(
            "Suggestions share approved domains and service, account and profile labels with iOS. Every fill requires verification."
          ).foregroundStyle(Color.authSecondary(dark))
        }.listRowBackground(Color.vaultPaper(scheme))
        Section {
          Button("Remove profile from device", role: .destructive) { deleting = true }
        }.listRowBackground(Color.vaultPaper(scheme))
      }.scrollContentBackground(.hidden).background(Color.vaultCanvas(scheme))
        .navigationTitle("Privacy and AutoFill").navigationBarTitleDisplayMode(.inline)
        .toolbar { Button("Done") { settings = false } }
        .confirmationDialog(
          p.cloudOwner == nil
            ? "Back up your codes first. This deletes this local vault permanently."
            : "Remove the device copy? Unsynced changes will be lost. Your cloud vault stays available.",
          isPresented: $deleting, titleVisibility: .visible
        ) {
          Button("Remove " + p.name, role: .destructive) {
            do {
              try model.removeProfile(p)
            } catch {
              settings = false
              model.error = error.localizedDescription
            }
          }
        }
    }
  }
}

private struct ProfileChoice: View {
  let profile: Profile
  let connected: Bool
  let dark: Bool
  @Environment(\.dynamicTypeSize) private var size
  private var icon: String {
    if profile.newerVault != nil { return "icloud.slash" }
    if profile.lockedBackup != nil { return "lock.doc" }
    return profile.cloudOwner == nil ? "iphone" : "icloud"
  }
  private var status: String {
    if profile.newerVault != nil { return "Unsynced edits · Password changed" }
    if profile.lockedBackup != nil { return "Imported vault · Locked" }
    if profile.cloudOwner == nil {
      return profile.needsVerification ? "On this device · Locked" : "On this device"
    }
    return connected ? "Cloud vault" : "Signed out"
  }
  private var hint: String {
    if profile.newerVault != nil { return "Review unsynced edits" }
    if profile.lockedBackup != nil { return "Open with your backup password" }
    if profile.cloudOwner == nil && !profile.needsVerification { return "Show codes" }
    return "Unlock this profile"
  }
  private var name: some View {
    Text(verbatim: profile.name).font(.headline).foregroundStyle(
      dark ? Color(red: 0.97, green: 0.97, blue: 1) : Color(red: 0.141, green: 0.204, blue: 0.29)
    )
    .lineLimit(nil).fixedSize(horizontal: false, vertical: true)
  }
  private var detail: some View {
    Text(status).font(.subheadline).foregroundStyle(Color.authSecondary(dark)).fixedSize(
      horizontal: false, vertical: true)
  }
  private var badge: some View {
    Image(systemName: icon).font(.system(size: 20, weight: .medium)).foregroundStyle(.tint)
  }
  var body: some View {
    Group {
      if size.isAccessibilitySize {
        VStack(alignment: .leading, spacing: 10) {
          name
          HStack(alignment: .firstTextBaseline, spacing: 9) {
            badge
            detail
          }
        }.frame(maxWidth: .infinity, alignment: .leading)
      } else {
        HStack(spacing: 13) {
          badge.frame(width: 40, height: 40).background(
            .tint.opacity(0.10), in: RoundedRectangle(cornerRadius: 12))
          VStack(alignment: .leading, spacing: 3) {
            name
            detail
          }.frame(maxWidth: .infinity, alignment: .leading)
          Image(systemName: "chevron.right").font(.system(size: 13, weight: .semibold))
            .foregroundStyle(Color.authSecondary(dark))
        }
      }
    }.multilineTextAlignment(.leading).padding(15)
      .background(
        dark ? Color(red: 0.10, green: 0.115, blue: 0.19) : Color.white,
        in: RoundedRectangle(cornerRadius: 17)
      )
      .overlay { RoundedRectangle(cornerRadius: 17).stroke(.secondary.opacity(0.14)) }
      .contentShape(Rectangle()).accessibilityElement(children: .ignore)
      .accessibilityLabel(
        Text(verbatim: profile.name + (status == "Signed out" ? ", Cloud, " : ", ") + status)
      ).accessibilityHint(
        Text(hint))
  }
}

private struct LocalProfileForm: View {
  @ObservedObject var model: VaultModel
  @Environment(\.dismiss) private var dismiss
  @Environment(\.colorScheme) private var scheme
  @State private var name = "Personal"
  @State private var edited = false
  private var clean: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var issue: String? {
    if clean.isEmpty { return "Enter a profile name." }
    if clean.count > 40 { return "Choose a name with 40 characters or fewer." }
    if model.profiles.contains(where: { $0.name.lowercased() == clean.lowercased() }) {
      return "This name is already in use. Choose another."
    }
    return nil
  }
  private func create() {
    guard issue == nil else { return }
    dismiss()
    model.create(clean)
  }
  var body: some View {
    NavigationStack {
      Form {
        Section {
          VStack(alignment: .leading, spacing: 12) {
            Text(
              "Anyone who can unlock this device can see your codes unless you require extra verification. Codes stay on this device."
            )
            .font(.subheadline).foregroundStyle(Color.authSecondary(scheme == .dark))
            .fixedSize(horizontal: false, vertical: true)
          }.padding(.vertical, 6)
        }.listRowBackground(Color.vaultPaper(scheme))
        Section {
          TextField("Profile name", text: $name).autocorrectionDisabled().submitLabel(.done)
            .onSubmit(create)
            .onChange(of: name) { _, _ in edited = true }
        } header: {
          Text("Profile name")
        } footer: {
          if let issue, edited || !clean.isEmpty { Text(issue).foregroundStyle(.primary) }
        }.listRowBackground(Color.vaultPaper(scheme))
        Section {
          Button("Create profile", action: create).font(.headline).frame(
            maxWidth: .infinity, minHeight: 44
          ).disabled(issue != nil)
        } footer: {
          Text(
            "Losing this device or deleting the app can erase your only copy. After adding codes, save an encrypted backup from Privacy and AutoFill."
          )
          .foregroundStyle(Color.authSecondary(scheme == .dark)).fixedSize(
            horizontal: false, vertical: true)
        }.listRowBackground(Color.vaultPaper(scheme))
      }.scrollDismissesKeyboard(.interactively)
        .scrollContentBackground(.hidden).background(Color.vaultCanvas(scheme))
        .navigationTitle("New local profile").navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
        }
    }
  }
}

private struct SuggestionSettings: View {
  @ObservedObject private var publisher = SuggestionPublisher.shared
  @State private var settingsFailed = false
  @State private var opening = false
  let enabled: Bool

  var body: some View {
    Group {
      switch publisher.state {
      case .failed:
        Label("Suggestions may be out of date.", systemImage: "exclamationmark.triangle")
        Button("Retry update") { publisher.request(full: true) }
      case .retrying:
        Text("Couldn’t update suggestions. Retrying…")
      case .disabled:
        if enabled {
          Text("Turn on Phooey Auth in AutoFill settings to see suggestions.")
        }
      case .ready, .checking:
        EmptyView()
      }
      Button("Open AutoFill settings") {
        guard !opening else { return }
        opening = true
        settingsFailed = false
        Task {
          defer { opening = false }
          do { try await ASSettingsHelper.openCredentialProviderAppSettings() } catch {
            settingsFailed = true
          }
        }
      }.disabled(opening)
      if settingsFailed {
        Text("Open Settings and search for AutoFill. Choose Phooey Auth for verification codes.")
      }
    }
  }
}
