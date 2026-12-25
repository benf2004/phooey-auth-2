import AVFoundation
import SwiftUI
import UniformTypeIdentifiers
import VisionKit

struct VaultDocument: FileDocument {
  static var readableContentTypes: [UTType] { [.json, .plainText] }
  var contents: Data
  init(_ bytes: Data) { contents = bytes }
  init(configuration: ReadConfiguration) throws {
    guard let d = configuration.file.regularFileContents else { throw Portable.failure }
    contents = d
  }
  func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper {
    FileWrapper(regularFileWithContents: contents)
  }
}
extension VaultModel {
  func encryptedBackup(_ profile: Profile, password: String, confirmation: String?) async throws
    -> Data
  {
    guard active == profile, (profile.cloudOwner == nil) == (cloud == nil),
      profile.newerVault == nil, !password.isEmpty
    else { throw Store.failure }
    if cloud == nil {
      guard password.unicodeScalars.count >= 12, let confirmation,
        confirmation.utf8.elementsEqual(password.utf8)
      else {
        throw VaultFailure("Use matching passwords of at least 12 characters.")
      }
    }
    let token = generation
    let client = cloud
    let rows = entries
    let file = try await Task.detached {
      var vault = profile.id
      if let client {
        let snapshot = client.snapshot
        guard snapshot.owner == profile.cloudOwner, let id = UUID(uuidString: snapshot.vault),
          (try? snapshot.passwordMaster(deriveKey(password, snapshot.salt))) == client.mainKey
        else { throw VaultFailure("Check the current vault password.") }
        vault = id
      }
      return try Portable.package(rows, vault: vault, password: password)
    }.value
    try Task.checkCancellation()
    guard token == generation, active == profile, rows == entries,
      try demo || Store.profiles().contains(profile)
    else {
      throw VaultFailure("Your profile changed. Reopen it and export again.")
    }
    return file
  }
}
struct Transfers: View {
  private enum ExportKind: String {
    case backup = "phooey-encrypted"
    case links = "phooey-setup-keys"
    case template = "otp-template"
  }

