import SwiftUI

// The extension owns one session per request. The UI holds only list labels,
// never a setup key or a precomputed code.
@MainActor final class AutoFillSession: ObservableObject {
  struct Choice: Identifiable {
    let id: UUID
    let issuer: String
    let account: String
    init(_ entry: Entry) {
      id = entry.id
      issuer = entry.issuer
      account = entry.label
    }
  }

  enum Stage {
    case profiles
    case password(Profile)
    case verifying(Profile)
    case accounts(Profile, [Choice])
    case closed
  }

  let target: AutoFillTarget
  private(set) var options: [Profile]
  @Published private(set) var retryMessage = ""
  private let completion: (String?) -> Void
  @Published private(set) var stage = Stage.profiles
  @Published private(set) var obscured = false
  private var task: Task<Void, Never>?
  private var generation = UUID()
  private var key: [UInt8]?

  init(target: AutoFillTarget, profiles: [Profile], completion: @escaping (String?) -> Void) throws
  {
    self.target = target
    options = profiles.filter(target.allows)
    self.completion = completion
    if let selected = target.suggestion {
      guard options.count == 1, options[0].id == selected.profile else { throw Store.failure }
      try target.validate(options[0])
    }
  }

  private func clear() {
    generation = UUID()
    task?.cancel()
    task = nil
    key = nil
    retryMessage = ""
  }

  private func finish(_ code: String?) {
    if case .closed = stage { return }
    clear()
    stage = .closed
    completion(code)
  }

  func cancel() { finish(nil) }

  func conceal() { obscured = true }

  func reveal() {
    // System owner authentication can briefly hide the sheet. A background
    // notification instead permanently cancels this request.
    switch stage {
    case .closed: return
    case .password(let p), .verifying(let p), .accounts(let p, _):
      do { try target.validate(p) } catch {
        cancel()
        return
      }
    case .profiles:
      do {
        let live = try Store.profiles()
        guard options.allSatisfy(live.contains) else {
          cancel()
          return
        }
      } catch {
        cancel()
        return
      }
    }
    obscured = false
  }

  var canSwitch: Bool {
    guard target.suggestion == nil, options.count > 1 else { return false }
    switch stage {
    case .profiles, .closed: return false
    default: return true
    }
  }

  func switchProfile() {
    guard canSwitch, !obscured else { return }
    clear()
    stage = .profiles
  }

  func select(_ profile: Profile) {
    guard !obscured, case .profiles = stage, options.contains(profile) else { return }
    do { try target.validate(profile) } catch {
      cancel()
      return
    }
    if profile.cloudOwner == nil {
      begin(profile, password: nil)
    } else {
      stage = .password(profile)
    }
  }

  func unlock(_ profile: Profile, password: String?) {
    guard !obscured, case .password(let current) = stage, current == profile,
      password != nil || profile.needsVerification
    else { return }
    begin(profile, password: password)
  }

  private func begin(_ p: Profile, password: String?) {
    clear()
    let token = generation
    stage = .verifying(p)
    task = Task { [weak self] in
      do {
        try Task.checkCancellation()
        let entries: [Entry]
        let key: [UInt8]?
        if p.cloudOwner != nil {
          let result = try await CloudCache.unlock(p, password: password)
          key = result.0
          entries = result.1
        } else {
          try await Store.verify(p)
          try Task.checkCancellation()
          entries = try Store.open(p)
          key = nil
        }
        guard let self, token == self.generation, !Task.isCancelled else { return }
        try self.target.validate(p)
        self.key = key
        let choices = entries.filter { self.target.allows($0, in: p) }.map(Choice.init)
        self.stage = .accounts(p, choices)
        self.task = nil
      } catch let retry as DeviceRetry {
        guard let self, token == self.generation, !Task.isCancelled else { return }
        guard retry.profile.id == p.id, let index = self.options.firstIndex(of: p),
          (try? self.target.validate(retry.profile)) != nil
        else {
          self.cancel()
          return
        }
        self.options[index] = retry.profile
        self.retryMessage =
          retry.removed
          ? "Device unlock is unavailable. Enter your vault password."
          : retry.localizedDescription
        self.stage = .password(retry.profile)
        self.task = nil
      } catch {
        if let self, token == self.generation { self.cancel() }
      }
    }
  }

  func fill(_ id: UUID, profile: Profile) {
    guard !obscured, case .accounts(let current, let choices) = stage,
      current == profile, choices.contains(where: { $0.id == id })
    else { return }
    do {
      let entries: [Entry]
      if profile.cloudOwner != nil {
        guard let key else { throw Store.failure }
        entries = try CloudCache.load(profile).rows(key)
      } else {
        entries = try Store.open(profile)
      }
      guard let entry = entries.first(where: { $0.id == id && target.allows($0, in: profile) })
      else { throw Store.failure }
      try target.validate(profile)
      finish(try entry.code())
    } catch { cancel() }
  }
}

