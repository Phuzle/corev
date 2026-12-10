---
name: lang-python
description: Python behaviour that passes tests and breaks in production, such as mutable defaults, late-binding closures, broad excepts, mutation during iteration, eager defaults, asyncio misuse, missing request timeouts, pandas chained assignment, Django ORM traps and syntax newer than requires-python.
kind: language
languages: [python]
default: auto
version: 1
---
Assume ruff or flake8 already ran: look for runtime behaviour they accept. Before any version claim, read `requires-python` in `pyproject.toml` (or `python_requires` in `setup.py`/`setup.cfg`, the CI matrix, `.python-version`), and the pinned versions of Django, pandas and numpy.

## What to look for

1. **Shared mutable state.**
   - Mutable default arguments: `def add(item, items=[])`, `def build(opts={})`. The default is created once, when `def` runs, and every call that mutates it changes it for later calls (and, in a server, for other users). Default to `None` and create inside.
   - Class attributes holding mutable values (`class Cart: items = []`) are shared by every instance. Dataclasses reject `list`/`dict`/`set` defaults at import, but before 3.11 they accept other mutable instances (`cfg: Config = Config()`), shared by all instances: use `field(default_factory=Config)`.
   - `[[0] * cols] * rows` repeats one inner list, so `grid[0][0] = 1` changes every row. Use `[[0] * cols for _ in range(rows)]`. Same for `[{}] * n`.
   - Late-binding closures: `[lambda: i for i in range(3)]` all return `2`; callbacks registered in a loop (`btn.on_click(lambda: open_item(item))`) all see the last `item`. Bind now: `lambda item=item: ...` or `functools.partial`.
2. **Exceptions and asserts.**
   - Bare `except:` and `except BaseException:` also catch `KeyboardInterrupt`, `SystemExit` and `GeneratorExit`, and in asyncio `CancelledError` (a `BaseException` since 3.8), so Ctrl-C, `sys.exit()` and task cancellation get swallowed. Catch `Exception`, and re-raise `CancelledError` when catching broadly in a coroutine.
   - `assert` for input validation or permission checks: `python -O` removes asserts. Raise an explicit exception.
3. **Identity, truthiness and hashing.**
   - `x is "admin"`, `n is 1000`, `a is b` on strings or numbers works by accident for small ints and interned strings in CPython (3.8+ warns `SyntaxWarning: "is" with a literal`). Use `==`; keep `is` for `None`, sentinels and enum members.
   - `if not limit:` / `if x:` when `0`, `""`, `[]` or `0.0` are valid values: `page_size = page_size or 50` overrides an explicit `0`. Use `if x is None`. A pandas `DataFrame` or numpy array in a boolean context raises `ValueError`.
   - Defining `__eq__` without `__hash__` sets `__hash__` to `None`: instances can no longer go in sets or be dict keys. Hashing mutable fields breaks set membership after mutation.
4. **Iteration.**
   - Changing a dict's size while iterating it raises `RuntimeError: dictionary changed size during iteration`; removing from a list while iterating it silently skips elements. Iterate over `list(d)` or build a new collection.
   - Generators, `map`, `filter`, `zip`, file objects and `csv.reader` are single-use: the second loop sees nothing, and `any(...)` or `next(...)` consumes items. Materialize with `list()` when iterating twice.
   - Eager defaults: `d.get(key, load_default())`, `d.setdefault(k, make())` and `getattr(o, "x", compute())` evaluate the default even when the key exists. Check first.
   - `defaultdict` inserts on read: `if counts[user_id]:` adds an entry for every lookup, so `len(counts)` and the serialized dict grow with keys never set. Use `in` or `.get()`.
5. **Numbers and strings.**
   - `round()` rounds half to even: `round(2.5) == 2`, `round(0.5) == 0`, and `round(2.675, 2) == 2.67` from binary floats. For money use `Decimal.quantize(..., rounding=ROUND_HALF_UP)` (the i18n skill owns money).
   - `str.strip("abc")`, `lstrip` and `rstrip` remove any of those characters, not the substring: `"logs.csv".rstrip(".csv")` is `"log"`. Use `removesuffix`/`removeprefix` (3.9+).
   - numpy fixed-width integers wrap silently in array operations: an `int32` column of cents or byte counts overflows past 2,147,483,647 without an error. The default integer was `int32` on Windows before numpy 2.0.
6. **Files, paths and time.**
   - `open(path)` without `encoding=` uses the locale encoding (often cp1252 on Windows), so UTF-8 files fail or corrupt there. Pass `encoding="utf-8"` in text mode.
   - `os.path.join("uploads", name)` and `Path("uploads") / name` discard the earlier parts when `name` is absolute (`"/etc/passwd"`). The security skill owns traversal; flag the join.
   - `time.time()` for durations, timeouts or rate limits jumps with clock changes: use `time.monotonic()` or `time.perf_counter()`. `datetime.utcnow()` (deprecated in 3.12) and bare `datetime.now()` are naive; time zones belong to the i18n skill.