  @ObservedObject var model: VaultModel
  @Environment(\.dismiss) var dismiss
  @State private var picker = false
  @State private var export = false
  @State private var exportKind = ExportKind.backup
  @State private var confirm = false
  @State private var file: VaultDocument?
  @State private var password = ""
  @State private var again = ""
  @State private var name = ""
  @State private var working = false
  @State private var status = ""
  @State private var pending: Data?
  @Environment(\.colorScheme) var scheme
  var openBackup = false
  var added: () -> Void = {}
  @State private var plan: LinkImport?
  @State private var owner: UUID?
  @State private var warningEntries = [Entry]()
  @State private var task: Task<Void, Never>?
  @State private var reading = false
  private var current: Bool { owner == model.generation }
  private var paper: Color { Color.vaultPaper(scheme) }
  private var detail: Color { Color.authSecondary(scheme == .dark) }
  @State private var links = ""
  @FocusState private var editingLinks: Bool
  @State private var exportForm = false
  var exportName: String {
    let name = exportKind.rawValue
    #if DEBUG && targetEnvironment(simulator)
      if model.demo, let run = ProcessInfo.processInfo.environment["PA_TRANSFER_RUN"],
        let id = UUID(uuidString: run)
      {
        return name + "-" + id.uuidString
      }
    #endif
    return name
  }
  var exportScope: String {
    let count = model.entries.count
    if count == 0 { return "This profile is empty. Export other profiles separately." }
    if count == 1 {
      return "Includes the one account in this profile. Export other profiles separately."
    }
    return "Includes all " + String(count)
      + " accounts, even those hidden by search or filters. Export other profiles separately."
  }
  var passwordType: UITextContentType { model.cloud == nil ? .newPassword : .password }
  var backupFields: some View {
    Section {
      SecureField(
        model.cloud == nil ? "At least 12 characters" : "Current vault password",
        text: $password
      )
      .textContentType(passwordType)
      if model.cloud == nil {
        SecureField("Confirm password", text: $again).textContentType(passwordType)
      }
      Button("Save encrypted backup") { package() }.disabled(
        password.isEmpty || (model.cloud == nil && again.isEmpty))
      Button("Cancel", role: .cancel) {
        exportForm = false
        password = ""
        again = ""
      }
    } header: {
      Text("Backup password")
    } footer: {
      Text(
        model.cloud == nil
          ? "Choose a separate password of at least 12 characters. This won’t change how you open the original profile."
          : "Enter your vault password, even if you used device unlock. The backup keeps this password if you change it later."
      )
    }
  }
  var importMenu: some View {
    Section {
      Button("Choose a file", systemImage: "folder") {
        status = ""
        picker = true
      }.disabled(!links.isEmpty)
      if model.active != nil {
        TextField("Paste links or encrypted backup", text: $links, axis: .vertical)
          .lineLimit(1...4).autocorrectionDisabled().textInputAutocapitalization(.never)
          .focused($editingLinks).privacySensitive().accessibilityIdentifier("setupLinks")
        if !links.isEmpty {
          Button("Clear text", role: .cancel) {
            links = ""
            status = ""
          }
        } else {
          Button("Save OTP template", systemImage: "doc.badge.plus") {
            guard let url = Bundle.main.url(forResource: ExportKind.template.rawValue, withExtension: "txt"),
              let data = try? Data(contentsOf: url)
            else {
              status = "Couldn’t open the OTP template."
              return
            }
            status = ""
            file = VaultDocument(data)
            exportKind = .template
            export = true
          }
        }
      }
    } header: {
      Text(model.active == nil ? "Encrypted backup" : "Import")
    } footer: {
      Text(
        model.active == nil
          ? "Choose a Phooey backup to restore a separate local profile. A recovery code restores access to the current cloud vault."
          : "Backups open as separate profiles. To add accounts here, paste one TOTP link per line or use an .otp or .txt file. Review all accounts, including any marked as deleted.\n\nReplace the sample service, account and setup key in the template. Keep the completed file private."
      ).foregroundStyle(detail)
    }.listRowBackground(paper)
  }
  func reviewSection(_ plan: LinkImport, _ profile: Profile) -> some View {
    let count = plan.additions.count
    let skipped = plan.skipped == 0 ? "" : " · \(plan.skipped) already here"
    return Group {
      Section {
        HStack {
          VStack(alignment: .leading, spacing: 4) {
            Text(profile.name).font(.headline)
            Text((count == 1 ? "1 new account" : "\(count) new accounts") + skipped)
              .font(.subheadline).foregroundStyle(detail)
          }
          Spacer()
          Image(systemName: profile.cloudOwner == nil ? "iphone" : "icloud").foregroundStyle(.tint)
        }.padding(.vertical, 3)
      } header: {
        Text("Adding to")
      }.listRowBackground(paper)
      Section {
        ForEach(plan.additions) { entry in
          VStack(alignment: .leading, spacing: 4) {
            Text(entry.issuer).font(.headline)
            Text(entry.label).font(.subheadline).foregroundStyle(detail)
            if entry.digits != 6 || entry.period != 30 || entry.algorithm != "SHA1" {
              Text("\(entry.algorithm) · \(entry.digits) digits · \(entry.period)s")
                .font(.footnote.monospacedDigit()).foregroundStyle(detail)
            }
          }.padding(.vertical, 3).accessibilityElement(children: .combine)
        }
      } header: {
        Text("Accounts")
      }.listRowBackground(paper)
    }
  }
  @ViewBuilder var sections: some View {
    if !status.isEmpty { Text(status).listRowBackground(paper) }
    if working {
      ProgressView(reading ? "Reading file…" : "Protecting codes…").listRowBackground(paper)
    }
    if let pending {
      Section {
        TextField("New profile name", text: $name)
        Button("Add locked vault", systemImage: "lock.doc") { restore(pending) }
        Button("Cancel", role: .cancel) {
          self.pending = nil
          name = ""
          status = ""
        }
      } header: {
        Text("Imported vault")
      } footer: {
        Text(
          "Open this profile with the backup password to finish restoring it on this device. Existing profiles stay separate."
        ).foregroundStyle(detail)
      }.listRowBackground(paper)
    } else if let plan, let profile = model.active {
      reviewSection(plan, profile)
    } else if exportForm {
      backupFields.listRowBackground(paper)
    } else {
      importMenu
      if let profile = model.active {
        Section {
          Button("Save encrypted backup", systemImage: "lock.doc") {
            status = ""
            exportForm = true
          }
          Button("Transfer as plain text", systemImage: "doc.text") {
            status = ""
            warningEntries = model.entries
            confirm = true
          }.disabled(model.entries.isEmpty)
        } header: {
          Text("Export " + profile.name)
        } footer: {
          Text(
            exportScope
              + " A backup saves a copy. A recovery code restores access to the current cloud vault."
          )
          .foregroundStyle(detail)
        }.listRowBackground(paper)
      }
    }
  }
  var body: some View {
    NavigationStack {
      Form { sections }
        .disabled(working)
        .scrollDismissesKeyboard(.interactively)
        .scrollContentBackground(.hidden).background(Color.vaultCanvas(scheme))
        .navigationTitle(
          plan != nil
            ? "Review import"
            : model.active == nil
              ? "Restore backup"
              : exportForm ? "Encrypted backup" : !links.isEmpty ? "Import" : "Import and export"
        )
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
          if let plan {
            ToolbarItem(placement: .cancellationAction) {
              Button("Cancel") {
                self.plan = nil
                status = ""
              }
            }
            ToolbarItem(placement: .confirmationAction) {
              Button("Add") { commit(plan) }
                .accessibilityLabel(
                  plan.additions.count == 1
                    ? "Add 1 account" : "Add \(plan.additions.count) accounts")
            }
          } else if !links.isEmpty && !exportForm && pending == nil {
            ToolbarItem(placement: .cancellationAction) {
              Button("Cancel") { dismiss() }.disabled(working)
            }
            ToolbarItem(placement: .confirmationAction) {
              Button("Review") {
                editingLinks = false
                let raw = Data(links.utf8)
                review { raw }
              }
              .accessibilityLabel("Review import")
              .disabled(working)
            }
          } else {
            ToolbarItem(placement: .confirmationAction) {
              Button("Done") { dismiss() }.disabled(working)
            }
          }
        }
        .interactiveDismissDisabled(working)
        .onAppear {
          if owner == nil {
            owner = model.generation
            exportForm = openBackup && model.active != nil
          }
        }
        .onChange(of: model.generation) { _, _ in
          if !current {
            clear()
            dismiss()
          }
        }
        .onDisappear { clear() }
        .fileImporter(isPresented: $picker, allowedContentTypes: [.json, .plainText, .data]) {
          result in
          guard current else { return }
          guard case .success(let url) = result else {
            status = "Couldn’t open the file. Try again."
            return
          }
          review { try Self.read(url) }
        }
        .alert("Export all setup keys?", isPresented: $confirm) {
          Button("Export setup keys", role: .destructive) { exportLinks() }
          Button("Cancel", role: .cancel) { warningEntries = [] }
        } message: {
          Text(
            "Anyone with this file can generate every code in this profile. Favorites and domains are omitted.\n\n"
              + exportScope)
        }
        .fileExporter(
          isPresented: $export, document: file, contentTypes: [exportKind == .backup ? .json : .plainText],
          defaultFilename: exportName,
          onCompletion: { result in
            file = nil
            guard current else { return }
            switch result {
            case .success: status = "File saved."
            case .failure: status = "File not saved."
            }
          },
          onCancellation: {
            file = nil
            status = ""
          }
        )
    }
  }
  private func clear() {
    task?.cancel()
    owner = nil
    password = ""
    again = ""
    links = ""
    warningEntries = []
    plan = nil
    pending = nil
    file = nil
    export = false
  }
  private func exportLinks() {
    defer { warningEntries = [] }
    guard current, model.active != nil, !model.lockIfExpired(), !warningEntries.isEmpty,
      warningEntries == model.entries
    else {
      status = "The vault changed. Review the export again."
      return
    }
    guard let links = try? warningEntries.map({ try $0.link }) else {
      status = "Check the accounts before exporting. No file was created."
      return
    }
    file = VaultDocument(Data(links.joined(separator: "\n").utf8))
    exportKind = .links
    export = true
  }
  private nonisolated static func read(_ url: URL) throws -> Data {
    let access = url.startAccessingSecurityScopedResource()
    defer { if access { url.stopAccessingSecurityScopedResource() } }
    let handle = try FileHandle(forReadingFrom: url)
    defer { try? handle.close() }
    var data = Data()
    while let part = try handle.read(upToCount: 65_536), !part.isEmpty {
      try Task.checkCancellation()
      guard data.count + part.count <= 2_500_000 else {
        throw VaultFailure("File too large. The limit is 2.5 MB.")
      }
      data.append(part)
    }
    return data
  }
  private enum Source {
    case backup(Data)
    case links(LinkImport)
  }
  private func review(_ load: @escaping @Sendable () throws -> Data) {
    guard current, !working else { return }
    let before = model.entries
    let opened = model.active != nil
    working = true
    reading = true
    status = ""
    let job = Task.detached { () throws -> Source in
      var data = try load()
      guard data.count <= 2_500_000 else {
        throw VaultFailure("File too large. The limit is 2.5 MB.")
      }
      if data.starts(with: [0xef, 0xbb, 0xbf]) { data.removeFirst(3) }
      if data.first(where: { ![9, 10, 13, 32].contains($0) }) == 123 {
        _ = try Portable.envelope(data)
        return .backup(data)
      }
      guard opened else { throw VaultFailure("Open a profile before importing text links.") }
      return .links(try LinkImport(data, before: before))
    }
    task = Task {
      defer {
        working = false
        reading = false
      }
      do {
        let result = try await withTaskCancellationHandler {
          try await job.value
        } onCancel: {
          job.cancel()
        }
        guard !Task.isCancelled, current, !model.lockIfExpired() else { return }
        links = ""
        switch result {
        case .backup(let data):
          let names = Set(model.profiles.map { $0.name.lowercased() })
          name = "Imported vault"
          var index = 2
          while names.contains(name.lowercased()) {
            name = "Imported vault " + String(index)
            index += 1
          }
          pending = data
        case .links(let batch):
          if batch.additions.isEmpty {
            status = "All accounts are already here."
          } else {
            plan = batch
          }
        }
      } catch {
        guard current, !Task.isCancelled else { return }
        status = (error as? VaultFailure)?.message ?? "Can’t read the selected file."
      }
    }
  }
  private func commit(_ plan: LinkImport) {
    guard current, model.active != nil, !model.lockIfExpired(), model.entries == plan.before else {
      self.plan = nil
      status = "The vault changed. Review your import again."
      return
    }
    do {
      try model.update(plan.before + plan.additions)
      added()
      dismiss()
    } catch { status = error.localizedDescription }
  }
  func package() {
    guard current, !working, let profile = model.active else { return }
    let pass = password
    let confirmation = model.cloud == nil ? again : nil
    let token = model.generation
    password = ""
    again = ""
    working = true
    status = ""
    task = Task {
      defer { working = false }
      do {
        guard token == model.generation else { return }
        let data = try await model.encryptedBackup(
          profile, password: pass, confirmation: confirmation)
        guard current, !Task.isCancelled, token == model.generation, model.active == profile else {
          return
        }
        file = VaultDocument(data)
        exportKind = .backup
        export = true
        exportForm = false
      } catch {
        if token == model.generation { status = error.localizedDescription }
      }
    }
  }
  func restore(_ data: Data) {
    guard current, !model.lockIfExpired() else { return }
    let title = name.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !title.isEmpty, title.count <= 40,
      !model.profiles.contains(where: { $0.name.lowercased() == title.lowercased() })
    else {
      status = "Choose a unique profile name."
      return
    }
    do {
      _ = try Store.stage(data, name: title)
      pending = nil
      model.load()
      dismiss()
      model.close()
      model.reconcile()
    } catch { status = error.localizedDescription }
  }
}

