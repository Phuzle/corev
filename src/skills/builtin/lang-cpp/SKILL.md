---
name: lang-cpp
description: C and C++ memory and undefined-behaviour bugs that compile cleanly, such as iterator invalidation, dangling views and references, use after move, rule-of-five gaps, signed and unsigned arithmetic traps, unchecked C string and allocation calls, and thread or destructor lifetime errors.
kind: language
languages: [c, cpp]
default: auto
version: 1
---
Assume the code builds with `-Wall -Wextra`: look for what compiles silently and fails at runtime or under the optimiser. Check the standard (`CMAKE_CXX_STANDARD`, `-std=c++17`, `-std=c11`) before reporting version-dependent rules, and whether a `.h` file is C or C++.

## What to look for

1. **Iterator, pointer and reference invalidation.**
   - Holding an iterator, pointer or reference into a `std::vector` across `push_back`, `emplace_back`, `insert`, `resize` or `reserve`: `auto& first = v[0]; v.push_back(x); use(first);`, or appending to `v` inside `for (auto& x : v)`.
   - `v.erase(it)` in a loop that then does `++it`: use `it = v.erase(it)` or `std::erase_if` (C++20).
   - `std::unordered_map`/`unordered_set` insertion can rehash and invalidate every iterator (references to elements stay valid). Modifying a `std::string` invalidates its `c_str()`, `data()` and any `string_view` into it.
2. **Dangling references and views.**
   - `std::string_view` or `std::span` bound to a temporary: `std::string_view name = path.filename().string();`, `std::string_view s = a + b;`, a `string_view` member or return value pointing into a local `std::string`.
   - `const auto& m = std::max(a, b + 1);`: `std::min`/`std::max`/`std::clamp` return a reference to an argument, here the temporary `b + 1`, dead at the `;`.
   - `for (auto& x : make_config().items())` where `items()` returns a reference: the temporary dies before the loop body runs (fixed in C++23).
   - Returning a reference or pointer to a local, or `s.c_str()` of a local `std::string`.
   - Lambdas capturing `[&]` or `[this]` that outlive the scope: stored in a `std::function` member, handed to `std::thread` and detached, posted to an executor, registered as a callback. Capture by value, or `weak_from_this()` for objects that may be destroyed first.
3. **Use after `std::move`.** Reading a moved-from object other than to assign, `clear()` or destroy it: `queue.push(std::move(msg)); log(msg.id);`. `std::move` on a `const` object silently copies.
4. **Ownership and special members.**
   - A class that owns a raw pointer (`new` in the constructor, `delete` in the destructor) with the implicit copy constructor and copy assignment: the first copy double-frees. Rule of zero (`std::unique_ptr`, `std::vector`) or rule of five (or `= delete` the copies).
   - Polymorphic base without `virtual ~Base()` deleted through `Base*` or held in `std::unique_ptr<Base>`: undefined behaviour, the derived destructor never runs.
   - Object slicing: a derived object passed or stored by value as the base (`std::vector<Shape>`, `void draw(Shape s)`, `catch (std::exception e)`).
   - Move constructor or move assignment not `noexcept`: `std::vector` reallocation copies every element instead of moving (`std::move_if_noexcept`).
   - Uninitialised members and locals: `int count;` with no default member initialiser and a constructor that does not set it, `bool done;` on the stack. Reading it is UB. Write `int count = 0;` or `{}`.
   - `new[]` released with `delete` (or `new` with `delete[]`, `malloc` with `delete`). Use `std::vector` or `std::unique_ptr<T[]>`.
   - Leaks on early return or exception between acquiring and releasing (`new`, `fopen`, a lock): use RAII (`std::make_unique`, `std::lock_guard`, `std::fstream`). In C, a single `goto cleanup` path.
