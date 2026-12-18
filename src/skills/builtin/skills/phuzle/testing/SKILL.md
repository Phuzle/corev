---
name: testing
description: Checks whether the tests prove the change, such as changed behaviour with no test, missing edge cases, assertions that can't fail, unawaited async tests, testing the mock, flaky tests, focused or skipped tests, and weakened or deleted assertions.
kind: review
languages: [typescript, javascript, python, go, rust, java, kotlin, csharp, c, cpp, ruby, php, swift]
agents: [tests, correctness]
default: auto
version: 1
---
For each behaviour the change adds or alters, find the test that would fail if the change were reverted. If there is none, or the one there can't fail, that is the finding. Read test files as carefully as the code: a green test that proves nothing is trusted, so it is worse than a missing one.

## What to look for

1. **Changed behaviour with no test change.** A new branch, condition, return value, error, status code or bug fix that no test touches.
   - Look for the sibling test before claiming there is none: `foo.test.ts`, `__tests__/`, `foo_test.go`, `test_foo.py`, `FooTest.java` under `src/test/java`, `spec/foo_spec.rb`, `FooTests.cs`. It may already cover the case unchanged.
   - A bug fix needs a regression test that fails without the fix. Name the input that reproduces the bug.
   - Say which case to add ("an order with a 100% discount"), not "add tests".
2. **Assertions that can't fail.**
   - Truthiness on values that are always truthy: `expect(result).toBeTruthy()` or `toBeDefined()` on an object or array (`[]` and `{}` are truthy), `assertNotNull` on a method that never returns null.
   - Matchers never invoked: `expect(spy).toHaveBeenCalled` without `()`, `expect(x)` with no matcher, AssertJ `assertThat(result);` with nothing chained.
   - Python mocks: `assert mock.called_once_with(x)` reads an attribute that returns a child `Mock`, which is truthy, so it passes on Python < 3.12 (3.12 raises `AttributeError` for these names). Use `mock.assert_called_once_with(x)`.
   - Assertions that may never run: inside a `catch` block with no `expect.assertions(n)` (passes when nothing throws), in a `forEach` over a possibly empty list, or after the raising call inside `with pytest.raises(...)`.
   - Catch-alls that pass on the wrong error: `toThrow()` with no argument, `pytest.raises(Exception)`, `assertThrows(Exception.class, ...)`, RSpec `raise_error` with no class, JUnit 4 `@Test(expected = ...)` (any line may throw it). A `TypeError` from a typo in the test satisfies them.
   - `expect(parse(input)).toThrow()` calls `parse` before `expect` sees it; the test errors instead of asserting. Write `expect(() => parse(input)).toThrow(ParseError)`.
   - Expected values computed by the code under test or a copy of its formula; a value compared with itself.
   - Go: `if err != nil { t.Log(err) }` logs and passes; only `err == nil` checked, never the result.