7. **asyncio.**
   - A coroutine called without `await` never runs: `notify(user)` alone only logs "coroutine 'notify' was never awaited".
   - Blocking calls inside `async def` stall every request on the loop: `requests`, `time.sleep`, sync DB drivers, `subprocess.run`, big file reads. Use async clients, `await asyncio.sleep`, or `await asyncio.to_thread(...)` (3.9+).
   - `asyncio.create_task(job())` with the result discarded: the loop keeps only a weak reference, so the task can be garbage-collected mid-run, and its exception is never seen. Keep a reference (a set plus `add_done_callback(set.discard)`), or use `asyncio.TaskGroup` (3.11+).
   - `asyncio.gather(*aws)` raises the first exception but doesn't cancel the others, which keep running; with `return_exceptions=True` the errors come back as values that must be checked. `TaskGroup` cancels siblings on failure.
8. **Common libraries.**
   - `requests.get/post` (and `Session` calls) without `timeout=`: there is no default, so a stalled server hangs the worker forever. `httpx` defaults to 5 seconds; `urllib.request.urlopen` waits forever without `timeout`.
   - `subprocess.run(f"git log {ref}", shell=True)` or a single command string: quoting bugs and shell injection. Pass a list without `shell=True`, and use `check=True` or read `returncode`.
   - Logging with f-strings (`log.debug(f"payload {big}")`) formats even when the level is off and defeats grouping by message template: use `log.debug("payload %s", big)`. Use `log.exception` inside `except` to keep the traceback.
   - pandas chained assignment: `df[df.age > 30]["flag"] = True` writes to a temporary copy (`SettingWithCopyWarning`; under Copy-on-Write, the default from pandas 3.0, it never changes `df`). Use `df.loc[df.age > 30, "flag"] = True`. `df = df.dropna(inplace=True)` sets `df` to `None`.
   - Django: `QuerySet.update()` and `bulk_create()` skip `save()` and the `pre_save`/`post_save` signals (`update()` also skips `auto_now`). `Model.objects.get()` raises `DoesNotExist` or `MultipleObjectsReturned`: on request input use `get_object_or_404` or handle both. `select_for_update()` outside `transaction.atomic()` raises `TransactionManagementError` in autocommit, yet passes under `TestCase`, which wraps each test in a transaction.
9. **Syntax newer than the project supports.** Runtime-evaluated `list[int]`, `dict[str, int]` need 3.9; `X | Y` in annotations, aliases or `isinstance` needs 3.10; `match` 3.10; `except*`, `TaskGroup` and `typing.Self` 3.11; `type Alias = ...` and `@override` 3.12. `from __future__ import annotations` defers annotations, but pydantic, FastAPI and `typing.get_type_hints` still evaluate them.

## How to report

- **critical**: data corruption, exposure or a crash on a common path: a mutable default or class attribute that leaks one user's data into another request, `select_for_update()` outside `atomic` in payment code (fails on every production call), an `assert` as the only permission check, `shell=True` with request input.
- **major**: wrong results or hangs under realistic conditions: an outbound `requests` call with no timeout on a request path, late-binding callbacks, chained assignment that never writes, a `create_task` result dropped, a blocking call in `async def`, a bare `except` swallowing cancellation, `QuerySet.update()` where a signal sends the receipt, `open()` without encoding on user files.
- **minor**: fragile but bounded: `round()` on display values, `time.time()` for a logged duration, an eager `dict.get` default that is cheap, f-string logging off the hot path, syntax a newer runtime would need when CI already pins one.
- **nit**: style a linter owns (`== None`, comprehension vs loop). Usually skip.

Good finding:

> **critical** · `billing/services.py:27`: `Invoice.objects.select_for_update().get(pk=invoice_id)` runs outside `transaction.atomic()`. In production (autocommit) Django raises `TransactionManagementError: select_for_update cannot be used outside of a transaction` on every call; the tests pass only because `TestCase` wraps each test in a transaction. Wrap the read and the `save()` in `with transaction.atomic():`.

Good suggestion (keep a reference to background tasks):

```python
_background: set[asyncio.Task[None]] = set()

def spawn(coro: Coroutine[Any, Any, None]) -> None:
    task = asyncio.create_task(coro)
    _background.add(task)
    task.add_done_callback(_background.discard)
```

## Not a finding

- `None` as the default with the mutable value created inside; tuples or `frozenset` as defaults; a mutable default used on purpose as a memo cache with a comment.
- `is` and `is not` with `None`, sentinels (`_MISSING = object()`), enum members, or `True`/`False` when the exact type matters.
- `if items:` where empty and `None` mean the same thing.
- `except Exception:` that logs and re-raises, or sits at a top-level boundary (worker loop, CLI `main`, request middleware).
- `assert` in tests, and for internal invariants that aren't input validation.
- `list[int]`, `X | None` and `match` when `requires-python` allows them, in `.pyi` stubs, or in annotations under `from __future__ import annotations` that nothing evaluates.
- `datetime.now(timezone.utc)` and `datetime.now(tz=...)`: they're aware.
- `requests` calls through a `Session` or adapter that sets a default timeout (read its setup).
- `open(path, "rb")` or `"wb"`: binary mode takes no encoding.
- `shell=True` with a constant command and no interpolated values.
- `defaultdict` lookups in code that only builds the dict.
- `.get()` on a primary key the code just created or received from a trusted foreign key.

## References

- [references/examples.md](references/examples.md): before/after code for mutable defaults, late binding, asyncio tasks, pandas `.loc`, Django locking and timeouts.
