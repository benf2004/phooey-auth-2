import AuthenticationServices
import Combine
import Foundation

// Only the main app writes to the system store. The extension authorizes
// requests against SQLite even while the system is displaying older labels.
@MainActor protocol SuggestionStore {
  func capabilities() async -> (enabled: Bool, incremental: Bool)
  func replace(_ items: [Suggestion]) async throws
  func add(_ items: [Suggestion]) async throws
}

private struct SystemSuggestions: SuggestionStore {
  func capabilities() async -> (enabled: Bool, incremental: Bool) {
    let state = await ASCredentialIdentityStore.shared.state()
    return (state.isEnabled, state.supportsIncrementalUpdates)
  }
  func replace(_ items: [Suggestion]) async throws {
    try await ASCredentialIdentityStore.shared.replaceCredentialIdentities(items.map(\.identity))
  }
  func add(_ items: [Suggestion]) async throws {
    try await ASCredentialIdentityStore.shared.saveCredentialIdentities(items.map(\.identity))
  }
}

@MainActor final class SuggestionPublisher: ObservableObject {
  enum State { case checking, disabled, ready, retrying, failed }
  @Published private(set) var state = State.checking
  static let shared = SuggestionPublisher(store: SystemSuggestions())

  private let store: any SuggestionStore
  private let root: URL?
  private let delays: [Duration]
  private var baseline: Set<UUID>?
  private var epoch = UUID()
  private var active = true
  private var requested = false
  private var running = false
  private var failures = 0
  private var retry: Task<Void, Never>?

  init(
    store: any SuggestionStore, root: URL? = nil,
    delays: [Duration] = [.seconds(1), .seconds(3), .seconds(9)]
  ) {
    self.store = store
    self.root = root
    self.delays = delays
  }

  func suspend() {
    active = false
    epoch = UUID()
    retry?.cancel()
    retry = nil
    requested = false
    baseline = nil
    // An in-flight OS call must settle before the next write can begin.
  }

  func resume() {
    active = true
    request(full: true)
  }

  func request(full: Bool = false) {
    if full {
      epoch = UUID()
      baseline = nil
    }
    failures = 0
    retry?.cancel()
    retry = nil
    schedule()
  }

  private func schedule() {
    guard active else { return }
    requested = true
    guard !running else { return }
    running = true
    Task { await drain() }
  }

  private func drain() async {
    defer { running = false }
    draining: while active && requested {
      requested = false
      let token = epoch
      state = .checking
      let capabilities = await store.capabilities()
      guard active, token == epoch else { continue }
      guard capabilities.enabled else {
        baseline = nil
        state = .disabled
        continue
      }
      do {
        // Keep the read, ID diff and any wait on a concurrent writer off the UI thread.
        // No transaction spans a call to the system store.
        let directory = root
        let known = capabilities.incremental ? baseline : nil
        let batch = try await Task.detached(priority: .utility) {
          let snapshot = try Registry.access(root: directory) { try $0.projection() }
          let ids = Set(snapshot.items.map(\.id))
          guard ids.count == snapshot.items.count else { throw Store.failure }
          if let known, known.isSubset(of: ids) {
            return (
              stamp: snapshot.stamp, ids: ids, replace: false,
              items: snapshot.items.filter { !known.contains($0.id) }
            )
          }
          return (stamp: snapshot.stamp, ids: ids, replace: true, items: snapshot.items)
        }.value
        guard active, token == epoch else { continue }
        // Replace the first page on a rebuild, then append pages if supported.
        // A partial failure invalidates the baseline and forces a full rebuild.
        let stamp = batch.stamp
        let limit = capabilities.incremental ? 1000 : max(1, batch.items.count)
        var cursor = 0
        while cursor < batch.items.count || (batch.replace && cursor == 0) {
          let stillCurrent = try await Task.detached(priority: .utility) {
            try Registry.access(root: directory) { try $0.publicationStamp() == stamp }
          }.value
          guard active, token == epoch else { continue draining }
          guard stillCurrent else {
            baseline = nil
            requested = true
            continue draining
          }
          let end = min(cursor + limit, batch.items.count)
          let page = Array(batch.items[cursor..<end])
          if cursor == 0 && batch.replace {
            try await store.replace(page)
          } else {
            try await store.add(page)
          }
          guard active, token == epoch else { continue draining }
          if end == batch.items.count { break }
          cursor = end
        }
        let current = try await Task.detached(priority: .utility) {
          try Registry.access(write: true, root: directory) { try $0.acknowledge(stamp) }
        }.value
        guard active, token == epoch else { continue }
        guard current else {
          baseline = nil
          requested = true
          continue
        }
        baseline = batch.ids
        failures = 0
        state = .ready
      } catch {
        baseline = nil
        guard active, token == epoch, !requested else { continue }
        guard failures < delays.count else {
          state = .failed
          continue
        }
        let delay = delays[failures]
        failures += 1
        state = .retrying
        retry = Task { [weak self] in
          do { try await Task.sleep(for: delay) } catch { return }
          guard !Task.isCancelled, let self, token == self.epoch else { return }
          self.retry = nil
          self.schedule()
        }
      }
    }
  }
}
