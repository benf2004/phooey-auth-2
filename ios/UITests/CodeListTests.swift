import CoreImage
import UIKit
import XCTest

// Use a disposable simulator. List tests use an in-memory sample.
// The restore test creates its own synthetic profiles and removes them on success.
@MainActor
final class CodeListTests: XCTestCase {
  enum VaultTestFailure: Error { case passwordPolicy, reviewUnavailable }
  let app = XCUIApplication()

  func open(_ extra: [String] = []) {
    continueAfterFailure = false
    app.launchArguments = ["-sample", "-compact", "-AppleLanguages", "(en)"] + extra
    app.launch()
    XCTAssertTrue(app.buttons["vaultMore"].firstMatch.waitForExistence(timeout: 15))
  }
  func row(_ text: String) -> XCUIElement {
    app.buttons.matching(NSPredicate(format: "label CONTAINS %@", text)).firstMatch
  }
  func tap(_ text: String) {
    let button = app.buttons[text == "More" ? "vaultMore" : text].firstMatch
    guard button.waitForExistence(timeout: 5) else { return XCTFail("No button " + text) }
    if text == "More" {
      guard button.wait(for: \.isHittable, toEqual: true, timeout: 5)
      else { return XCTFail("Vault menu was not available for interaction.") }
    }
    button.tap()
  }
  func saveAutoFillScreen(_ name: String) {
    let image = XCTAttachment(screenshot: app.screenshot())
    image.name = "AutoFill-" + name
    image.lifetime = .keepAlways
    add(image)
  }
  func testAutoFillMidnightCancel() {
    continueAfterFailure = false
    let initial = XCUIDevice.shared.appearance
    defer { XCUIDevice.shared.appearance = initial }
    XCUIDevice.shared.appearance = .dark
    app.launchArguments = ["-test-fill-sheet", "-AppleLanguages", "(en)"]
    app.launch()
    let home = "Verify for home@example.test"
    XCTAssertTrue(app.buttons[home].firstMatch.waitForExistence(timeout: 12))
    saveAutoFillScreen("Midnight")
    tap(home)
    XCTAssertTrue(app.secureTextFields["Vault password"].firstMatch.waitForExistence(timeout: 5))
    saveAutoFillScreen("Unlock")
    tap("Cancel")
    XCTAssertTrue(app.staticTexts["Request canceled"].waitForExistence(timeout: 5))
  }
  func testAutoFillNoProfiles() {
    continueAfterFailure = false
    app.launchArguments = ["-test-fill-sheet", "-test-fill-empty", "-AppleLanguages", "(en)"]
    app.launch()
    XCTAssertTrue(app.staticTexts["No profiles available"].firstMatch.waitForExistence(timeout: 8))
    XCTAssertFalse(row("Fill Example").exists)
    saveAutoFillScreen("Empty")
    tap("Cancel")
    XCTAssertTrue(app.staticTexts["Request canceled"].waitForExistence(timeout: 5))
  }
  func testAutoFillSearch() {
    continueAfterFailure = false
    let initial = XCUIDevice.shared.appearance
    defer { XCUIDevice.shared.appearance = initial }
    XCUIDevice.shared.appearance = .dark
    app.launchArguments = ["-test-fill-sheet", "-test-fill-many", "-AppleLanguages", "(en)"]
    app.launch()
    let field = app.textFields["Search accounts"].firstMatch
    let password = app.secureTextFields["Vault password"].firstMatch
    func openProfile(_ name: String, _ value: String) {
      tap("Verify for " + name)
      XCTAssertFalse(field.exists)
      XCTAssertTrue(password.waitForExistence(timeout: 6))
      password.tap()
      password.typeText(value + "\n")
      XCTAssertTrue(field.waitForExistence(timeout: 8))
      XCTAssertFalse(app.buttons["Clear search"].firstMatch.exists)
    }
    openProfile("home@example.test", "disposable home 123")
    field.tap()
    field.typeText("private\n")
    XCTAssertTrue(app.staticTexts["No matches in this list. Try another service or account."].firstMatch.waitForExistence(timeout: 5))
    XCTAssertFalse(row("Fill Private").exists)
    XCTAssertFalse(row("Fill Example").exists)
    tap("Clear search")
    XCTAssertTrue(row("Fill Example").waitForExistence(timeout: 4))
    saveAutoFillScreen("Browse")
    field.tap()
    field.typeText("NORTH design\n")
    XCTAssertTrue(row("Fill Northstar, design@example.test, home@example.test").waitForExistence(timeout: 4))
    XCTAssertFalse(row("Fill Example").exists)
    XCTAssertFalse(row("support@example.test").exists)
    saveAutoFillScreen("Search")
    tap("Switch profile")
    XCTAssertTrue(app.buttons["Verify for work@example.test"].firstMatch.waitForExistence(timeout: 5))
    XCTAssertFalse(field.exists)
    XCTAssertFalse(row("Fill Northstar").exists)
    openProfile("work@example.test", "disposable work 456")
    XCTAssertTrue(row("Fill Studio").waitForExistence(timeout: 4))
    field.tap()
    field.typeText("studio team\n")
    XCTAssertTrue(row("Fill Studio, Team, work@example.test").waitForExistence(timeout: 4))
    XCTAssertFalse(row("Fill Northstar").exists)
    row("Fill Studio").tap()
    XCTAssertTrue(app.staticTexts["Verified fresh Studio code"].waitForExistence(timeout: 6))
  }
  func testAutoFillSelection() {
    continueAfterFailure = false
    app.launchArguments = ["-test-fill-sheet", "-AppleLanguages", "(en)"]
    app.launch()
    let home = "Verify for home@example.test"
    let work = "Verify for work@example.test"
    func unlock(_ password: String) {
      let field = app.secureTextFields["Vault password"].firstMatch
      XCTAssertTrue(field.waitForExistence(timeout: 5))
      field.tap()
      field.typeText(password + "\n")
    }
    XCTAssertTrue(app.buttons[home].firstMatch.waitForExistence(timeout: 12))
    XCTAssertTrue(app.staticTexts["login.example.test"].firstMatch.exists)
    saveAutoFillScreen("Mist")
    tap(home)
    unlock("disposable home 123")
    let personal = row("Fill Example")
    XCTAssertTrue(personal.waitForExistence(timeout: 8))
    XCTAssertFalse(row("Fill Private").exists)
    XCTAssertFalse(row("Fill Studio").exists)
    saveAutoFillScreen("Account")
    tap("Switch profile")
    XCTAssertTrue(app.buttons[work].firstMatch.waitForExistence(timeout: 4))
    XCTAssertFalse(personal.exists)
    tap(work)
    unlock("disposable work 456")
    let studio = row("Fill Studio")
    XCTAssertTrue(studio.waitForExistence(timeout: 8))
    XCTAssertFalse(personal.exists)
    studio.tap()
    XCTAssertTrue(app.staticTexts["Verified fresh Studio code"].waitForExistence(timeout: 6))
  }