3. **Async tests that pass without waiting.**
   - Jest, Vitest, Mocha: a promise neither awaited nor returned. `expect(p).rejects.toThrow()` or `.resolves` without `await`, `.then(() => expect(...))` without `return`, `items.forEach(async (x) => ...)` (`forEach` doesn't wait). The test function returns, the runner marks it passed, and a later failure is an unhandled rejection at best.
   - Python: `async def test_*` in a plain `unittest.TestCase` (not `IsolatedAsyncioTestCase`) returns a coroutine nobody awaits and passes. Under pytest with no async plugin or marker (`pytest-asyncio`, `anyio`), pytest < 8.4 skips it with only a warning.
4. **Testing the mock instead of the code.** The test stubs a collaborator and asserts on the stub's own return value, or mocks the unit under test (`jest.mock("./pricing")` in `pricing.test.ts`, `@patch("billing.compute_total")` in the test of `compute_total`, a Mockito `spy` with `doReturn` on the method being tested). Only interactions asserted (`toHaveBeenCalledWith`, `verify(repo).save(any())`) when the result is observable; `any()` where the argument is the point.
5. **Over-mocking internal collaborators.** Mocking pure helpers, mappers, value objects, or the ORM in a repository test pins the implementation and hides the bug (the SQL never runs). Mock at process boundaries: network, clock, randomness, filesystem, third-party SDKs. For the database prefer a fake you own or a real instance (Testcontainers, a transaction rolled back per test).
   - `MagicMock()` or `patch(...)` without `spec`, `autospec=True` or `create_autospec` accepts any attribute and call signature, so the test stays green after a rename. TypeScript mocks cast with `as any` drift the same way.
6. **Missing edge cases for what the change branches on.** Ask only for cases the new code handles or plausibly breaks:
   - empty and missing (`[]`, `""`, `null`/`None`/`nil`, absent key), one element, duplicates;
   - boundaries: `0`, `-1`, maximum length, exactly at the limit or page size, the last page;
   - error paths: the dependency throws, times out, returns 4xx/5xx or malformed data; partial failure in a batch;
   - text: multi-byte and combining characters, emoji, case folding (`"ß"`, Turkish `"I"`) when the code slices, counts, compares or normalises strings;
   - time: DST changes, month ends, Feb 29, non-UTC time zones when the code does date math;
   - concurrency: two requests racing the same check-then-write, a retried job running twice.
   - For parsers, serialisers and code with a clear invariant, a property-based test may be the better ask (the formal-verification skill covers it).
7. **Flaky tests.**
   - Real time: `Date.now()`, `new Date()`, `datetime.now()`, `time.Now()`, `LocalDate.now()` compared with fixed values. Fake it: `jest.useFakeTimers()`/`vi.useFakeTimers()` with `setSystemTime`, `freezegun` or `time-machine`, an injected `java.time.Clock` (`Clock.fixed`), a clock interface in Go.
   - Sleeping to wait for async work: `await sleep(100)`, `time.sleep(0.5)`, `Thread.sleep`, `time.Sleep`. Wait on the condition (Testing Library `waitFor`, Awaitility `await().atMost(...)`, testify `assert.Eventually`) or on a channel, latch, event or returned promise.
   - Order assumed where none is guaranteed: Go map iteration, Java `HashMap`/`HashSet`, Python `set` of strings, SQL without `ORDER BY`, results collected from goroutines or threads. Sort first, or use `ElementsMatch`, `assertCountEqual`, `containsExactlyInAnyOrder`.
   - Unseeded randomness (`Math.random`, `random`, `rand.Intn`, Faker) in inputs or expected values.
   - Real network and fixed ports: real hosts in unit tests, `listen(8080)`. Use `httptest.NewServer`, port `0`, `msw`, `nock`, `responses`, WireMock.
   - Shared state: tests that depend on another test's rows or on run order; singletons and caches not reset; env vars set without restore (use `monkeypatch.setenv`, `t.Setenv`); fixed temp paths (use `t.TempDir()`, `tmp_path`); parallel workers (`t.Parallel()`, `pytest-xdist`, Jest workers) sharing one database or file.
   - Time zone and locale: `toLocaleString()`, `String.format("%.2f", x)` with the default locale (a comma in `de_DE`), `strftime("%b")`, output that differs between a laptop and UTC CI.
8. **Focused or skipped tests left in.** `it.only`, `describe.only`, `test.only`, `fit`, `fdescribe` silence the rest of the file (in Mocha the whole run, unless it uses `--forbid-only`). New skips: `it.skip`, `xit`, `xdescribe`, `@pytest.mark.skip`, `@unittest.skip`, `@Disabled` (JUnit 5), `@Ignore` (JUnit 4), `t.Skip()`, RSpec `skip`/`pending`, xUnit `[Fact(Skip = "...")]`, Rust `#[ignore]`. `@pytest.mark.xfail` without `strict=True` passes whether the test fails or not.
9. **Snapshot abuse.** Huge snapshots (whole pages, full API responses) nobody reads; a `.snap` or golden file rewritten wholesale (`jest -u`, an `-update` flag) in the same PR as a behaviour change. Read the snapshot diff as assertions and check each changed value is intended. Snapshots that embed timestamps, random ids or absolute paths. Prefer targeted assertions or small inline snapshots (`toMatchInlineSnapshot`).
10. **Deleted or weakened assertions.** Removed `expect`/`assert` lines; `toEqual` loosened to `toMatchObject` or `expect.objectContaining`; an exact count turned into `toBeGreaterThan(0)` or `assertFalse(list.isEmpty())`; a widened tolerance; an expected value edited to match the new output with no reason given; a deleted test; a raised timeout; retries added to hide flakes (`jest.retryTimes`, `@pytest.mark.flaky(reruns=3)`).
11. **Tests that encode the bug.** An expected value that is wrong for the domain (a price in cents formatted as dollars, a total that ignores the discount, an off-by-one page count) was probably copied from the code's output. Say why the value is wrong.
12. **Fixtures with real data or secrets.** Real customer names, emails, phones or addresses from a production export; live-looking keys (`sk_live_`, `AKIA`, `ghp_`, `xoxb-`), JWTs or private keys under `test/`. Use `example.com`, `555-0100` numbers, seeded Faker, obviously fake keys (the privacy and security skills cover the rest).

## How to report

Say what the test fails to prove, the input or path that would slip through, and the test to write.

- **critical**: the suite stops protecting something important, or the test does harm. A committed `.only`, or a skip that disables the tests for auth, payments or data deletion; the only assertion on such a path deleted; a live secret or real customer data in a fixture; a test that talks to a production service or database.
- **major**: changed behaviour on a main path with no test; an assertion that can't fail on the code being changed; an async test that doesn't wait; a test that only exercises its own mock; a new flaky test (real sleep, real clock, unordered comparison); a bug fix with no regression test.
- **minor**: a missing edge case on a secondary path; over-mocking that makes the test brittle but still exercises the change; a skip with a reason and a ticket; an oversized snapshot; a catch-all `toThrow()`.
- **nit**: test names, arrange/act/assert layout, `assertEquals` argument order, duplicated setup. Usually skip.

Good finding:

> **major** · `src/billing/invoice.test.ts:41`: this test passes even if `finalize` resolves. `expect(service.finalize(draft)).rejects.toThrow(...)` is neither awaited nor returned, so Jest ends the test before the promise settles, and the double-finalize guard added in `invoice.ts:58` is untested. Make the callback `async` and `await` the expectation.

Good suggestion (the same test, made able to fail):

```ts
it("rejects finalizing an invoice twice", async () => {
  await service.finalize(draft);
  await expect(service.finalize(draft)).rejects.toThrow(AlreadyFinalizedError);
});
```

## Not a finding

- Refactors, renames, formatting, dependency bumps, generated code and config with no behaviour change.
- Missing tests for trivial code (getters, DTOs, constants, log lines, wiring) or for behaviour an existing test already covers. Search for it before asking.
- Mocks at real boundaries: HTTP clients, payment and email providers, the clock, randomness, the filesystem.
- Truthiness checks on values that really can be falsy: booleans, `Optional`, nullable results, possibly empty lists.
- Sleeps and timers under fake timers (`jest.advanceTimersByTime`, a frozen clock), or a test of a timeout itself with a small bound.
- Conditional skips with a reason: `if testing.Short() { t.Skip(...) }`, `skipif(sys.platform == "win32", ...)`, integration tests skipped when `DATABASE_URL` is unset, JUnit `@EnabledIfEnvironmentVariable`.
- Order-independent comparisons: Go maps compared with `reflect.DeepEqual` or `cmp.Diff`, Python `dict` iteration (insertion-ordered since 3.7), JS `Map` and `Set` (insertion order).
- Snapshot updates whose diff matches the intended change; small inline snapshots.
- Style debates: one assert per test, naming schemes, table-driven vs separate tests, coverage percentages.
