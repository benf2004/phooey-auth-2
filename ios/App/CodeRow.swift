import SwiftUI

struct CodeRow: View {
  let entry: Entry
  let compact: Bool
  let showFavorite: Bool
  let showCopy: Bool
  let showAccount: Bool
  let action: () -> Void
  let copied: Bool
  @EnvironmentObject var logos: Logos
  @Environment(\.dynamicTypeSize) var size
  @Environment(\.accessibilityReduceMotion) var reduce
  @Environment(\.colorScheme) var scheme
  var badge: some View {
    ZStack {
      RoundedRectangle(cornerRadius: 11).fill(.white)
      Text(String(entry.issuer.prefix(1))).font(.headline).foregroundStyle(.indigo)
    }.frame(width: 38, height: 38)
      .anchorPreference(key: BadgePositions.self, value: .bounds) { anchor in
        guard let i = logos.index(entry.issuer) else { return [] }
        return [BadgeSlot(index: i, frame: anchor)]
      }
  }
  var label: some View {
    VStack(alignment: .leading, spacing: 2) {
      HStack(spacing: 5) {
        Text(entry.issuer).font(.headline)
        if showFavorite && entry.favorite {
          Image(systemName: "star.fill").font(.caption2).foregroundStyle(
            scheme == .dark ? Color.yellow : Color(red: 0.60, green: 0.38, blue: 0.05))
        }
      }
      if showAccount {
        Text(entry.label).font(.subheadline).foregroundStyle(Color.authSecondary(scheme == .dark))
      }
    }
  }
  func digits(_ code: String, _ seconds: Int, _ tight: Bool) -> some View {
    let vertical = size.isAccessibilitySize && (code.count > 6 || size >= .accessibility3)
    let layout =
      vertical
      ? AnyLayout(VStackLayout(alignment: .leading, spacing: 3))
      : AnyLayout(HStackLayout(spacing: 10))
    return layout {
      let split = (code.count + 1) / 2
      Text(String(code.prefix(split)) + " " + String(code.dropFirst(split)))
        .font(tight ? .title2.weight(.semibold) : .title.weight(.semibold)).monospacedDigit()
        .lineLimit(1).minimumScaleFactor(0.55).opacity(copied ? 0 : 1)
        .overlay {
          if copied {
            Label("Copied", systemImage: "checkmark").lineLimit(1).minimumScaleFactor(0.5).font(
              .headline
            ).foregroundStyle(.tint)
              .transition(.opacity.combined(with: .scale(scale: 0.92)))
          }
        }
        .animation(reduce ? nil : .easeOut(duration: 0.14), value: copied)
      if showCopy && !size.isAccessibilitySize {
        Image(systemName: "doc.on.doc").font(.footnote).foregroundStyle(
          Color.authSecondary(scheme == .dark)
        )
        .opacity(copied ? 0 : 1).accessibilityHidden(true)
      }
      if !tight && !vertical { Spacer(minLength: 0) }
      Text("\(seconds)s").font(.footnote).monospacedDigit().lineLimit(1).fixedSize()
        .foregroundStyle(
          Color.authSecondary(scheme == .dark))
    }
  }
  @ViewBuilder func content(_ code: String, _ seconds: Int) -> some View {
    ViewThatFits(in: .horizontal) {
      if compact && !size.isAccessibilitySize {
        HStack(spacing: 11) {
          badge
          label.fixedSize()
          Spacer(minLength: 1)
          digits(code, seconds, true).fixedSize()
        }
      }
      HStack(alignment: .top, spacing: 12) {
        if !size.isAccessibilitySize { badge }
        VStack(alignment: .leading, spacing: 5) {
          label
          digits(code, seconds, false)
        }
      }
    }
  }
  func button(_ now: Date) -> some View {
    let seconds = entry.period - Int(now.timeIntervalSince1970) % entry.period
    let code = (try? entry.code(at: now)) ?? "—"
    let name = entry.issuer + ", " + entry.label + (entry.favorite ? ", favorite" : "")
    let voice =
      code.map { String($0) }.joined(separator: " ") + ", " + String(seconds) + " seconds remaining"
    return Button(action: action) {
      content(code, seconds).padding(.vertical, compact ? 9 : 13).frame(
        maxWidth: .infinity, alignment: .leading
      ).contentShape(Rectangle())
    }.buttonStyle(.plain).accessibilityLabel(Text(name)).accessibilityValue(
      Text(copied ? "Copied" : voice)
    )
    .accessibilityHint("Copies this code")
  }
  var body: some View {
    TimelineView(.periodic(from: Date(timeIntervalSince1970: 0), by: 1)) { ctx in button(ctx.date) }
  }
}

extension Color {
  static func authSecondary(_ dark: Bool) -> Color {
    dark ? Color(red: 0.73, green: 0.77, blue: 0.87) : Color(red: 0.325, green: 0.38, blue: 0.45)
  }
}

struct SpacingArrows: Shape {
  let outward: Bool
  func path(in rect: CGRect) -> Path {
    var path = Path()
    for x in [-1.0, 1.0] {
      for y in [-1.0, 1.0] {
        func point(_ u: Double, _ v: Double) -> CGPoint {
          CGPoint(x: rect.midX + x * u * rect.width / 20, y: rect.midY + y * v * rect.height / 20)
        }
        let tip = outward ? 8.0 : 3.0
        let wing = outward ? 3.6 : 7.4
        path.move(to: point(3, 3))
        path.addLine(to: point(8, 8))
        path.move(to: point(wing, tip))
        path.addLine(to: point(tip, tip))
        path.addLine(to: point(tip, wing))
      }
    }
    return path
  }
}