struct ImportedVault: View {
  @ObservedObject var model: VaultModel
  let profile: Profile
  @Environment(\.dismiss) private var dismiss
  @State private var password = ""
  @State private var status = ""
  @State private var working = false
  @State private var removing = false
  @State private var task: Task<Void, Never>?
  var body: some View {
    NavigationStack {
      Form {
        Section {
          Label(profile.name, systemImage: "lock.doc").font(.headline)
          SecureField("Backup password", text: $password).textContentType(.password).onSubmit(
            unlock)
          if !status.isEmpty { Text(status).foregroundStyle(.red) }
          if working {
            ProgressView("Opening backup…")
          } else {
            Button("Unlock imported vault", action: unlock).disabled(password.isEmpty)
          }
        } footer: {
          Text(
            "Use the password from when this file was saved. After the first unlock, this becomes a device-only profile. Anyone with access to this unlocked device can open it unless you turn on device verification."
          )
        }
        Button("Remove imported vault", role: .destructive) { removing = true }
      }.disabled(working).navigationTitle("Imported vault").navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) {
            Button("Cancel") {
              task?.cancel()
              dismiss()
            }
          }
        }
        .interactiveDismissDisabled(working)
        .onDisappear {
          task?.cancel()
          password = ""
        }
        .alert("Remove " + profile.name + "?", isPresented: $removing) {
          Button("Cancel", role: .cancel) {}
          Button("Remove", role: .destructive) {
            do {
              try Store.remove(profile)
              model.load()
              model.reconcile()
              dismiss()
            } catch { status = error.localizedDescription }
          }
        } message: {
          Text(
            "This removes the locked copy from this device. Your original file and other profiles stay available."
          )
        }
    }
  }
  func unlock() {
    guard !working, !password.isEmpty else { return }
    let pass = password
    let token = model.generation
    password = ""
    working = true
    status = ""
    task = Task {
      defer { working = false }
      do {
        let next = try await Store.convert(profile, password: pass) {
          token == model.generation && model.active == nil
        }
        guard token == model.generation, !Task.isCancelled else { return }
        model.load()
        dismiss()
        model.select(next)
      } catch {
        guard token == model.generation, !Task.isCancelled else { return }
        status = "Couldn’t open this backup. Check the export password and file."
      }
    }
  }
}

