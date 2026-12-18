---
name: lang-swift
description: Swift crashes, leaks and races that compile cleanly, such as force unwraps and try!, retain cycles in stored closures, actor isolation and unstructured Task mistakes, SwiftUI state ownership, Codable mismatches, NSRange built from String.count, DateFormatter locale and secrets in UserDefaults.
kind: language
languages: [swift]
default: auto
version: 1
---
Check the Swift language mode (5 or 6), the deployment target and whether the file is SwiftUI, UIKit or server code before reporting version-dependent rules: Swift 6 mode turns most data-race diagnostics into errors, `.task` needs iOS 15, and `@Observable` needs iOS 17 / macOS 14.

## What to look for

1. **Crashes on unexpected input.**
   - Force unwrap of values that can be absent: `Int(text)!`, `dict["id"]!`, `items.first!`, `URL(string: "\(base)/\(path)")!` built from variables.
   - `try!` on decoding, file or network work; `as!` on data from JSON, `Any`, `userInfo` or a server (`json["items"] as! [[String: Any]]`).
   - Implicitly unwrapped optionals (`var session: Session!`) read before they are set, outside the `@IBOutlet` pattern.
   - `array[index]` with an index from stale state (`items[indexPath.row]` after the data source changed), and `fatalError()` / `preconditionFailure()` on recoverable paths (network errors, unexpected server values, a missing optional setting).
   - `[unowned self]` in a closure that can run after `self` is gone (network completions, timers, notifications): a crash instead of a no-op. Use `[weak self]`.
2. **Retain cycles.** An escaping closure stored (directly or indirectly) by an object that captures that object strongly:
   - Combine: `$query.sink { self.search($0) }.store(in: &cancellables)`; `assign(to: \.title, on: self)` stored in `self.cancellables` (it retains `self`). Use `[weak self]`, or `assign(to: &$title)` (iOS 14).
   - `Timer.scheduledTimer(withTimeInterval:repeats: true) { _ in self.tick() }`: the run loop keeps the timer alive and the timer keeps `self`. Capture weakly and `invalidate()` it.
   - `NotificationCenter.default.addObserver(forName:object:queue:using:)` whose block captures `self`; the returned token must be stored and passed to `removeObserver`.
   - A closure property (`var onChange: (() -> Void)?`) on a child that captures its owner.
3. **UI work off the main thread.**
   - `URLSession` completion handlers and notifications posted from background code run off the main thread: touching `UIView`s or view-model state there is a race.
   - A Combine `sink` that updates UI needs `.receive(on: DispatchQueue.main)` upstream.
   - Setting a `@Published` property from a background thread logs "Publishing changes from background threads is not allowed". Mark UI-facing view models `@MainActor`.
4. **Swift Concurrency.**
   - `Task { }` inherits the current actor. Inside a `@MainActor` type, `Task { let rows = parse(hugeData) }` runs the synchronous parse on the main thread. Move CPU work into a `nonisolated` async function or `Task.detached` (which drops priority inheritance and task-locals). In Swift 6.2 with `NonisolatedNonsendingByDefault`, `nonisolated async` functions run on the caller's actor; mark CPU-heavy ones `@concurrent`.
   - Unstructured tasks never cancelled: `Task { for await event in stream { ... } }` started in `init` or `viewDidLoad` with the handle dropped keeps running (and keeps `self` alive) after the screen is gone. Store the `Task` and call `cancel()` in `deinit` or `viewDidDisappear`, or use `.task` in SwiftUI.
   - Actor reentrancy: state read before an `await` may have changed after it. `if cache[key] == nil { cache[key] = await fetch(key) }` fetches twice for concurrent callers; a balance checked before `await` can be overdrawn. Re-check after the `await`, or store the in-flight `Task` in the dictionary.
   - `@unchecked Sendable` on a class with mutable `var`s and no lock, and `nonisolated(unsafe)` on mutable globals or statics: the compiler stops checking and the race stays.
   - Deadlocks: `DispatchQueue.main.sync` from the main thread (crashes), or from code the main thread waits on; `DispatchSemaphore.wait()` used to make async code synchronous, especially inside a `Task` (it blocks a cooperative-pool thread) or on the main thread while the result is delivered on main.
5. **Value and reference semantics.**
   - Mutating a copy of a struct and never writing it back: `var item = items[i]; item.isDone = true`, `for var item in items { item.isDone = true }`, `if var user = store.user { user.name = name }`.
   - A struct holding a class instance shares that instance across copies, so "copying" it does not isolate changes.
6. **Codable.**
   - Property names that do not match the JSON (`user_id` vs `userId`) fail with `keyNotFound` unless `keyDecodingStrategy = .convertFromSnakeCase` or explicit `CodingKeys`. Mixing both breaks: the strategy converts the JSON key first, so `case userId = "user_id"` no longer matches.
   - Dates: the default `dateDecodingStrategy` is `.deferredToDate` (a number of seconds since 2001), so ISO 8601 strings fail; `.iso8601` rejects fractional seconds such as `2024-05-01T10:00:00.123Z`.
   - A non-optional property makes one missing key fail the whole payload; a new server enum case fails decoding of the whole array. Use optionals, `decodeIfPresent`, or an `unknown` fallback case where the server can evolve.
   - `Double` or `Float` for money: `0.1 + 0.2 != 0.3`. Use `Decimal` or integer minor units.
