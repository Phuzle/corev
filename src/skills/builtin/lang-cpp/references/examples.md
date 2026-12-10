# C and C++ edge cases: before and after

## Erasing while iterating

```cpp
// Before: erase invalidates `it`, then ++it is UB.
for (auto it = sessions.begin(); it != sessions.end(); ++it) {
    if (it->expired()) sessions.erase(it);
}

// After (any standard)
for (auto it = sessions.begin(); it != sessions.end();) {
    if (it->expired()) it = sessions.erase(it);
    else ++it;
}

// After (C++20)
std::erase_if(sessions, [](const Session& s) { return s.expired(); });
```

## Reference into a vector that grows

```cpp
// Before: push_back may reallocate; `head` then refers to freed memory.
Node& head = nodes.front();
nodes.push_back(make_child(head));
head.children.push_back(nodes.size() - 1);

// After: keep an index, which survives reallocation.
const size_t head = 0;
nodes.push_back(make_child(nodes[head]));
nodes[head].children.push_back(nodes.size() - 1);
```

## `string_view` to a temporary

```cpp
// Before: string() returns a temporary std::string, destroyed at the `;`.
std::string_view ext = path.extension().string();
if (ext == ".json") load_json(path);

// After: own the string.
const std::string ext = path.extension().string();
```

## Owning raw pointer without the rule of five

```cpp
// Before: the implicit copy constructor copies `data_`; both destructors delete it.
class Buffer {
public:
    explicit Buffer(size_t n) : data_(new char[n]), size_(n) {}
    ~Buffer() { delete[] data_; }
private:
    char* data_;
    size_t size_;
};

// After: rule of zero. Copies are deep, moves are cheap and noexcept.
class Buffer {
public:
    explicit Buffer(size_t n) : data_(n) {}
private:
    std::vector<char> data_;
};
```

## `condition_variable` without a predicate

```cpp
// Before: a notify_one() that runs before wait() is lost, and spurious wakeups
// return with the queue still empty.
std::unique_lock lock(mu_);
cv_.wait(lock);
auto job = std::move(queue_.front());

// After
std::unique_lock lock(mu_);
cv_.wait(lock, [&] { return !queue_.empty() || stopping_; });
if (stopping_ && queue_.empty()) return;
auto job = std::move(queue_.front());
queue_.pop();
```

## Joinable thread on an error path

```cpp
// Before: if load() throws, `worker` is destroyed while joinable and std::terminate runs.
std::thread worker(&Indexer::run, &indexer);
auto cfg = load(path);
worker.join();

// After (C++20): jthread joins in its destructor.
std::jthread worker(&Indexer::run, &indexer);
auto cfg = load(path);
```

## C string building

```c
/* Before: overflows `out` when name is long; sprintf's result is never checked. */
char out[64];
sprintf(out, "user:%s:%d", name, id);

/* After: bounded, and truncation is detected. */
char out[64];
int n = snprintf(out, sizeof out, "user:%s:%d", name, id);
if (n < 0 || (size_t)n >= sizeof out) {
    return -ENAMETOOLONG;
}
```

## `strncpy` termination

```c
/* Before: when strlen(src) >= sizeof dst, dst has no terminating NUL. */
strncpy(dst, src, sizeof dst);

/* After */
strncpy(dst, src, sizeof dst - 1);
dst[sizeof dst - 1] = '\0';
```
