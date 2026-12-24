import AVFoundation
import SwiftUI
import UniformTypeIdentifiers
import VisionKit

struct Editor: View {
  @Environment(\.dismiss) private var dismiss
  @State var value: Entry
  @State var sites: String
  @State var error: String?
  @State var scanning = false
  @State var started = false
  @State private var cameraUnavailable = false
  @State private var cameraDenied = false
  @Environment(\.openURL) var openURL
  @Environment(\.scenePhase) var phase
  func refreshCamera() {
    let status = AVCaptureDevice.authorizationStatus(for: .video)
    cameraDenied = status == .denied
    cameraUnavailable =
      !DataScannerViewController.isSupported || status == .restricted || cameraDenied
      || (status == .authorized && !DataScannerViewController.isAvailable)
  }
  func scan() {
    refreshCamera()
    guard !cameraUnavailable else { return }
    scanHint = "Scan the setup QR code in the service’s two-factor settings."
    scanID = UUID()
    scanning = true
  }
  @State var scanHint = "Scan the setup QR code in the service’s two-factor settings."
  @State var link = ""
  @State private var pasting = false
  @State private var chooseImage = false
  @State private var reading: UUID?
  @State private var imageError: String?
  @State private var scanID = UUID()
  func review(_ entry: Entry) {
    value = entry
    supplied = true
    sites = ""
    link = ""
    error = nil
    imageError = nil
    pasting = false
  }
  func openImage() {
    #if DEBUG && targetEnvironment(simulator)
      // The UI test supplies a generated PNG in place of a Files picker selection.
      if CommandLine.arguments.contains("-sample"),
        let payload = ProcessInfo.processInfo.environment["PA_TEST_QR"],
        let bytes = Data(base64Encoded: payload)
      {
        readImage { try SetupImage.decode(bytes) }
        return
      }
    #endif
    chooseImage = true
  }
  func readImage(_ decode: @escaping @Sendable () throws -> Entry) {
    let token = UUID()
    reading = token
    imageError = nil
    Task {
      defer { if reading == token { reading = nil } }
      do {
        let entry = try await Task.detached(priority: .userInitiated) {
          try decode()
        }.value
        guard token == reading, !Task.isCancelled else { return }
        review(entry)
      } catch {
        guard token == reading else { return }
        imageError = (error as? VaultFailure)?.message ?? SetupImage.unreadable.message
      }
    }
  }
  @State var supplied: Bool
  let isNew: Bool
  let save: (Entry) throws -> Void
  init(entry: Entry, isNew: Bool, save: @escaping (Entry) throws -> Void) {
    _value = State(initialValue: entry)
    _supplied = State(initialValue: isNew && !entry.seed.isEmpty)
    _sites = State(initialValue: entry.domains.joined(separator: ", "))
    self.isNew = isNew
    self.save = save
  }
  var body: some View {
    NavigationStack {
      Form {
        if isNew {
          Section {
            if cameraDenied {
              Button("Open camera settings", systemImage: "gear") {
                if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
              }
            } else if DataScannerViewController.isSupported && !cameraUnavailable {
              Button(
                supplied ? "Scan another code" : "Scan QR code", systemImage: "qrcode.viewfinder"
              ) { scan() }
            }
            Button("Open QR image", systemImage: "photo") { openImage() }
            if reading != nil { ProgressView("Reading QR code…") }
            if let imageError { Text(imageError).foregroundStyle(.red) }
            DisclosureGroup("Paste a setup link", isExpanded: $pasting) {
              SecureField("otpauth://totp/…", text: $link).textInputAutocapitalization(.never)
              Button("Review link") {
                do {
                  guard link.utf8.count <= 8192 else { throw SetupImage.unreadable }
                  review(try Entry.parse(link.trimmingCharacters(in: .whitespacesAndNewlines)))
                } catch { imageError = "Check the TOTP setup link and try again." }
              }
            }
          } footer: {
            if supplied {
              Text(
                "Review the account before saving. The setup code determines the algorithm, digits and refresh period."
              )
            } else if cameraUnavailable {
              Text(
                cameraDenied
                  ? "Allow Camera in Settings to scan a QR code. You can also paste a setup link or enter the key below."
                  : "QR scanning is unavailable. Find the setup key in the service’s two-factor settings, then paste the link or enter the key below."
              )
            }
          }
        }
        Section("Account") {
          TextField("Service", text: $value.issuer)
          TextField("Email or username", text: $value.account).textInputAutocapitalization(.never)
          if isNew && !supplied {
            SecureField("Setup key", text: $value.seed).textInputAutocapitalization(.never)
          }
          Toggle("Favorite", isOn: $value.favorite)
        }
        Section {
          TextField("login.example.com", text: $sites, axis: .vertical).textInputAutocapitalization(
            .never
          ).keyboardType(.URL).accessibilityIdentifier("approvedDomains")
        } header: {
          Text("AutoFill domains")
        } footer: {
          Text("Use exact domains, separated by commas. Each subdomain needs its own approval.")
        }
        if supplied {
          Section("Code settings") {
            Text(
              value.algorithm + " · " + String(value.digits) + " digits · " + String(value.period)
                + "s")
            Button("Enter a key manually") {
              value = Entry()
              supplied = false
              sites = ""
              link = ""
              imageError = nil
              error = nil
            }
          }
        } else if isNew {
          DisclosureGroup("Code settings") {
            Picker("Algorithm", selection: $value.algorithm) {
              ForEach(["SHA1", "SHA256", "SHA512"], id: \.self) { Text($0) }
            }
            Picker("Digits", selection: $value.digits) {
              Text("6").tag(6)
              if value.digits == 7 { Text("7").tag(7) }
              Text("8").tag(8)
            }
            Stepper("Refresh every \(value.period)s", value: $value.period, in: 15...120)
          }
        }
        if let error { Text(error).foregroundStyle(.red) }
      }.autocorrectionDisabled()
        .disabled(reading != nil)
        .fileImporter(isPresented: $chooseImage, allowedContentTypes: [.png, .jpeg]) { result in
          switch result {
          case .success(let url): readImage { try SetupImage.read(url) }
          case .failure(let e):
            if (e as? CocoaError)?.code != .userCancelled {
              imageError = SetupImage.unreadable.message
            }
          }
        }
        .onDisappear {
          reading = nil
          scanID = UUID()
        }
        .onAppear {
          guard isNew && !started else { return }
          started = true
          refreshCamera()
          if value.seed.isEmpty { scan() }
        }.onChange(of: phase) { _, state in
          if state == .active && isNew { refreshCamera() }
          if state == .background {
            scanning = false
            chooseImage = false
            scanID = UUID()
            reading = nil
            link = ""
          }
        }
        .sheet(isPresented: $scanning) {
          let token = scanID
          NavigationStack {
            QRScanner(invalid: {
              guard scanning, scanID == token else { return }
              scanHint = "This isn’t a TOTP setup code. Try the QR code from two-factor settings."
            }) { result in
              guard scanning, scanID == token else { return }
              scanning = false
              if let result {
                review(result)
              } else {
                refreshCamera()
                cameraUnavailable = true
              }
            }.safeAreaInset(edge: .bottom) {
              Text(scanHint).padding().frame(maxWidth: .infinity).background(.regularMaterial)
            }
            .navigationTitle("Scan setup code").navigationBarTitleDisplayMode(.inline)
            .toolbar {
              ToolbarItem(placement: .cancellationAction) {
                Button("Cancel") { scanning = false }
              }
              ToolbarItem(placement: .confirmationAction) {
                Button("Enter manually") { scanning = false }
              }
            }
          }
        }
        .navigationTitle(isNew ? "Add account" : "Edit account").navigationBarTitleDisplayMode(
          .inline
        )
        .toolbar {
          ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
          ToolbarItem(placement: .confirmationAction) {
            Button("Save") {
              do {
                var edited = value
                edited.domains =
                  sites.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                  ? [] : sites.components(separatedBy: ",")
                edited.modifiedAt = Int64(Date().timeIntervalSince1970 * 1000)
                try edited.validate()
                if edited.domains != value.domains { edited.binding = UUID() }
                try save(edited)
                dismiss()
              } catch { self.error = error.localizedDescription }
            }.disabled(reading != nil)
          }
        }
    }
  }
}