7. **SwiftUI.**
   - `@State var model = Model()` where `Model` is an `ObservableObject`: `@Published` changes are not observed. Use `@StateObject`, or `@Observable` with `@State` (iOS 17).
   - `@ObservedObject var model = Model()` (initialised in the property or in `init`): recreated whenever the parent re-renders, losing state and re-running loads. The owner uses `@StateObject`; children receive `@ObservedObject`.
   - Heavy work in `body` or in computed properties it reads: sorting or filtering large arrays, creating formatters, decoding images.
   - `ForEach(items, id: \.self)` over values that can repeat, `ForEach(0..<items.count)` over a changing array, or ids from `UUID()` in a computed property (new identity every render, state and animations reset). Use stable `Identifiable` ids.
   - `.onAppear { Task { await load() } }` is never cancelled when the view goes away; `.task { await load() }` is, and `.task(id:)` restarts when the id changes.
8. **Strings and Foundation.**
   - `NSRange(location: 0, length: text.count)`: `count` is grapheme clusters, while `NSString`, `NSAttributedString` and `NSRegularExpression` count UTF-16 units, so ranges break on emoji and combining marks. Use `NSRange(text.startIndex..., in: text)` or `text.utf16.count`.
   - `String.count` and integer offsets (`s.index(s.startIndex, offsetBy: i)`) are O(n): inside a loop over the string they make it O(n^2).
   - `DateFormatter` with a fixed `dateFormat` and no `locale = Locale(identifier: "en_US_POSIX")` misparses for users with 12-hour or non-Gregorian settings; set `timeZone` too. `YYYY` is the week-based year (wrong in late December); use `yyyy`. Creating a `DateFormatter` per call or per cell is slow: cache it.
9. **Secrets.** Tokens, passwords and API keys in `UserDefaults`, `@AppStorage`, a plist or a plain file are stored unencrypted in the app container and in backups. Use the Keychain.

## How to report

- **critical**: a crash or leak of secrets on a common path: force unwrap or `try!` on server data, `unowned self` in a network callback, `DispatchQueue.main.sync` reachable from main, a token in `UserDefaults`, a data race hidden behind `@unchecked Sendable` on shared state.
- **major**: wrong under realistic conditions: a retain cycle that leaks a screen's view model on every visit, UI updated off the main thread, `@ObservedObject` recreated (state loss, repeated requests), a Codable mismatch that fails a whole payload, `Double` money, an `NSRange` that breaks on emoji, duplicate side effects from actor reentrancy, tasks never cancelled.
- **minor**: correct today but fragile or slow: a `DateFormatter` per call, `onAppear` plus `Task` where cancellation does not matter much, `id: \.self` over values that are unique today.
- **nit**: style (`guard let self` vs `strongSelf`, trailing closures, access-control ordering). SwiftLint territory: skip.

Good finding:

> **major** · `Sources/Feed/FeedViewModel.swift:28`: `$query.debounce(...).sink { self.search($0) }.store(in: &cancellables)` captures `self` strongly, and `self` owns `cancellables`, so the view model is never deallocated: every visit to the feed screen leaks one view model and keeps its searches running. Capture weakly: `.sink { [weak self] in self?.search($0) }`.

Good suggestion (load tied to the view's lifetime):

```swift
.task(id: userID) {
    await model.load(userID: userID) // cancelled when the view disappears or userID changes
}
```

## Not a finding

- `!`, `try!` and `as!` on values guaranteed by construction: `URL(string: "https://api.example.com")!` with a literal, `dequeueReusableCell(withIdentifier:for:) as! FeedCell` for a registered cell, `@IBOutlet weak var titleLabel: UILabel!`, `try! NSRegularExpression(pattern:)` with a literal pattern, `response as! HTTPURLResponse` for an `http(s)` request. And all of them in tests.
- Strong `self` in non-escaping closures (`map`, `filter`, `forEach`, `withAnimation`, `UIView.animate`), in one-shot `DispatchQueue.main.async` blocks, or in a `Task` that finishes: no cycle, just a short extension of lifetime.
- `[weak self]` missing in SwiftUI views: they are structs.
- `@State` holding a value type or an `@Observable` class (iOS 17).
- Swift 5 mode code that lacks `Sendable` annotations without an actual shared-state race: the compiler is not yet checking, but that alone is not a bug.
- `Double` for measurements, progress, percentages and animation values.
- `UserDefaults` for non-secret preferences (theme, onboarding seen, last tab).
- `ISO8601DateFormatter` or `Date.ISO8601FormatStyle` without `en_US_POSIX`: they are fixed-format already.

## References

- [references/examples.md](references/examples.md): before/after code for Combine and `Timer` cycles, main-actor `Task` work, actor reentrancy, Codable keys and dates, `NSRange`, and SwiftUI ownership.