5. **Smart pointers.**
   - `shared_ptr` cycles (parent and child both strong, a callback stored in an object that captures that object's `shared_ptr`) are never freed. Use `weak_ptr` for back references.
   - `shared_from_this()` in a constructor, or on an object not owned by a `shared_ptr`, throws `std::bad_weak_ptr` (C++17).
   - Two `shared_ptr`s built from the same raw pointer (`std::shared_ptr<T>(this)`, `shared_ptr<T> a(p), b(p)`) delete it twice.
6. **Integers (C and C++).**
   - `v.size() - 1` on an empty container wraps to `SIZE_MAX`; `for (size_t i = n - 1; i >= 0; --i)` never ends; `if (a - b < 0)` with unsigned operands is always false; `int len = s.size();` truncates.
   - Signed overflow is UB and the optimiser assumes it cannot happen: an `if (a + b < a)` overflow check is deleted. Check before the operation, or use `__builtin_add_overflow` (GCC, Clang) or C23 `ckd_add`.
   - Shifting by a negative count or by at least the operand's width is UB: `1 << 32`, and `1 << n` where `n` comes from input. Use `uint64_t{1} << n` with a range check. In C, and in C++ before C++20, `1 << 31` on a 32-bit `int` is UB too.
   - `char` signedness: `isalpha(c)`, `toupper(c)`, `isspace(c)` with a plain `char` holding a byte >= 0x80 is UB where `char` is signed (every x86 target, among others). Cast: `isalpha((unsigned char)c)`.
7. **Standard library traps.**
   - `std::map::operator[]` / `unordered_map::operator[]` used for lookup inserts a default element (a data race on a shared map, and growth). Use `find`, `contains` (C++20) or `at`.
   - `cv.wait(lock)` without a predicate: spurious wakeups, and a `notify_one` sent before the wait is lost. Use `cv.wait(lock, [&] { return ready; });` and set `ready` under the mutex.
   - A `std::thread` destroyed while joinable calls `std::terminate`: an early return or exception before `join()`. Use `std::jthread` (C++20) or join on every path.
   - An exception escaping a destructor: destructors are `noexcept` by default, so it calls `std::terminate`. Catch inside (a `flush()` or `close()` in a destructor).
   - `std::async(std::launch::async, f);` with the future discarded blocks at the end of the statement, so the work is not asynchronous at all.
   - `for (auto s : names)` over strings or large structs copies each element: `const auto&`. `for (const std::pair<std::string, int>& p : m)` over a `std::map` also copies (the key type is `const std::string`); use `const auto& [k, v]`.
   - `using namespace std;` (or any namespace) at file scope in a header leaks into every file that includes it.
8. **C strings and buffers.**
   - `gets` (removed in C11), `strcpy`, `strcat`, `sprintf`, `scanf("%s", buf)` with no width: overflow on long input. Use `fgets`, `snprintf`, `scanf("%63s", buf)`.
   - `strncpy(dst, src, sizeof dst)` leaves `dst` without a terminating NUL when `src` is that long. Set `dst[sizeof dst - 1] = '\0'` or use `snprintf`.
   - `snprintf` returns the length it would have written: a result `>= size` means truncation, and `p += snprintf(p, left, ...)` walks past the buffer after the first truncation.
   - `sizeof` on a pointer where the array size was meant: `void f(char buf[64]) { memset(buf, 0, sizeof buf); }` clears 8 bytes; `sizeof(arr) / sizeof(arr[0])` after `arr` decayed to a pointer.
   - Format string from data: `printf(msg)`, `fprintf(stderr, user_input)`, `syslog(LOG_ERR, buf)`. Use `printf("%s", msg)`.
   - `malloc(strlen(s))` without `+ 1` for the NUL; `memcpy` between overlapping ranges (use `memmove`).
9. **C allocation.**
   - `p = realloc(p, n);` leaks the original block when `realloc` returns NULL, then dereferences NULL. Assign to a temporary first.
   - Unchecked `malloc`, `calloc`, `realloc` results; `malloc(count * size)` with untrusted `count` can overflow to a small allocation (use `calloc(count, size)` or check).
   - Use after free and double free on error paths; a freed pointer kept in a struct without being set to NULL.
10. **Macros.** `#define SQ(x) x * x` makes `SQ(a + 1)` into `a + 1 * a + 1`: parenthesise each argument and the whole body. `#define MAX(a, b) ((a) > (b) ? (a) : (b))` evaluates an argument twice (`MAX(i++, j)`, `MAX(read_sensor(), 0)`). Multi-statement macros need `do { ... } while (0)`. Prefer `static inline` functions or `constexpr`.

## How to report

- **critical**: memory corruption or UB reachable on a common path: overflow from `strcpy`/`sprintf`/`scanf("%s")` on input, a user-controlled format string, a dangling `string_view` or iterator that is always read, double free on copy, `std::terminate` from a joinable thread on an error path.
- **major**: fails under realistic conditions: `realloc` leak and NULL dereference on failure, a missing virtual destructor on a type deleted through its base, `operator[]` inserting into a shared map, `cv.wait` with no predicate, signed overflow or `size() - 1` underflow in size arithmetic, a leak on an early-return path.
- **minor**: correct today but fragile or slow: a non-`noexcept` move constructor, `auto` copies in a range-for, `using namespace` in a header, an unchecked `snprintf` whose truncation is harmless (a log line).
- **nit**: style (`NULL` vs `nullptr`, east const, include order). clang-format and clang-tidy territory: skip.

Good finding:

> **critical** · `src/index/loader.cpp:41`: `std::string_view name = entry.path().filename().string();` binds a view to the temporary `std::string` returned by `string()`, which is destroyed at the end of the statement. Every later read of `name` (the `index_.emplace(name, ...)` on line 44) reads freed memory. Keep an owning copy: `std::string name = entry.path().filename().string();`.

Good suggestion (C `realloc` without losing the block):

```c
char *tmp = realloc(buf, new_cap);
if (tmp == NULL) {
    free(buf);
    return -ENOMEM;
}
buf = tmp;
cap = new_cap;
```

## Not a finding

- `for (int i = 0; i < v.size(); ++i)` over small containers: a `-Wsign-compare` warning, not a bug. Report `size() - 1` underflow and narrowing stores instead.
- Assigning to or calling `clear()` on a moved-from object; testing a moved-from `std::unique_ptr` against `nullptr` (it is guaranteed empty).
- `std::shared_ptr<Base> p = std::make_shared<Derived>();` without a virtual destructor: the control block deletes it as `Derived`.
- Unsigned wraparound: well defined (hashes, ring-buffer masks, sequence numbers). Only signed overflow is UB. `1 << 31` in code compiled as C++20 or later.
- `strcpy` of a literal into a buffer known to fit (`char state[16]; strcpy(state, "idle");`), and `strncpy` or `snprintf` followed by explicit termination or a truncation check.
- `auto` by value in a range-for over integers, pointers, `std::string_view` or small trivially copyable structs.
- `using namespace` inside a `.cpp` file or a function body.
- Raw `new` for objects with a parent that owns them (Qt `new QLabel(parent)`), and raw owning pointers handed straight to a C API that frees them.
- Generated and vendored code: `*.pb.cc`, flex and bison output, `third_party/`, `vendor/`.

## References

- [references/examples.md](references/examples.md): before/after code for invalidation, dangling views, the rule of five, `condition_variable`, `std::thread` lifetimes and C string handling.
