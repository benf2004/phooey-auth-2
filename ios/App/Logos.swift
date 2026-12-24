import SwiftUI
import WebKit

// Only a fixed catalog index and view coordinates enter this isolated view.
// Account names, setup keys, domains approved for fill and digits stay native.
struct BadgeSlot {
  let index: Int
  let frame: Anchor<CGRect>
}
struct BadgePositions: PreferenceKey {
  static let defaultValue: [BadgeSlot] = []
  static func reduce(value: inout [BadgeSlot], nextValue: () -> [BadgeSlot]) {
    value.append(contentsOf: nextValue())
  }
}
@MainActor final class Logos: ObservableObject {
  private struct Catalog: Decodable {
    let clientId, domains: String
    let aliases: [String: String]
  }
  @Published private(set) var links = [URL]()
  private var lookup = [String: Int]()
  func index(_ name: String) -> Int? { lookup[key(name)] }
  private func key(_ name: String) -> String {
    name.precomposedStringWithCompatibilityMapping.lowercased()
      .replacingOccurrences(of: "\\s*\\([^()]*\\)\\s*$", with: "", options: .regularExpression)
      .filter { !$0.isWhitespace && !"-_.".contains($0) }
  }
  func start() async {
    guard links.isEmpty, let file = Bundle.main.url(forResource: "catalog", withExtension: "json"),
      let data = try? Data(contentsOf: file),
      let catalog = try? JSONDecoder().decode(Catalog.self, from: data)
    else { return }
    var urls = [URL]()
    for d in catalog.domains.split(separator: " ") {
      let name = String(d)
      guard
        let url = URL(
          string: "https://cdn.brandfetch.io/domain/" + name + "/w/80/h/80/fallback/404/icon.png?c="
            + catalog.clientId)
      else { continue }
      lookup[key(String(d.split(separator: ".")[0]))] = urls.count
      lookup[key(name)] = urls.count
      urls.append(url)
    }
    for (alias, name) in catalog.aliases { lookup[key(alias)] = lookup[key(name)] }
    links = urls
  }
}

// A single transparent WebKit surface embeds the entire public image set.
// No downloads, disk cache, screenshot extraction or provider scripts.
private struct BrandLayer: UIViewRepresentable {
  let links: [URL]
  let positions: [[Int]]
  final class Coordinator: NSObject, WKNavigationDelegate {
    var ready = false
    var current: [[Int]]?
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
      ready = true
      paint(webView)
    }
    func paint(_ view: WKWebView) {
      guard ready, let current else { return }
      view.callAsyncJavaScript(
        "place(slots)", arguments: ["slots": current], in: nil, in: .page, completionHandler: nil)
    }
  }
  func makeCoordinator() -> Coordinator { Coordinator() }
  func makeUIView(context: Context) -> WKWebView {
    let config = WKWebViewConfiguration()
    config.websiteDataStore = .nonPersistent()
    let web = WKWebView(frame: .zero, configuration: config)
    web.navigationDelegate = context.coordinator
    web.isUserInteractionEnabled = false
    web.accessibilityElementsHidden = true
    web.isOpaque = false
    web.backgroundColor = .clear
    web.scrollView.backgroundColor = .clear
    web.scrollView.isScrollEnabled = false
    web.scrollView.contentInsetAdjustmentBehavior = .never
    let tags = links.map { "<img referrerpolicy='strict-origin' src='\($0.absoluteString)'>" }
      .joined()
    let html = """
      <!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
      <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https://cdn.brandfetch.io; script-src 'unsafe-inline'; style-src 'unsafe-inline'">
      <style>body{margin:0;overflow:hidden}main img{position:absolute;width:29px;height:29px;object-fit:contain;background:white}</style>
      <div hidden>\(tags)</div><main></main>
      <script>
        const images=document.querySelectorAll('div img'), layer=document.querySelector('main')
        let slots=[]
        function draw(){
          const nodes=[]
          for(const [index,x,y] of slots){
            const original=images[index]
            if(!original?.naturalWidth)continue
            const mark=original.cloneNode()
            mark.style.left=x+'px'
            mark.style.top=y+'px'
            nodes.push(mark)
          }
          layer.replaceChildren(...nodes)
        }
        function place(next){slots=next;draw()}
        for(const image of images)image.onload=draw
      </script>
      """
    web.loadHTMLString(html, baseURL: URL(string: CloudClient.origin + "/"))
    return web
  }
  func updateUIView(_ web: WKWebView, context: Context) {
    if context.coordinator.current != positions {
      context.coordinator.current = positions
      context.coordinator.paint(web)
    }
  }
}

struct ServiceMarks: ViewModifier {
  @EnvironmentObject var logos: Logos
  @State private var moving = false
  func body(content: Content) -> some View {
    content.onScrollPhaseChange { _, phase in moving = phase != .idle }
      .overlayPreferenceValue(BadgePositions.self) { slots in
        if !logos.links.isEmpty {
          GeometryReader { geo in
            let positions = slots.compactMap { slot -> [Int]? in
              let box = geo[slot.frame]
              guard box.intersects(CGRect(origin: .zero, size: geo.size)) else { return nil }
              return [
                slot.index, Int((box.midX - 14.5).rounded()), Int((box.midY - 14.5).rounded()),
              ]
            }
            BrandLayer(links: logos.links, positions: positions)
              .opacity(moving ? 0 : 1)
          }.clipped().allowsHitTesting(false).accessibilityHidden(true)
        }
      }
  }
}
