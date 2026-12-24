import CoreImage
import Foundation
import ImageIO
import UniformTypeIdentifiers
import Vision

// Each scanner presentation owns a new gate. An unrelated result leaves it
// open. A valid result, dismissal or scanner failure closes it permanently.
struct SetupScan {
  enum Result {
    case ignore, unrelated
    case review(Entry)
  }
  private(set) var finished = false
  mutating func stop() { finished = true }
  mutating func accept(_ value: String?) -> Result {
    guard !finished else { return .ignore }
    guard let value, value.utf8.count <= 8192,
      let entry = try? Entry.parse(value.trimmingCharacters(in: .whitespacesAndNewlines))
    else { return .unrelated }
    stop()
    return .review(entry)
  }
}

enum SetupImage {
  static let maxBytes = 2_500_000
  static let unreadable = VaultFailure("Choose a clear PNG or JPEG with one setup QR code.")
  static let large = VaultFailure("Choose a QR image under 2.5 MB and 16 megapixels.")

  static func read(_ url: URL) throws -> Entry {
    let permission = url.startAccessingSecurityScopedResource()
    defer { if permission { url.stopAccessingSecurityScopedResource() } }
    guard let file = try? FileHandle(forReadingFrom: url) else { throw unreadable }
    defer { try? file.close() }
    guard var bytes = try? file.read(upToCount: maxBytes + 1) else { throw unreadable }
    defer { bytes.resetBytes(in: bytes.indices) }
    return try decode(bytes)
  }

  static func decode(_ data: Data) throws -> Entry {
    guard data.count <= maxBytes else { throw large }
    let options = [kCGImageSourceShouldCache: false] as CFDictionary
    guard let source = CGImageSourceCreateWithData(data as CFData, options),
      CGImageSourceGetCount(source) == 1,
      let type = CGImageSourceGetType(source) as String?,
      [UTType.png.identifier, UTType.jpeg.identifier].contains(type),
      let info = CGImageSourceCopyPropertiesAtIndex(source, 0, options) as? [CFString: Any],
      let width = info[kCGImagePropertyPixelWidth] as? Int,
      let height = info[kCGImagePropertyPixelHeight] as? Int, width > 0, height > 0
    else { throw unreadable }
    guard width <= 16_000_000 / height else { throw large }
    let thumbnail =
      [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceThumbnailMaxPixelSize: 2048,
      ] as CFDictionary
    guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, thumbnail) else {
      throw unreadable
    }
    let request = VNDetectBarcodesRequest()
    request.symbologies = [.qr]
    let payloads: [String?]
    do {
      try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
      payloads = (request.results ?? []).map { $0.payloadStringValue }
    } catch {
      // A device may lack a Vision inference context. Never retry a completed
      // detection that found zero or multiple symbols with another reader.
      guard let detector = CIDetector(ofType: CIDetectorTypeQRCode, context: CIContext(),
        options: [CIDetectorAccuracy: CIDetectorAccuracyHigh]) else { throw unreadable }
      payloads = detector.features(in: CIImage(cgImage: image)).map {
        ($0 as? CIQRCodeFeature)?.messageString
      }
    }
    guard payloads.count == 1 else { throw unreadable }
    var scan = SetupScan()
    guard case .review(let entry) = scan.accept(payloads[0]) else {
      throw VaultFailure(
        "This QR code isn’t a TOTP setup. Find the authenticator option in the service’s two-factor settings."
      )
    }
    return entry
  }
}

#if DEBUG && targetEnvironment(simulator)
  extension SetupImage {
    static func check() -> String {
      let setup = "otpauth://totp/Studio%3Atest?secret=JBSWY3DPEHPK3PXP&algorithm=SHA256&digits=7&period=45"
      guard let filter = CIFilter(name: "CIQRCodeGenerator", parameters: [
        "inputMessage": Data(setup.utf8), "inputCorrectionLevel": "M"
      ]), let image = filter.outputImage else { return "QR generation failed." }
      let qr = image.transformed(by: CGAffineTransform(scaleX: 8, y: 8))
      let base = CIImage(color: .white).cropped(to: qr.extent.insetBy(dx: -50, dy: -50))
      guard let png = CIContext().pngRepresentation(of: qr.composited(over: base),
        format: .RGBA8, colorSpace: CGColorSpaceCreateDeviceRGB())
      else { return "QR rendering failed." }
      do {
        let entry = try decode(png)
        guard entry.issuer == "Studio", entry.account == "test", entry.digits == 7,
          entry.period == 45, entry.algorithm == "SHA256", entry.domains.isEmpty
        else { return "Unexpected QR fields." }
        return "Offline QR decoding and code settings passed."
      } catch { return "QR decoding failed. " + error.localizedDescription }
    }
  }
#endif
