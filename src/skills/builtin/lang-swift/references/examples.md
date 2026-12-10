# Swift edge cases: before and after

## Combine and `Timer` retain cycles

```swift
// Before: self owns cancellables, cancellables owns the sink, the sink owns self.
$query
    .debounce(for: .milliseconds(300), scheduler: RunLoop.main)
    .sink { self.search($0) }
    .store(in: &cancellables)

timer = Timer.scheduledTimer(withTimeInterval: 30, repeats: true) { _ in
    self.refresh() // the run loop retains the timer, the timer retains self
}

// After
$query
    .debounce(for: .milliseconds(300), scheduler: RunLoop.main)
    .sink { [weak self] in self?.search($0) }
    .store(in: &cancellables)

timer = Timer.scheduledTimer(withTimeInterval: 30, repeats: true) { [weak self] _ in
    self?.refresh()
}
deinit { timer?.invalidate() }
```

## CPU work in a `Task` on the main actor

```swift
// Before: the view model is @MainActor, so this Task runs on the main actor and
// the synchronous parse freezes scrolling for the length of the file.
@MainActor final class ImportViewModel: ObservableObject {
    func importFile(_ url: URL) {
        Task {
            do {
                let data = try Data(contentsOf: url)
                rows = CSVParser.parse(data)
            } catch {
                errorMessage = error.localizedDescription
            }
        }
    }
}

// After: the heavy part runs off the main actor; only the assignment hops back.
@MainActor final class ImportViewModel: ObservableObject {
    func importFile(_ url: URL) {
        Task {
            do {
                rows = try await Self.parse(url)
            } catch {
                errorMessage = error.localizedDescription
            }
        }
    }

    nonisolated static func parse(_ url: URL) async throws -> [Row] {
        let data = try Data(contentsOf: url)
        return CSVParser.parse(data)
    }
}
```

With `NonisolatedNonsendingByDefault` on (Swift 6.2), mark `parse` as `@concurrent` so it still leaves the caller's actor.

## Actor reentrancy

```swift
// Before: two callers both see nil, both fetch, and the second overwrites the first.
actor AvatarCache {
    private var images: [URL: UIImage] = [:]
    func image(for url: URL) async throws -> UIImage {
        if let cached = images[url] { return cached }
        let image = try await download(url) // other calls run here
        images[url] = image
        return image
    }
}

// After: store the in-flight task, so concurrent callers share one download.
actor AvatarCache {
    private var tasks: [URL: Task<UIImage, Error>] = [:]
    func image(for url: URL) async throws -> UIImage {
        if let task = tasks[url] { return try await task.value }
        let task = Task { try await download(url) }
        tasks[url] = task
        do {
            return try await task.value
        } catch {
            tasks[url] = nil // allow a retry after a failure
            throw error
        }
    }
}
```

## Codable keys and dates

```swift
// Before: with .convertFromSnakeCase the JSON key "created_at" becomes "createdAt"
// before matching, so this CodingKey never matches and decoding throws keyNotFound.
// .iso8601 also rejects "2024-05-01T10:00:00.123Z" (fractional seconds).
struct Event: Decodable {
    let createdAt: Date
    enum CodingKeys: String, CodingKey { case createdAt = "created_at" }
}
let decoder = JSONDecoder()
decoder.keyDecodingStrategy = .convertFromSnakeCase
decoder.dateDecodingStrategy = .iso8601

// After: pick one key mapping, and parse fractional seconds explicitly.
struct Event: Decodable {
    let createdAt: Date
}
let decoder = JSONDecoder()
decoder.keyDecodingStrategy = .convertFromSnakeCase
decoder.dateDecodingStrategy = .custom { decoder in
    let text = try decoder.singleValueContainer().decode(String.self)
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    guard let date = formatter.date(from: text) else {
        throw DecodingError.dataCorrupted(.init(codingPath: decoder.codingPath, debugDescription: "Bad date \(text)"))
    }
    return date
}
```

## `NSRange` from `String.count`

```swift
// Before: "Hi 👋🏽" has count 4 but 7 UTF-16 units; the attribute stops short,
// and ranges computed this way can trap with "out of bounds".
let range = NSRange(location: 0, length: text.count)

// After
let range = NSRange(text.startIndex..., in: text)
```

## SwiftUI ownership

```swift
// Before: a new ProfileModel every time the parent re-renders; the loaded profile is lost
// and load() runs again. onAppear's Task is never cancelled.
struct ProfileView: View {
    @ObservedObject var model = ProfileModel()
    var body: some View {
        content.onAppear { Task { await model.load() } }
    }
}

// After: the view owns the model; the load is cancelled with the view.
struct ProfileView: View {
    @StateObject private var model = ProfileModel()
    var body: some View {
        content.task { await model.load() }
    }
}
```