struct QRScanner: UIViewControllerRepresentable {
  let invalid: () -> Void
  let onScan: (Entry?) -> Void
  class Coordinator: NSObject, DataScannerViewControllerDelegate {
    let action: (Entry?) -> Void
    var gate = SetupScan()
    func failed() {
      guard !gate.finished else { return }
      gate.stop()
      action(nil)
    }
    func dataScanner(
      _ dataScanner: DataScannerViewController,
      becameUnavailableWithError error: DataScannerViewController.ScanningUnavailable
    ) {
      failed()
    }
    let invalid: () -> Void
    init(_ action: @escaping (Entry?) -> Void, _ invalid: @escaping () -> Void) {
      self.action = action
      self.invalid = invalid
    }
    func dataScanner(
      _ dataScanner: DataScannerViewController, didAdd addedItems: [RecognizedItem],
      allItems: [RecognizedItem]
    ) {
      for item in addedItems {
        guard case .barcode(let code) = item else { continue }
        switch gate.accept(code.payloadStringValue) {
        case .ignore: return
        case .unrelated: invalid()
        case .review(let entry):
          dataScanner.stopScanning()
          action(entry)
          return
        }
      }
    }
  }
  func makeCoordinator() -> Coordinator { Coordinator(onScan, invalid) }
  func makeUIViewController(context: Context) -> DataScannerViewController {
    let scanner = DataScannerViewController(
      recognizedDataTypes: [.barcode(symbologies: [.qr])], recognizesMultipleItems: false)
    let coordinator = context.coordinator
    scanner.delegate = coordinator
    Task { @MainActor [weak coordinator, weak scanner] in
      let allowed = await AVCaptureDevice.requestAccess(for: .video)
      guard let coordinator, let scanner, !coordinator.gate.finished else { return }
      guard allowed && DataScannerViewController.isAvailable else {
        coordinator.failed()
        return
      }
      do { try scanner.startScanning() } catch { coordinator.failed() }
    }
    return scanner
  }
  func updateUIViewController(_ controller: DataScannerViewController, context: Context) {}
  static func dismantleUIViewController(_ c: DataScannerViewController, coordinator: Coordinator) {
    coordinator.gate.stop()
    c.delegate = nil
    c.stopScanning()
  }
}
