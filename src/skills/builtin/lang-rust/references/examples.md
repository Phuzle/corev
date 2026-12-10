# Rust edge cases: before and after

## A `select!` timer that never fires

```rust
// Before: a fresh sleep is created on every iteration. While events arrive faster than
// FLUSH_EVERY, the timer restarts each time and the partial batch is never flushed.
loop {
    tokio::select! {
        Some(ev) = rx.recv() => batch.push(ev),
        _ = tokio::time::sleep(FLUSH_EVERY) => flush(&mut batch).await?,
    }
}

// After: one interval that keeps its schedule across iterations.
let mut tick = tokio::time::interval(FLUSH_EVERY);
tick.set_missed_tick_behavior(MissedTickBehavior::Delay);
loop {
    tokio::select! {
        ev = rx.recv() => match ev {
            Some(ev) => batch.push(ev),
            None => return flush(&mut batch).await, // channel closed: final flush, then stop
        },
        _ = tick.tick() => flush(&mut batch).await?,
    }
}
```

## `RefCell` borrow held by a `match` scrutinee

```rust
// Before: the Ref from borrow() lives until the end of the match, so borrow_mut() panics.
match self.cache.borrow().get(&key) {
    Some(v) => v.clone(),
    None => {
        let v = load(&key);
        self.cache.borrow_mut().insert(key, v.clone());
        v
    }
}

// After: copy the lookup result out, so the shared borrow ends before the mutable one.
let hit = self.cache.borrow().get(&key).cloned();
match hit {
    Some(v) => v,
    None => {
        let v = load(&key);
        self.cache.borrow_mut().insert(key, v.clone());
        v
    }
}
```

## Dangling `CString` pointer

```rust
// Before: the CString is dropped at the end of the let statement; c_path dangles.
let c_path = CString::new(path)?.as_ptr();
let rc = unsafe { sys::open_file(c_path) };

// After: the owner lives as long as the pointer is used.
let c_path = CString::new(path)?;
// SAFETY: c_path is NUL-terminated and outlives the call; open_file does not keep the pointer.
let rc = unsafe { sys::open_file(c_path.as_ptr()) };
```

## `from_raw_parts` on a C buffer that may be NULL

```rust
// Before: the C API returns data == NULL for empty entries. from_raw_parts requires a
// non-null, aligned pointer even when len == 0, so this is UB for every empty entry.
let bytes = unsafe { slice::from_raw_parts(out.data, out.len) };

// After
let bytes: &[u8] = if out.len == 0 {
    &[]
} else {
    // SAFETY: on success with len > 0 the library sets data to len initialised bytes,
    // valid until the next call on this handle; we copy them out before returning.
    unsafe { slice::from_raw_parts(out.data, out.len) }
};
```

## Sorting floats

```rust
// Before: panics on the first NaN score.
results.sort_by(|a, b| b.score.partial_cmp(&a.score).unwrap());

// After: total order, NaN sorts after every number.
results.sort_by(|a, b| b.score.total_cmp(&a.score));
```

## `Eq` and `Hash` that disagree

```rust
// Before: equality ignores case, hashing does not. "Alice" == "alice", but they land in
// different buckets, so map.get(&"alice") misses an entry stored under "Alice".
#[derive(Hash)]
struct Username(String);
impl PartialEq for Username {
    fn eq(&self, other: &Self) -> bool {
        self.0.eq_ignore_ascii_case(&other.0)
    }
}
impl Eq for Username {}

// After: normalise once, derive both from the same data.
#[derive(PartialEq, Eq, Hash)]
struct Username(String);
impl Username {
    fn new(s: &str) -> Self {
        Self(s.to_ascii_lowercase())
    }
}
```

## `u64` ids for JavaScript clients

```rust
// Before: 9007199254740993 arrives in the browser as 9007199254740992.
#[derive(Serialize)]
struct Order {
    id: u64,
}

// After: send it as a string (serde_with).
#[serde_as]
#[derive(Serialize)]
struct Order {
    #[serde_as(as = "DisplayFromStr")]
    id: u64,
}
```
