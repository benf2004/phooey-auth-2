import CoreImage
import Foundation

@main struct QRTest {
  static let valid =
    "otpauth://totp/Studio%3Amaya%2Bqa%40example.test?digits=7&algorithm=SHA256&secret=JBSWY3DPEHPK3PXP&period=45"
  static let unrelated = "https://example.test/"
  static func image(_ text: String) -> CIImage {
    let qr = CIFilter(
      name: "CIQRCodeGenerator",
      parameters: [
        "inputMessage": Data(text.utf8), "inputCorrectionLevel": "M",
      ])!.outputImage!
    return qr.transformed(by: CGAffineTransform(scaleX: 9, y: 9))
  }
  static func main() throws {
    let context = CIContext(options: [.useSoftwareRenderer: true])
    let color = CGColorSpaceCreateDeviceRGB()
    let good = image(valid)
    let bad = image(unrelated)
    let two = bad.transformed(by: CGAffineTransform(translationX: 580, y: 0)).composited(over: good)
    let canvas = CIImage(color: .white).cropped(to: CGRect(x: -50, y: -50, width: 960, height: 640))
    func png(_ content: CIImage) -> Data {
      context.pngRepresentation(
        of: content.composited(over: canvas), format: .RGBA8, colorSpace: color)!
    }
    let directory = URL(fileURLWithPath: CommandLine.arguments[1])
    for (name, data) in [
      ("setup.png", png(good)), ("unrelated.png", png(bad)), ("two.png", png(two)),
      ("blank.png", png(canvas)),
      (
        "setup.jpg",
        context.jpegRepresentation(of: good.composited(over: canvas), colorSpace: color)!
      ),
    ] {
      let file = directory.appendingPathComponent(name)
      try data.write(to: file)
      if name.hasPrefix("setup.") {
        let entry = try SetupImage.read(file)
        precondition(entry.issuer == "Studio" && entry.account == "maya+qa@example.test")
        precondition(entry.algorithm == "SHA256" && entry.period == 45 && entry.digits == 7)
        precondition(!entry.favorite && entry.domains.isEmpty)
      } else {
        precondition((try? SetupImage.read(file)) == nil)
      }
    }
    precondition((try? SetupImage.decode(Data(repeating: 1, count: 2_500_001))) == nil)
    precondition((try? SetupImage.decode(Data(valid.utf8))) == nil)
    var scan = SetupScan()
    for raw in [nil, "", unrelated, valid + "&counter=1", String(repeating: "X", count: 8193)] {
      guard case .unrelated = scan.accept(raw), !scan.finished else {
        fatalError("Rejected scanner state")
      }
    }
    guard case .review(let row) = scan.accept(valid), row.issuer == "Studio", scan.finished,
      case .ignore = scan.accept(valid)
    else { fatalError("Expected exactly one code") }
    var canceled = SetupScan()
    canceled.stop()
    guard case .ignore = canceled.accept(valid) else { fatalError("Canceled scan delivered") }
    print(
      "PNG and JPEG QR decoding, multiple and invalid images, rescan, single delivery and cancellation passed."
    )
  }
}