  func testAccessibleProfilePicker() {
    continueAfterFailure = false
    app.launchArguments = [
      "-sample-profiles", "-UIPreferredContentSizeCategoryName",
      "UICTContentSizeCategoryAccessibilityXXXL",
    ]
    app.launch()
    let first = row("maya@work.test")
    let local = row("Personal")
    let last = row("design-team-london-studio@example.test")
    XCTAssertTrue(first.waitForExistence(timeout: 8))
    XCTAssertTrue(first.label.contains("Signed out"))
    XCTAssertTrue(local.label.contains("On this device"))
    XCTAssertFalse(first.frame.intersects(local.frame))
    XCTAssertFalse(local.frame.intersects(last.frame))
    XCTAssertGreaterThan(first.frame.height, 120)
    XCTAssertGreaterThan(last.frame.height, first.frame.height)
    XCTAssertGreaterThanOrEqual(first.frame.minX, 0)
    XCTAssertLessThanOrEqual(last.frame.maxX, app.frame.maxX)
    XCTAssertFalse(row("GitHub").exists)
    XCTAssertFalse(app.buttons["Use Mist"].exists || app.buttons["Use Midnight"].exists)
    first.tap()
    XCTAssertTrue(app.buttons["Add account"].firstMatch.waitForExistence(timeout: 5))
  }
  func testDeviceOnlyReturnAndBackup() throws {
    continueAfterFailure = false
    let suffix = String(UUID().uuidString.prefix(6))
    app.launchArguments = ["-AppleLanguages", "(en)"]
    app.launch()
    if app.buttons["Add profile"].firstMatch.waitForExistence(timeout: 3) { tap("Add profile") }
    tap("Use on this device")
    let field = app.textFields["Profile name"].firstMatch
    XCTAssertTrue(field.waitForExistence(timeout: 5))
    XCTAssertEqual(field.value as? String, "Personal")
    XCTAssertTrue(app.buttons["Create profile"].exists)
    func capture(_ label: String) {
      let view = XCTAttachment(screenshot: app.screenshot())
      view.name = label
      view.lifetime = .keepAlways
      add(view)
    }
    capture("New local profile")
    field.tap()
    field.typeText(suffix)
    let title = try XCTUnwrap(field.value as? String)
    XCTAssertTrue(title.contains(suffix))
    field.typeText("\n")
    let menu = app.buttons["vaultMore"].firstMatch
    XCTAssertTrue(menu.waitForExistence(timeout: 8))
    func background() {
      XCUIDevice.shared.press(.home)
      app.activate()
    }
    background()
    XCTAssertTrue(row(title).waitForExistence(timeout: 6))
    XCTAssertFalse(menu.exists)
    row(title).tap()
    tap("More")
    tap("Privacy and AutoFill")
    let toggle = app.switches["Reopen on return"].firstMatch
    XCTAssertTrue(toggle.waitForExistence(timeout: 5))
    XCTAssertEqual(toggle.value as? String, "0")
    toggle.coordinate(withNormalizedOffset: CGVector(dx: 0.92, dy: 0.5)).tap()
    XCTAssertEqual(toggle.value as? String, "1")
    capture("Privacy and AutoFill")
    tap("Save encrypted backup")
    let backup = app.secureTextFields["At least 12 characters"].firstMatch
    XCTAssertTrue(backup.waitForExistence(timeout: 6))
    background()
    XCTAssertTrue(menu.waitForExistence(timeout: 6))
    XCTAssertFalse(backup.exists)
    tap("More")
    tap("Hide codes")
    XCTAssertTrue(row(title).waitForExistence(timeout: 5))
    background()
    XCTAssertTrue(row(title).waitForExistence(timeout: 6))
    XCTAssertFalse(menu.exists)
    row(title).tap()
    tap("More")
    tap("Privacy and AutoFill")
    XCTAssertTrue(toggle.waitForExistence(timeout: 5))
    XCTAssertEqual(toggle.value as? String, "1")
    tap("Remove profile from device")
    tap("Remove " + title)
    XCTAssertTrue(app.buttons["Sign in"].firstMatch.waitForExistence(timeout: 5))
    XCTAssertFalse(row(title).exists)
  }
  func testSignInAndSpacing() {
    app.launch()
    if app.buttons["Add profile"].firstMatch.waitForExistence(timeout: 2) { tap("Add profile") }
    tap("Sign in")
    XCTAssertTrue(app.textFields["Email"].waitForExistence(timeout: 4))
    XCTAssertTrue(app.secureTextFields["Password"].exists)
    let sign = XCTAttachment(screenshot: app.screenshot())
    sign.name = "ios-sign-in"
    sign.lifetime = .keepAlways
    add(sign)
    app.swipeDown()
    tap("Sign in")
    XCTAssertTrue(app.staticTexts["Enter a valid email address."].waitForExistence(timeout: 4))
    tap("Use recovery code")
    tap("Cancel")
    open()
    tap("Use spacious spacing")
    tap("Use compact spacing")
  }
  func testEmptyVaultActions() {
    open(["-sample-empty"])
    XCTAssertTrue(app.staticTexts["No codes yet"].waitForExistence(timeout: 5))
    let add = app.buttons["emptyAdd"].firstMatch
    XCTAssertTrue(add.isHittable)
    XCTAssertGreaterThanOrEqual(add.frame.height, 44)
    tap("More")
    XCTAssertTrue(app.buttons["Manage accounts"].firstMatch.waitForExistence(timeout: 5))
    tap("Manage accounts")
    XCTAssertTrue(add.wait(for: \.isHittable, toEqual: true, timeout: 5))
    add.tap()
    XCTAssertTrue(app.buttons["Cancel"].firstMatch.waitForExistence(timeout: 6))
    tap("Cancel")
    XCTAssertTrue(app.staticTexts["No codes yet"].waitForExistence(timeout: 5))
  }
  func testCopyFilterAndCancel() {
    open()
    let studio = row("studio@work.test")
    XCTAssertTrue(studio.waitForExistence(timeout: 5))
    studio.tap()
    XCTAssertEqual(studio.value as? String, "Copied")
    tap("Favorites")
    XCTAssertFalse(studio.exists)
    XCTAssertTrue(row("GitHub").exists)
    tap("All codes")
    let search = app.textFields.firstMatch
    search.tap()
    search.typeText("studio")
    XCTAssertTrue(studio.exists)
    XCTAssertFalse(row("Cloudflare").exists)
    tap("Clear")
    studio.press(forDuration: 1)
    tap("Favorite")
    tap("Favorites")
    XCTAssertTrue(studio.waitForExistence(timeout: 3))
    studio.press(forDuration: 1)
    tap("Remove")
    XCTAssertTrue(
      app.alerts.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "studio@work.test"))
        .firstMatch.waitForExistence(timeout: 3))
    tap("Cancel")
    XCTAssertEqual(
      app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "GitHub,")).count, 2)
    XCTAssertTrue(studio.exists)
    studio.press(forDuration: 1)
    tap("Edit")
    let domain = app.descendants(matching: .any)["approvedDomains"].firstMatch
    XCTAssertTrue(domain.waitForExistence(timeout: 5))
    domain.tap()
    domain.typeText("login.example.test")
    tap("Save")
    XCTAssertTrue(studio.waitForExistence(timeout: 5))
    studio.press(forDuration: 1)
    tap("Edit")
    XCTAssertTrue(domain.waitForExistence(timeout: 5))
    XCTAssertEqual(domain.value as? String, "login.example.test")
    tap("Cancel")
  }
  func testSidebarRotation() throws {
    open()
    try XCTSkipUnless(app.frame.width >= 700, "Full-size iPad only")
    defer { XCUIDevice.shared.orientation = .portrait }
    tap("Favorites")
    for orientation in [
      UIDeviceOrientation.landscapeLeft, .portraitUpsideDown, .landscapeRight, .portrait,
    ] {
      XCUIDevice.shared.orientation = orientation
      let landscape = orientation.isLandscape
      let changed = expectation(
        for: NSPredicate(block: { _, _ in
          let bounds = MainActor.assumeIsolated { self.app.frame }
          return (bounds.width > bounds.height) == landscape
        }), evaluatedWith: app)
      wait(for: [changed], timeout: 7)
      XCTAssertTrue(app.buttons["All codes"].firstMatch.isHittable)
      XCTAssertTrue(app.buttons["Add account"].firstMatch.isHittable)
      XCTAssertTrue(row("Cloudflare").isHittable)
      XCTAssertFalse(row("Figma").exists)
      if orientation == .landscapeLeft {
        let screen = XCUIScreen.main.screenshot()
        XCTAssertGreaterThan(screen.image.size.width, screen.image.size.height)
        let capture = XCTAttachment(screenshot: screen)
        capture.name = "Phooey Auth iPad landscape"
        capture.lifetime = .keepAlways
        add(capture)
      }
    }
    tap("All codes")
    XCTAssertTrue(row("Figma").waitForExistence(timeout: 4))
  }
  func testLargeText() {
    open([
      "-sample-wide", "-UIPreferredContentSizeCategoryName",
      "UICTContentSizeCategoryAccessibilityXXXL",
    ])
    if app.buttons["Code filter"].exists { tap("Code filter") }
    tap("Favorites")
    XCTAssertTrue(row("Cloudflare").exists)
    let digits = (row("Cloudflare").value as? String)?.split(separator: ",").first?.filter(
      \.isNumber)
    XCTAssertEqual(digits?.count, 8)
    XCTAssertFalse(row("Figma").exists)
    let add = app.buttons["Add account"].firstMatch
    let more = app.buttons["vaultMore"].firstMatch
    XCTAssertTrue(add.isHittable && more.isHittable)
    XCTAssertFalse(add.frame.intersects(more.frame))
  }
  #if targetEnvironment(simulator)
    func testBackupAfterRotation() async throws {
      let session = URLSession(configuration: .ephemeral)
      defer { session.invalidateAndCancel() }
      func request(_ step: String) async throws -> String {
        var req = URLRequest(url: URL(string: "http://127.0.0.1:8797/" + step)!, timeoutInterval: 6)
        req.httpMethod = "POST"
        req.setValue("web-phone-v1", forHTTPHeaderField: "X-Phooey-Test")
        let (data, response) = try await session.data(for: req)
        guard (response as? HTTPURLResponse)?.statusCode == 200, data.count <= 5000 else {
          throw URLError(.badServerResponse)
        }
        return String(decoding: data, as: UTF8.self)
      }
      guard let input = try? await request("backup"),
        input.hasPrefix("{\"format\":\"phooey-encrypted\""),
        !input.contains("\n")
      else { throw XCTSkip("Run tests/paired.mjs with --backup-only.") }
      open()
      tap("More")
      tap("Import and export")
      let field = app.descendants(matching: .any)["setupLinks"].firstMatch
      XCTAssertTrue(field.waitForExistence(timeout: 6))
      field.tap()
      field.typeText(input)
      let review = app.navigationBars.buttons["Review import"].firstMatch
      guard review.waitForExistence(timeout: 5),
        review.wait(for: \.isHittable, toEqual: true, timeout: 5)
      else { throw VaultTestFailure.reviewUnavailable }
      review.tap()
      let name = app.textFields["New profile name"].firstMatch
      XCTAssertTrue(name.waitForExistence(timeout: 6))
      let prefix = try XCTUnwrap(name.value as? String)
      XCTAssertTrue(prefix.hasPrefix("Imported vault"))
      let suffix = " " + UUID().uuidString.prefix(6)
      name.tap()
      name.typeText(String(suffix))
      let title = prefix + suffix
      tap("Add locked vault")
      let profile = row(title)
      XCTAssertTrue(profile.waitForExistence(timeout: 6))
      XCTAssertTrue(profile.label.contains("Locked"))
      profile.tap()
      let password = app.secureTextFields["Backup password"].firstMatch
      func unlock(_ value: String) {
        XCTAssertTrue(password.waitForExistence(timeout: 5))
        password.tap()
        password.typeText(value)
        tap("Unlock imported vault")
      }
      unlock("updated vault only 4567")
      let error = app.staticTexts.matching(
        NSPredicate(format: "label BEGINSWITH %@", "Couldn’t open this backup")
      ).firstMatch
      XCTAssertTrue(error.waitForExistence(timeout: 7))
      XCTAssertFalse(row("studio@example.test").exists)
      unlock("sample vault only 1234")
      let service = row("studio@example.test")
      XCTAssertTrue(service.waitForExistence(timeout: 8))
      XCTAssertTrue(row("hidden@example.test").exists)
      tap("Favorites")
      XCTAssertTrue(service.exists)
      XCTAssertFalse(row("hidden@example.test").exists)
      service.press(forDuration: 1)
      tap("Edit")
      let domain = app.descendants(matching: .any)["approvedDomains"].firstMatch
      XCTAssertTrue(domain.waitForExistence(timeout: 5))
      XCTAssertEqual(domain.value as? String, "login.example.test")
      tap("Cancel")
      tap("More")
      tap("Privacy and AutoFill")
      tap("Remove profile from device")
      tap("Remove " + title)
      _ = try await request("finish")
    }

    func testFilesTransfer() throws {
      let run = UUID().uuidString
      app.launchEnvironment["PA_TRANSFER_RUN"] = run
      open(["-sample-wide"])
      tap("Favorites")
      tap("More")
      tap("Import and export")
      tap("Transfer as plain text")
      tap("Export setup keys")
      let save = app.buttons["Save"].firstMatch
      XCTAssertTrue(save.waitForExistence(timeout: 10))
      guard
        app.staticTexts["On My iPhone"].firstMatch.exists
          || app.navigationBars["On My iPhone"].firstMatch.exists
      else {
        tap("Cancel")
        throw XCTSkip("Choose On My iPhone in the disposable simulator.")
      }
      save.tap()
      XCTAssertTrue(app.staticTexts["File saved."].firstMatch.waitForExistence(timeout: 7))
      app.terminate()
      open(["-sample-empty"])
      tap("More")
      tap("Import and export")
      tap("Choose a file")
      let copy = app.descendants(matching: .any).matching(
        NSPredicate(format: "label BEGINSWITH %@", "phooey-setup-keys-" + run)
      ).firstMatch
      XCTAssertTrue(copy.waitForExistence(timeout: 10))
      copy.tap()
      tap("Add 8 accounts")
      let item = row("Cloudflare")
      XCTAssertTrue(item.waitForExistence(timeout: 5))
      let digits = (item.value as? String ?? "").prefix(while: { $0 != "," }).filter(\.isNumber)
      XCTAssertEqual(digits.count, 8)
      XCTAssertTrue(row("studio@work.test").exists)
      tap("Favorites")
      XCTAssertFalse(item.exists)
      XCTAssertFalse(row("GitHub").exists)
    }

    func testTransferReview() throws {
      open()
      tap("Favorites")
      tap("More")
      tap("Import and export")
      tap("Transfer as plain text")
      let warning = app.alerts.firstMatch
      XCTAssertTrue(warning.waitForExistence(timeout: 5))
      XCTAssertTrue(
        warning.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "all 8 accounts"))
          .firstMatch.exists)
      warning.buttons["Cancel"].tap()
      XCTAssertTrue(app.buttons["Choose a file"].firstMatch.waitForExistence(timeout: 4))
      let seed = "JBSWY3DPEHPK3PXP"
      let existing = "otpauth://totp/Cloudflare:maya@work.test?secret=" + seed
      let extra = "otpauth://totp/Archive:Summer?secret=" + seed + "&digits=7"
      let input = app.descendants(matching: .any)["setupLinks"].firstMatch
      for adding in [false, true] {
        XCTAssertTrue(input.waitForExistence(timeout: 5))
        input.tap()
        input.typeText(existing + "\n" + extra)
        tap("Review import")
        let addOne = app.buttons["Add 1 account"].firstMatch
        XCTAssertTrue(addOne.waitForExistence(timeout: 6))
        XCTAssertTrue(app.staticTexts["1 new account · 1 already here"].firstMatch.exists)
        XCTAssertFalse(
          app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", seed)).firstMatch.exists
        )
        if adding {
          addOne.tap()
        } else {
          let capture = XCTAttachment(screenshot: app.screenshot())
          capture.name = "Review-Import"
          capture.lifetime = .keepAlways
          add(capture)
          tap("Cancel")
          tap("Done")
          XCTAssertTrue(app.buttons["vaultMore"].firstMatch.waitForExistence(timeout: 5))
          tap("All codes")
          XCTAssertFalse(row("Archive, Summer").exists)
          tap("Favorites")
          tap("More")
          tap("Import and export")
        }
      }
      let added = row("Archive, Summer")
      XCTAssertTrue(added.waitForExistence(timeout: 6))
      let digits = (added.value as? String ?? "").prefix(while: { $0 != "," }).filter(\.isNumber)
      XCTAssertEqual(digits.count, 7)
      XCTAssertTrue(row("Figma").exists)
    }
    func testQRImageReview() throws {
      let text =
        "otpauth://totp/Studio%3Amaya%2Bqa%40example.test?digits=7&algorithm=SHA256&secret=JBSWY3DPEHPK3PXP&period=45"
      let filter = try XCTUnwrap(
        CIFilter(
          name: "CIQRCodeGenerator",
          parameters: [
            "inputMessage": Data(text.utf8), "inputCorrectionLevel": "M",
          ]))
      let qr = try XCTUnwrap(filter.outputImage).transformed(by: CGAffineTransform(scaleX: 8, y: 8))
      let base = CIImage(color: .white).cropped(to: qr.extent.insetBy(dx: -50, dy: -50))
      let png = try XCTUnwrap(
        CIContext().pngRepresentation(
          of: qr.composited(over: base),
          format: .RGBA8, colorSpace: CGColorSpaceCreateDeviceRGB()))
      app.launchEnvironment["PA_TEST_QR"] = png.base64EncodedString()
      open()
      let account = row("maya+qa@example.test")
      for adding in [false, true] {
        tap("Add account")
        XCTAssertTrue(app.secureTextFields["Setup key"].firstMatch.waitForExistence(timeout: 5))
        tap("Open QR image")
        let settings = app.staticTexts["SHA256 · 7 digits · 45s"].firstMatch
        XCTAssertTrue(settings.waitForExistence(timeout: 8))
        XCTAssertFalse(app.secureTextFields["Setup key"].firstMatch.exists)
        XCTAssertEqual(app.textFields["Service"].firstMatch.value as? String, "Studio")
        XCTAssertEqual(
          app.textFields["Email or username"].firstMatch.value as? String, "maya+qa@example.test")
        if !adding {
          let capture = XCTAttachment(screenshot: app.screenshot())
          capture.name = "QR-Review"
          capture.lifetime = .keepAlways
          add(capture)
          tap("Cancel")
          XCTAssertTrue(app.buttons["Add account"].firstMatch.waitForExistence(timeout: 5))
          XCTAssertFalse(account.exists)
        } else {
          let domain = app.descendants(matching: .any)["approvedDomains"].firstMatch
          domain.tap()
          domain.typeText("login.example.test")
          tap("Save")
          XCTAssertTrue(account.waitForExistence(timeout: 5))
          let digits = (account.value as? String ?? "").prefix(while: { $0 != "," }).filter(
            \.isNumber)
          XCTAssertEqual(digits.count, 7)
        }
      }
    }
  #endif
  func testEditorIdleLock() {
    open(["-sample-idle"])
    tap("Add account")
    let service = app.textFields["Service"].firstMatch
    XCTAssertTrue(service.waitForExistence(timeout: 4))
    service.tap()
    for part in ["P", "h", "o"] {
      Thread.sleep(forTimeInterval: 2.6)
      XCTAssertTrue(service.exists)
      service.typeText(part)
    }
    XCTAssertEqual(service.value as? String, "Pho")
    XCTAssertTrue(service.waitForNonExistence(timeout: 10))
    XCTAssertFalse(row("Cloudflare").exists)
    XCTAssertTrue(app.buttons["Sign in"].exists || app.buttons["Add profile"].exists)
  }
  func testManualSetupAndBackground() {
    open()
    tap("Add account")
    let service = app.textFields["Service"]
    XCTAssertTrue(service.waitForExistence(timeout: 5))
    service.tap()
    service.typeText("Demo")
    let seed = app.secureTextFields["Setup key"]
    seed.tap()
    seed.typeText("JBSWY3DPEHPK3PXP")
    tap("Save")
    XCTAssertTrue(row("Demo, Personal account").waitForExistence(timeout: 5))
    tap("Add account")
    XCTAssertTrue(service.waitForExistence(timeout: 5))
    service.tap()
    service.typeText("Do not retain")
    XCUIDevice.shared.press(.home)
    app.activate()
    XCTAssertTrue(
      app.buttons["Sign in"].firstMatch.waitForExistence(timeout: 5))
    XCTAssertFalse(service.exists)
    XCTAssertFalse(row("Cloudflare").exists)
  }
  #if targetEnvironment(simulator)
    // Requires the loopback preview on 8794. Stop before creating a permanent account.
    func testVerifyAndResend() throws {
      continueAfterFailure = false
      app.launchArguments = ["-AppleLanguages", "(en)"]
      app.launch()
      if app.buttons["Add profile"].firstMatch.waitForExistence(timeout: 2) { tap("Add profile") }
      tap("Create account")
      let address = "mail-" + UUID().uuidString.prefix(8).lowercased() + "@example.test"
      let email = app.textFields["Email"].firstMatch
      XCTAssertTrue(email.waitForExistence(timeout: 4))
      email.tap()
      email.typeText(address)
      tap("Send code")
      let verify = app.textFields["Six-digit code"].firstMatch
      XCTAssertTrue(verify.waitForExistence(timeout: 6))
      app.swipeDown()
      XCUIDevice.shared.press(.home)
      app.activate()
      XCTAssertTrue(verify.waitForExistence(timeout: 5))
      tap("Leave setup")
      tap("Keep setting up")
      tap("Change email")
      XCTAssertTrue(email.isEnabled)
      XCTAssertEqual(email.value as? String, address)
      tap("Send code")
      let field = app.textFields["Six-digit code"].firstMatch
      XCTAssertTrue(field.waitForExistence(timeout: 5))
      field.tap()
      field.typeText("000")
      tap("Verify email")
      XCTAssertTrue(
        app.staticTexts["Enter all six digits from the email."].waitForExistence(timeout: 4))
      tap("Send another code")
      let preview = app.staticTexts.matching(
        NSPredicate(format: "label BEGINSWITH %@", "Local test code ")
      ).firstMatch
      XCTAssertTrue(preview.waitForExistence(timeout: 6))
      XCTAssertTrue(field.waitForExistence(timeout: 4))
      XCTAssertNotEqual(field.value as? String, "000")
      let code = String(preview.label.suffix(6))
      XCTAssertTrue(code.allSatisfy(\.isNumber))
      field.tap()
      field.typeText(code)
      tap("Verify email")
      XCTAssertTrue(app.secureTextFields["Confirm password"].waitForExistence(timeout: 6))
      for label in ["New password", "Confirm password"] {
        let input = app.secureTextFields[label].firstMatch
        input.tap()
        input.typeText("phooey auth password")
        let maskedCount = (input.value as? String)?.count ?? 0
        XCTAssertEqual(maskedCount, "phooey auth password".count, label)
      }
      tap("Set password")
      guard
        app.staticTexts.matching(
          NSPredicate(format: "label BEGINSWITH %@", "This password is too common.")
        ).firstMatch.waitForExistence(timeout: 5)
      else {
        throw VaultTestFailure.passwordPolicy
      }
      XCTAssertTrue(app.secureTextFields["Confirm password"].exists)
      tap("Leave setup")
      app.alerts.buttons["Leave setup"].tap()
      XCTAssertFalse(app.secureTextFields["Confirm password"].exists)
    }
    // Optional paired UI suite. The runner creates a disposable web account
    // against a fresh loopback Worker and an offline extension backup.
    func testWebAndPhone() async throws {
      continueAfterFailure = false
      let transport = URLSession(configuration: .ephemeral)
      defer { transport.invalidateAndCancel() }
      func step(_ path: String) async throws -> String {
        let url = URL(string: "http://127.0.0.1:8797/" + path)!
        var r = URLRequest(url: url, timeoutInterval: 35)
        r.httpMethod = "POST"
        r.setValue("web-phone-v1", forHTTPHeaderField: "X-Phooey-Test")
        let (data, response) = try await transport.data(for: r)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else {
          throw URLError(.badServerResponse)
        }
        return String(decoding: data, as: UTF8.self)
      }
      guard let fixture = try? await step("start") else {
        throw XCTSkip("Start tests/paired.mjs on the host to run this scenario.")
      }
      let restarting = fixture.hasPrefix("restart-")
      let recoveryFile = fixture.hasPrefix("recovery-")
      let recoveryRun = UUID().uuidString
      if recoveryFile { app.launchEnvironment["PA_RECOVERY_FILE"] = recoveryRun }
      let address = recoveryFile ? String(fixture.dropFirst(9))
        : restarting ? String(fixture.dropFirst(8)) : fixture
      guard address.wholeMatch(of: /paired-[a-f0-9]{8}@example\.test/) != nil
      else { throw XCTSkip("Start tests/paired.mjs on the host to run this scenario.") }
      app.launchArguments = ["-test-worker", "-AppleLanguages", "(en)"]
      let monitor = addUIInterruptionMonitor(
        withDescription: "Decline saving synthetic credentials"
      ) { prompt in
        let button = prompt.buttons["Not Now"].firstMatch
        guard button.exists else { return false }
        button.tap()
        return true
      }
      defer { removeUIInterruptionMonitor(monitor) }
      app.launch()
      func signIn() {
        if app.buttons["Add profile"].firstMatch.waitForExistence(timeout: 1) { tap("Add profile") }
        tap("Sign in")
        let email = app.textFields["Email"].firstMatch
        XCTAssertTrue(email.waitForExistence(timeout: 5))
        email.tap()
        email.typeText(address)
        XCTAssertTrue(app.secureTextFields["Password"].exists)
        enterPassword()
      }
      func enterPassword() {
        let pw = app.secureTextFields["Password"].firstMatch
        XCTAssertTrue(pw.waitForExistence(timeout: 4))
        pw.tap()
        pw.typeText("sample vault only 1234\n")
        dismissOffers()
      }
      func dismissOffers(recovered: Bool = false) {
        // iOS can present Save Password before, over, or after the separate
        // device-unlock offer. Resolve only the two exact opt-out buttons.
        let spring = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let safari = XCUIApplication(bundleIdentifier: "com.apple.SafariViewService")
        let decline = app.alerts.buttons.matching(NSPredicate(format: "label == %@", "Not now"))
          .firstMatch
        let deadline = Date().addingTimeInterval(22)
        var declined = false
        while Date() < deadline {
          var dismissed = false
          for host in [app, spring, safari] {
            let skip = host.buttons.matching(NSPredicate(format: "label == %@", "Not Now"))
              .firstMatch
            if skip.exists && skip.isHittable {
              skip.tap()
              dismissed = true
              break
            }
          }
          if dismissed { continue }
          if decline.exists && decline.isHittable {
            if recovered {
              let advice = app.alerts.staticTexts.matching(
                NSPredicate(format: "label CONTAINS %@", "Your code was used.")).firstMatch
              XCTAssertTrue(advice.exists)
            }
            decline.tap()
            declined = true
            continue
          }
          let menu = app.buttons["vaultMore"].firstMatch
          if declined && !decline.exists && menu.exists && menu.isHittable {
            return
          }
          RunLoop.current.run(until: Date().addingTimeInterval(0.2))
        }
        XCTFail("The device unlock or password-saving offer did not dismiss.")
      }
      func syncNow() {
        tap("More")
        tap("Sync now")
      }
      func forgetTestProfile() {
        tap("More")
        tap("Privacy and AutoFill")
        tap("Remove profile from device")
        tap("Remove " + address)
      }
      signIn()
      let entry = row("studio@example.test")
      XCTAssertTrue(entry.waitForExistence(timeout: 8))
      if recoveryFile {
        func security() {
          tap("More")
          tap("Privacy and AutoFill")
          tap("Account security")
        }
        func label(_ part: String) -> XCUIElement {
          app.descendants(matching: .any).matching(
            NSPredicate(format: "label CONTAINS %@", part)).firstMatch
        }
        func capture(_ name: String) {
          let image = XCTAttachment(screenshot: app.screenshot())
          image.name = name
          image.lifetime = .keepAlways
          add(image)
        }
        security()
        tap("Create recovery code")
        let save = app.buttons["Save"].firstMatch
        XCTAssertTrue(save.waitForExistence(timeout: 10))
        // The iOS Files sheet uses a back chevron while browsing a folder.
        // Drag the sheet down from its title bar to dismiss without saving.
        let bar = save.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
          .withOffset(CGVector(dx: -115, dy: 0))
        bar.press(forDuration: 0.15, thenDragTo: bar.withOffset(CGVector(dx: 0, dy: 580)))
        XCTAssertTrue(app.buttons["Save to Files"].firstMatch.waitForExistence(timeout: 6))
        XCTAssertFalse(app.buttons["Activate recovery code"].firstMatch.exists)
        tap("Save to Files")
        XCTAssertTrue(save.waitForExistence(timeout: 10))
        guard app.staticTexts["On My iPhone"].firstMatch.exists
          || app.navigationBars["On My iPhone"].firstMatch.exists else {
          tap("Cancel")
          throw XCTSkip("Choose On My iPhone in the disposable simulator.")
        }
        save.tap()
        XCTAssertTrue(app.buttons["Activate recovery code"].firstMatch.waitForExistence(timeout: 8))
        capture("Recovery-Saved")
        _ = try await step("file-saved")
        app.terminate()
        app.launch()
        let profile = row(address)
        XCTAssertTrue(profile.waitForExistence(timeout: 6))
        profile.tap()
        let field = app.secureTextFields["Password"].firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: 6))
        field.tap()
        field.typeText("sample vault only 1234\n")
        XCTAssertTrue(entry.waitForExistence(timeout: 8))
        security()
        XCTAssertTrue(label("waiting for activation").waitForExistence(timeout: 6))
        XCTAssertFalse(app.buttons["Activate code"].firstMatch.isEnabled)
        capture("Recovery-Pending")
        tap("Choose recovery file")
        let copy = label("phooey-recovery-" + recoveryRun)
        XCTAssertTrue(copy.waitForExistence(timeout: 10))
        copy.tap()
        XCTAssertTrue(label("Recovery file loaded").waitForExistence(timeout: 8))
        tap("Activate code")
        XCTAssertTrue(label("Couldn’t confirm activation").waitForExistence(timeout: 7))
        XCTAssertTrue(label("Recovery file loaded").exists)
        tap("Activate code")
        XCTAssertTrue(label("Recovery code active.").waitForExistence(timeout: 8))
        XCTAssertFalse(label("Recovery file loaded").exists)
        capture("Recovery-Active")
        _ = try await step("file-active")
        app.terminate()
        app.launch()
        XCTAssertTrue(profile.waitForExistence(timeout: 6))
        profile.tap()
        tap("Use recovery code")
        tap("Choose recovery file")
        XCTAssertTrue(copy.waitForExistence(timeout: 10))
        copy.tap()
        XCTAssertTrue(label("Recovery file loaded").waitForExistence(timeout: 8))
        capture("Recovery-Reset")
        let next = app.secureTextFields["New password"].firstMatch
        let confirmation = app.secureTextFields["Confirm password"].firstMatch
        next.tap()
        next.typeText("next sample vault 9876")
        confirmation.tap()
        confirmation.typeText("next sample vault 9876\n")
        dismissOffers(recovered: true)
        XCTAssertTrue(entry.waitForExistence(timeout: 8))
        _ = try await step("file-reset")
        forgetTestProfile()
        XCTAssertTrue(profile.waitForNonExistence(timeout: 5))
        _ = try await step("finish")
        return
      }
      if restarting {
        let status = app.buttons["profileMenu"].firstMatch
        let domain = app.descendants(matching: .any)["approvedDomains"].firstMatch
        func reopen(_ expected: String) {
          app.launch()
          let profile = row(address)
          XCTAssertTrue(profile.waitForExistence(timeout: 8))
          XCTAssertFalse(entry.exists)
          profile.tap()
          let field = app.secureTextFields["Password"].firstMatch
          XCTAssertTrue(field.waitForExistence(timeout: 5))
          field.tap()
          field.typeText("sample vault only 1234\n")
          XCTAssertTrue(entry.waitForExistence(timeout: 8))
          let match = NSPredicate(format: "value == %@", expected)
          let state = XCTNSPredicateExpectation(predicate: match, object: status)
          XCTAssertEqual(XCTWaiter.wait(for: [state], timeout: 8), .completed)
          XCTAssertTrue(entry.label.contains("favorite"))
          entry.press(forDuration: 1)
          tap("Edit")
          XCTAssertTrue(domain.waitForExistence(timeout: 5))
          XCTAssertEqual(domain.value as? String, "login.example.test")
          tap("Cancel")
        }

        entry.press(forDuration: 1)
        tap("Favorite")
        _ = try await step("committed")
        entry.press(forDuration: 1)
        tap("Edit")
        XCTAssertTrue(domain.waitForExistence(timeout: 5))
        domain.tap()
        domain.typeText("login.example.test")
        tap("Save")
        XCTAssertTrue(domain.waitForNonExistence(timeout: 4))
        XCTAssertEqual(status.value as? String, "Pending sync")
        app.terminate()
        _ = try await step("disconnected")
        reopen("Pending sync")
        app.terminate()
        _ = try await step("reconnected")
        reopen("Pending sync")
        let note = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Sync will retry at"))
          .firstMatch
        XCTAssertTrue(note.waitForExistence(timeout: 3))
        app.terminate()
        _ = try await step("paused")
        reopen("Pending sync")
        XCTAssertTrue(note.waitForExistence(timeout: 3))
        _ = try await step("restored")
        let synced = XCTNSPredicateExpectation(
          predicate: NSPredicate(format: "value == %@", "Synced"), object: status)
        await fulfillment(of: [synced], timeout: 35)
        XCTAssertTrue(note.waitForNonExistence(timeout: 3))
        _ = try await step("verified")
        forgetTestProfile()
        XCTAssertTrue(row(address).waitForNonExistence(timeout: 5))
        _ = try await step("finish")
        return
      }
      tap("More")
      tap("Privacy and AutoFill")
      tap("Account security")
      tap("Create recovery code")
      _ = try await step("await-challenge")
      let back = app.navigationBars.buttons.firstMatch
      XCTAssertTrue(back.waitForExistence(timeout: 5))
      back.tap()
      XCTAssertTrue(app.buttons["Account security"].firstMatch.waitForExistence(timeout: 5))
      _ = try await step("dismissed")
      tap("Account security")
      XCTAssertTrue(app.buttons["Create recovery code"].firstMatch.waitForExistence(timeout: 5))
      XCTAssertTrue(app.buttons["Create recovery code"].firstMatch.isEnabled)
      func tapSecurityAction(_ title: String) {
        let action = app.buttons[title].firstMatch
        for _ in 0..<3 {
          if action.exists && action.isHittable { break }
          app.swipeUp()
        }
        tap(title)
      }
      tapSecurityAction("Sign out of cloud")
      let notice = app.alerts.staticTexts["Signed out. Your encrypted copy remains on this device."]
      XCTAssertTrue(notice.waitForExistence(timeout: 10))
      tap("OK")
      let signedOut = row(address)
      XCTAssertTrue(signedOut.waitForExistence(timeout: 5))
      XCTAssertTrue(signedOut.label.contains("Signed out"))
      signedOut.tap()
      XCTAssertTrue(app.buttons["Unlock with password"].firstMatch.waitForExistence(timeout: 5))
      tap("Sign in to sync")
      enterPassword()
      XCTAssertTrue(entry.waitForExistence(timeout: 8))
      tap("More")
      tap("Privacy and AutoFill")
      tap("Account security")
      XCTAssertTrue(app.buttons["Create recovery code"].firstMatch.waitForExistence(timeout: 5))
      _ = try await step("revoke-apple")
      tapSecurityAction("Show signed-in devices")
      let expired = app.alerts.staticTexts["Your cloud session ended. Sign in again."]
      XCTAssertTrue(expired.waitForExistence(timeout: 8))
      XCTAssertFalse(entry.exists)
      tap("OK")
      XCTAssertTrue(signedOut.waitForExistence(timeout: 5))
      XCTAssertTrue(signedOut.label.contains("Signed out"))
      signedOut.tap()
      tap("Sign in to sync")
      enterPassword()
      XCTAssertTrue(entry.waitForExistence(timeout: 8))
      var matched = false
      for _ in 0..<3 {
        let raw = entry.value as? String ?? ""
        let digits = raw.prefix(while: { $0 != "," }).filter(\.isNumber)
        let web = try await step("compare")
        if digits.count == 6 && web == digits {
          matched = true
          break
        }
        try await Task.sleep(for: .milliseconds(650))
      }
      XCTAssertTrue(matched, "Both clients should display the same code")
      entry.press(forDuration: 1)
      tap("Favorite")
      tap("Favorites")
      XCTAssertTrue(entry.waitForExistence(timeout: 4))
      entry.press(forDuration: 1)
      tap("Edit")
      let domain = app.descendants(matching: .any)["approvedDomains"].firstMatch
      XCTAssertTrue(domain.waitForExistence(timeout: 5))
      domain.tap()
      domain.typeText("login.example.test")
      tap("Save")
      XCTAssertTrue(entry.waitForExistence(timeout: 4))
      _ = try await step("edited")
      syncNow()
      let renamed = row("office@example.test")
      XCTAssertTrue(renamed.waitForExistence(timeout: 9))
      XCTAssertFalse(entry.exists)
      renamed.press(forDuration: 1)
      tap("Edit")
      XCTAssertTrue(domain.waitForExistence(timeout: 4))
      XCTAssertEqual(domain.value as? String, "login.example.test")
      tap("Cancel")
      tap("All codes")
      _ = try await step("confirmed")
      syncNow()
      XCTAssertTrue(renamed.waitForNonExistence(timeout: 10))
      XCTAssertTrue(app.staticTexts["No codes yet"].firstMatch.waitForExistence(timeout: 5))
      _ = try await step("removed")
      forgetTestProfile()
      XCTAssertTrue(
        app.buttons["Sign in"].firstMatch.waitForExistence(timeout: 5)
          || app.buttons["Add profile"].firstMatch.exists)
      _ = try await step("finish")
    }
    func testConflictReview() async throws {
      continueAfterFailure = true
      var request = URLRequest(
        url: URL(string: "http://127.0.0.1:8797/conflicts")!, timeoutInterval: 2)
      request.httpMethod = "POST"
      request.setValue("web-phone-v1", forHTTPHeaderField: "X-Phooey-Test")
      guard let (_, response) = try? await URLSession.shared.data(for: request),
        (response as? HTTPURLResponse)?.statusCode == 200
      else { throw XCTSkip("Run tests/paired.mjs to start the local Worker.") }
      app.launchArguments = [
        "-test-conflicts", "-test-conflict-ui", "-test-worker", "-AppleLanguages", "(en)",
      ]
      app.launch()
      struct MissingControl: Error { let label: String }
      func wait(_ label: String) throws {
        guard app.buttons[label].firstMatch.waitForExistence(timeout: 15) else {
          throw MissingControl(label: label)
        }
      }
      func press(_ label: String) throws {
        try wait(label)
        app.buttons[label].firstMatch.tap()
      }
      func capture(_ name: String) {
        let screen = XCTAttachment(screenshot: app.screenshot())
        screen.name = name
        screen.lifetime = .keepAlways
        add(screen)
      }
      func reveal(_ label: String) throws {
        let element = app.buttons[label].firstMatch
        for _ in 0..<3 {
          if element.waitForExistence(timeout: 1), element.isHittable { return }
          app.swipeUp()
        }
        throw MissingControl(label: label)
      }
      func choose(_ id: String, _ option: String) throws {
        try reveal(id)
        app.buttons[id].firstMatch.tap()
        try press(option)
      }
      try press("Review changes")
      try wait("Export local changes")
      try wait("chooseEdit")
      capture("ReviewChanges")
      try choose("chooseEdit", "Both")
      try choose("chooseRemoval", "This device")
      try reveal("Merge and sync")
      try press("Merge and sync")
      XCTAssertTrue(app.buttons["Merge and sync"].firstMatch.waitForNonExistence(timeout: 6))
      try press("Review changes")
      try wait("Export local changes")
      try reveal("Reload from cloud")
      try press("Reload from cloud")
      try press("Discard changes and lock")
      try wait("Export encrypted copy")
      capture("UnsyncedEdits")
      try press("Reload from cloud")
      try press("Cancel")
      try press("Later")
      let stored = row("Unsynced edits")
      XCTAssertTrue(stored.waitForExistence(timeout: 6))
      stored.tap()
      let password = app.secureTextFields["Current password"].firstMatch
      XCTAssertTrue(password.waitForExistence(timeout: 6))
      XCTAssertFalse(app.buttons["Reload from cloud"].firstMatch.isEnabled)
      password.tap()
      password.typeText("sample vault only 1234")
      try reveal("Reload from cloud")
      try press("Reload from cloud")
      try press("Discard changes and lock")
      XCTAssertTrue(
        app.alerts.staticTexts[
          "Conflict choices, reload and password change with pending edits passed."
        ].firstMatch.waitForExistence(timeout: 20))
    }
    func testImportedProfileUnlock() throws {
      continueAfterFailure = false
      func run(_ flag: String, _ success: String) {
        app.launchArguments = [flag, "-AppleLanguages", "(en)"]
        app.launch()
        XCTAssertTrue(app.alerts.staticTexts[success].firstMatch.waitForExistence(timeout: 12))
        app.terminate()
      }
      run("-test-local-create", "Local profile created without the Worker.")
      run(
        "-test-local-restore", "Local clipboard, export and two independent locked imports passed.")
      app.launchArguments = ["-AppleLanguages", "(en)"]
      app.launch()
      let saved = app.buttons.matching(
        NSPredicate(format: "label BEGINSWITH %@ AND label CONTAINS %@", "Restore QA ", "Locked"))
      XCTAssertTrue(saved.firstMatch.waitForExistence(timeout: 8))
      XCTAssertEqual(saved.count, 1)
      saved.firstMatch.tap()
      let password = app.secureTextFields["Backup password"]
      XCTAssertTrue(password.waitForExistence(timeout: 5))
      password.tap()
      password.typeText("Incorrect password 9876")
      tap("Unlock imported vault")
      let error = app.staticTexts.matching(
        NSPredicate(format: "label BEGINSWITH %@", "Couldn’t open this backup")
      ).firstMatch
      XCTAssertTrue(error.waitForExistence(timeout: 5))
      XCTAssertFalse(row("Example, demo").exists)
      tap("Cancel")
      XCTAssertTrue(saved.firstMatch.waitForExistence(timeout: 5))
      saved.firstMatch.tap()
      XCTAssertTrue(password.waitForExistence(timeout: 5))
      password.tap()
      password.typeText("Disposable backup password")
      tap("Unlock imported vault")
      XCTAssertTrue(row("Example, demo").waitForExistence(timeout: 8))
      app.terminate()
      run("-test-local-reopen", "Both local profiles survived relaunch and remained independent.")
    }
  #endif

}