private struct FillColors {
  let dark: Bool
  var canvas: Color {
    dark
      ? Color(red: 0.071, green: 0.082, blue: 0.149)
      : Color(red: 0.949, green: 0.965, blue: 0.98)
  }
  var paper: Color {
    dark
      ? Color(red: 0.129, green: 0.145, blue: 0.227)
      : Color(red: 0.984, green: 0.992, blue: 1)
  }
  var ink: Color {
    dark
      ? Color(red: 0.97, green: 0.97, blue: 1)
      : Color(red: 0.14, green: 0.20, blue: 0.29)
  }
  var secondary: Color {
    dark
      ? Color(red: 0.73, green: 0.77, blue: 0.87)
      : Color(red: 0.325, green: 0.38, blue: 0.45)
  }
  var action: Color {
    dark
      ? Color(red: 0.76, green: 0.77, blue: 1)
      : Color(red: 0.19, green: 0.36, blue: 0.53)
  }
}

private struct FillHeading: View {
  let host: String?
  let subtitle: String
  let colors: FillColors
  var body: some View {
    VStack(alignment: .leading, spacing: 7) {
      if let host {
        Text(verbatim: host).font(.title3.bold()).foregroundStyle(colors.ink)
          .fixedSize(horizontal: false, vertical: true)
          .accessibilityAddTraits(.isHeader)
        Text(verbatim: subtitle).font(.subheadline).foregroundStyle(colors.secondary)
      } else {
        Text(verbatim: subtitle).font(.headline).foregroundStyle(colors.ink)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .textCase(nil).padding(.bottom, 6)
    .listRowInsets(EdgeInsets(top: 8, leading: 2, bottom: 8, trailing: 2))
  }
}

struct AutoFillSheet: View {
  @ObservedObject var session: AutoFillSession
  @Environment(\.colorScheme) private var scheme

  private var colors: FillColors { FillColors(dark: scheme == .dark) }
  var body: some View {
    NavigationStack {
      Group {
        switch session.stage {
        case .profiles where session.options.isEmpty:
          ContentUnavailableView {
            Label("No profiles available", systemImage: "person.crop.circle").foregroundStyle(
              colors.ink)
          } description: {
            Text(
              "Open Phooey Auth to add a profile or unlock an imported backup. Then try AutoFill again."
            )
            .foregroundStyle(colors.secondary)
          }
        case .profiles:
          List {
            Section {
              ForEach(session.options) { p in
                Button {
                  session.select(p)
                } label: {
                  HStack(spacing: 12) {
                    Image(systemName: p.cloudOwner == nil ? "iphone" : "icloud")
                      .foregroundStyle(colors.action).frame(width: 36, height: 36)
                      .background(
                        colors.action.opacity(0.10), in: RoundedRectangle(cornerRadius: 11))
                    Text(verbatim: p.name).font(.body.weight(.medium)).foregroundStyle(colors.ink)
                      .multilineTextAlignment(.leading)
                    Spacer()
                    Image(systemName: "chevron.right").font(.caption).foregroundStyle(
                      colors.secondary)
                  }.frame(minHeight: 44).contentShape(Rectangle())
                }.buttonStyle(.plain).listRowBackground(colors.paper).accessibilityLabel(
                  "Verify for " + p.name)
              }
            } header: {
              FillHeading(host: session.target.host, subtitle: "Choose a profile", colors: colors)
            } footer: {
              Text("Verify your identity each time you fill a code.").foregroundStyle(
                colors.secondary)
            }
          }
        case .password(let p):
          AutoFillPassword(session: session, profile: p, colors: colors).id(p.id)
        case .verifying:
          ProgressView("Verifying…")
        case .accounts(let p, let choices):
          if choices.isEmpty {
            ContentUnavailableView {
              Label("No matching codes", systemImage: "lock").foregroundStyle(colors.ink)
            } description: {
              if let host = session.target.host {
                Text("In Phooey Auth, edit the account and add \(host) to its approved domains.")
                  .foregroundStyle(colors.secondary)
              } else {
                Text("Add a code in Phooey Auth, then try again.")
                  .foregroundStyle(colors.secondary)
              }
            }
          } else {
            AutoFillAccounts(session: session, profile: p, choices: choices, colors: colors)
              .id(p.id)
          }
        case .closed: Color.clear
        }
      }
      .scrollContentBackground(.hidden)
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      .background(colors.canvas.ignoresSafeArea())
      .navigationTitle("Phooey Auth").navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Cancel") { session.cancel() }
        }
        if session.canSwitch {
          ToolbarItem(placement: .topBarTrailing) {
            Button("Switch profile", systemImage: "person.2") { session.switchProfile() }
          }
        }
      }
    }
    .tint(colors.action)
    .opacity(session.obscured ? 0 : 1)
    .accessibilityHidden(session.obscured)
    .allowsHitTesting(!session.obscured)
  }

}

// This view only receives the authorized labels for a single, verified profile.
// Dropping the view also discards the query when switching profiles.
private struct AutoFillAccounts: View {
  @ObservedObject var session: AutoFillSession
  let profile: Profile
  let choices: [AutoFillSession.Choice]
  let colors: FillColors
  @State private var query = ""
  @FocusState private var searching: Bool

  private var filtered: [AutoFillSession.Choice] {
    let terms = query.split(whereSeparator: \.isWhitespace).map(String.init)
    guard !terms.isEmpty else { return choices }
    return choices.filter { item in
      terms.allSatisfy {
        item.issuer.localizedStandardContains($0) || item.account.localizedStandardContains($0)
      }
    }
  }

  var body: some View {
    let matches = filtered
    let searchable = choices.count > 5
    List {
      Section {
        if searchable {
          HStack(spacing: 10) {
            Image(systemName: "magnifyingglass").foregroundStyle(colors.secondary)
              .accessibilityHidden(true)
            TextField(
              "Search accounts", text: $query,
              prompt: Text("Search accounts").foregroundColor(colors.secondary)
            )
            .textInputAutocapitalization(.never).autocorrectionDisabled()
            .focused($searching).submitLabel(.search)
            .onSubmit { searching = false }
            if !query.isEmpty {
              Button {
                query = ""
                searching = false
              } label: {
                Image(systemName: "xmark.circle.fill").foregroundStyle(colors.secondary)
                  .frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
              }.buttonStyle(.plain).accessibilityLabel("Clear search")
            }
          }.frame(minHeight: 44).listRowBackground(colors.paper)
        }
        if matches.isEmpty {
          Text("No matches in this list. Try another service or account.")
            .foregroundStyle(colors.secondary).listRowBackground(colors.paper)
        }
        ForEach(matches) { choice in
          Button {
            session.fill(choice.id, profile: profile)
          } label: {
            HStack(spacing: 12) {
              VStack(alignment: .leading, spacing: 4) {
                Text(verbatim: choice.issuer).font(.headline)
                Text(verbatim: choice.account).font(.subheadline).foregroundStyle(colors.secondary)
              }.multilineTextAlignment(.leading).foregroundStyle(colors.ink)
              Spacer()
              Image(systemName: "arrow.up.right").foregroundStyle(colors.action)
                .accessibilityHidden(true)
            }.frame(minHeight: 48).contentShape(Rectangle())
          }.buttonStyle(.plain).listRowBackground(colors.paper).accessibilityLabel(
            "Fill \(choice.issuer), \(choice.account), \(profile.name)")
        }
      } header: {
        FillHeading(host: session.target.host, subtitle: profile.name, colors: colors)
      } footer: {
        if !matches.isEmpty {
          Text("Select an account to fill its code.").foregroundStyle(colors.secondary)
        }
      }
    }
    .scrollDismissesKeyboard(.immediately)
  }
}

private struct AutoFillPassword: View {
  @ObservedObject var session: AutoFillSession
  let profile: Profile
  let colors: FillColors
  @State private var password = ""

  func submit() {
    guard !password.isEmpty else { return }
    session.unlock(profile, password: password)
    password = ""
  }

  var body: some View {
    Form {
      Section {
        if !session.retryMessage.isEmpty {
          Text(session.retryMessage).foregroundStyle(colors.secondary)
        }
        if profile.needsVerification {
          Button("Use " + DeviceUnlock.method.name, systemImage: DeviceUnlock.method.icon) {
            password = ""
            session.unlock(profile, password: nil)
          }
        }
        SecureField(
          "Vault password", text: $password,
          prompt: Text("Vault password").foregroundColor(colors.secondary)
        )
        .textContentType(.password).foregroundStyle(colors.ink)
        .submitLabel(.go).onSubmit(submit)
        Button(action: submit) {
          Label("Unlock with password", systemImage: password.isEmpty ? "lock" : "lock.open")
            .foregroundStyle(password.isEmpty ? colors.secondary : colors.action)
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .contentShape(Rectangle())
        }.buttonStyle(.plain).disabled(password.isEmpty)
      } header: {
        FillHeading(host: session.target.host, subtitle: profile.name, colors: colors)
      }.listRowBackground(colors.paper)
    }
  }
}
