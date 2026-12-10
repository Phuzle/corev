---
name: lang-php
description: PHP and Laravel bugs that pass tests, such as loose comparisons and type juggling, falsy return values, array key and reference traps, JSON and DateTime pitfalls, byte-based string functions, and Laravel mass assignment, env() and before-commit dispatch mistakes.
kind: language
languages: [php]
default: auto
version: 1
---
Assume PHPStan or Psalm and PHP-CS-Fixer already ran at the project's level: look for what they miss. Check `composer.json` (`"php"`, `laravel/framework`) before reporting version-dependent behaviour; PHP 8.0 changed how strings and numbers compare.

## What to look for

1. **Loose comparison and type juggling.**
   - `==` and `!=` between values of different types: `"1e3" == "1000"`, `"abc" == 0` (true before PHP 8.0, false since), `null == false`, `"0" == false`. Use `===` unless both sides are known to share a type.
   - `in_array($x, $list)` and `array_search($x, $list)` compare loosely: pass `true` as the third argument. `if (array_search(...))` also fails when the match is at index 0; compare `!== false`.
   - `strpos($haystack, $needle) == false` (or `!strpos(...)`) is true when the match is at position 0. Use `=== false`, or `str_contains`/`str_starts_with` (PHP 8.0+).
   - `switch` compares loosely; `match` (PHP 8.0+) compares strictly and throws `UnhandledMatchError` when no arm matches and there is no `default`.
   - `empty($x)` is true for `"0"`, `0`, `0.0`, `""`, `null`, `false` and `[]`: a quantity of `"0"` or a user named "0" counts as missing. `isset($a['k'])` is false when the value is `null`; use `array_key_exists` when null is a valid value.
2. **Return values that mean failure.**
   - `false` on failure, used as data: `file_get_contents`, `fopen`, `file`, `strtotime` (`date('Y-m-d', false)` prints 1970-01-01), `DateTime::createFromFormat`, `preg_match` (false on a regex error), `json_encode`. `preg_replace` returns `null` on error.
   - `@` suppressing the warning that explained the failure (`@file_get_contents($url)`), with no check of the return value.
3. **JSON.**
   - `json_decode` returns `null` for invalid input, indistinguishable from the JSON literal `null`. Pass `JSON_THROW_ON_ERROR` (PHP 7.3+) or check `json_last_error()`. Without `true` (or `associative: true`) it returns `stdClass` objects, not arrays.
   - `json_encode` returns `false` on invalid UTF-8 (often from a byte-based `substr` cutting a character): use `JSON_THROW_ON_ERROR`, or `JSON_INVALID_UTF8_SUBSTITUTE` for user text.
   - An array with non-sequential keys encodes as an object: `json_encode(array_filter($items))` gives `{"0":…,"2":…}` once an element is removed. Wrap with `array_values`.
4. **Arrays and references.**
   - `array_merge` renumbers integer keys (including numeric-string keys such as `"42"`), so id-keyed arrays lose their ids; `$a + $b` keeps keys and ignores duplicates from `$b`. Pick the one that matches the intent.
   - `foreach ($items as &$item)` leaves `$item` referencing the last element; a later `foreach ($items as $item)` overwrites that element. `unset($item)` after the loop.
   - `array_filter`, `array_unique` and `array_diff` preserve keys, so `$result[0]` may not exist.
5. **Types.**
   - No `declare(strict_types=1)` in a codebase that uses it: scalar parameter types coerce (`"42"` becomes `42`, `true` becomes `"1"`), so the declared type does not reject bad input. It applies per file, to calls made from that file.
   - A typed property with no default is uninitialised, not null: reading it throws `Error` ("must not be accessed before initialization"). `?Foo $foo;` needs `= null` too.
   - `Status::from($input)` throws `ValueError` for unknown values, a 500 on user input; `tryFrom` returns `null` (PHP 8.1+ backed enums).
6. **Dates and strings.**
   - `DateTime` is mutable: `$end = $start->modify('+1 day')` changes `$start` too, and so does `add()`/`sub()` on a shared instance or a default property. Use `DateTimeImmutable`. Carbon is mutable as well (`addDay()` changes the instance); use `CarbonImmutable` or `->copy()`.
   - `strlen`, `substr`, `str_pad`, `ucfirst`, `wordwrap`, `strrev` count and cut bytes: `strlen("é")` is 2, and `substr` can split a UTF-8 character. Use `mb_strlen`, `mb_substr`, `mb_str_pad` (PHP 8.3+). `strtoupper`/`strtolower` only change ASCII letters since PHP 8.2; use `mb_strtoupper`.
7. **Security-sensitive forms** (one line each; the `security` skill owns the rest).
   - `==` or `===` on secrets, tokens, HMACs or password hashes: use `hash_equals` (constant time, and `==` treats `"0e123…"` digests as equal numbers) and `password_verify`.
   - `unserialize` on request, cookie or cache data an attacker can reach: object injection. Use `json_decode`, or `['allowed_classes' => false]`.
   - `extract($_POST)` or `extract($request->all())` overwrites local variables, including ones checked later.
8. **Laravel.**
   - `protected $guarded = [];` with `Model::create($request->all())` or `->fill($request->all())`: any column, including `is_admin` or `account_id`, is writable. Use `$request->validated()` and `$fillable`.
   - `env()` outside `config/*.php`: after `php artisan config:cache` the `.env` file is not loaded and `env()` returns `null`. Read `config('services.x.key')` instead.
   - Jobs, events, mail and notifications dispatched inside `DB::transaction(...)` can run before the commit (or after a rollback). Use `->afterCommit()`, or `'after_commit' => true` on the queue connection.
   - Query builder writes skip the model: `Post::where(...)->update([...])` and `->delete()` fire no `updating`/`deleted` events or observers and apply no mutators. Load and save the models when those matter.
   - `chunk()` while updating the column the query filters on skips rows; use `chunkById()`. `Model::all()` or `->get()` on a growing table loads every row; paginate, `lazy()` or `cursor()`.
   - `firstOrCreate`/`updateOrCreate` are a `SELECT` then an `INSERT`: concurrent requests create duplicates unless a unique index backs them (then catch `UniqueConstraintViolationException`, or use `createOrFirst` on Laravel 10+).
   - `{!! $value !!}` prints unescaped HTML; use `{{ }}` for anything user-controlled.

## How to report

- **critical**: security or money on a common path: a token compared with `==`, mass assignment of `is_admin`, `env()` returning `null` for a payment key in production, `strpos() == false` that accepts or rejects every request, `unserialize` on a cookie.
- **major**: wrong results under realistic input: `in_array` without strict on mixed types, `empty("0")` dropping a valid value, a mutated shared `DateTime`, `json_decode` failures read as `null`, `array_merge` losing id keys, jobs dispatched before commit, `from()` on user input.
- **minor**: fragile but correct today: missing `strict_types` in one new file of a strict codebase, `@` with the result checked right after, `strlen` on strings that are ASCII by construction (hex ids, slugs).
- **nit**: formatting and PSR-12 style. Skip.

Good finding:

> **major** · `app/Http/Controllers/ProductController.php:41`: `array_filter($products, fn ($p) => $p['visible'])` keeps the original keys, so as soon as a product in the middle is hidden `json_encode` emits an object (`{"0":…,"2":…}`) instead of a list, and the mobile client's array decoding fails. Wrap it: `array_values(array_filter(...))`.

Good suggestion (dates that must not move under the caller):

```php
$startsAt = new DateTimeImmutable($row['starts_at']);
$endsAt = $startsAt->modify('+30 days'); // a new object; $startsAt is unchanged
```

## Not a finding

- `==` between values already known to share a type: two `int` parameters under `strict_types`, two enum cases, two `DateTimeInterface` objects (compares the instant).
- `empty()` on arrays, or on values that can't be `"0"` (objects, a model id where 0 is invalid anyway).
- `array_merge` on lists or string-keyed arrays where renumbering is intended; spread `[...$a, ...$b]` on lists.
- No `declare(strict_types=1)` when the codebase uses it nowhere: a project-wide choice, not a defect in this diff. Blade templates and config files never need it.
- `env()` inside `config/*.php`.
- `@mkdir($dir)` followed by an `is_dir($dir)` check (the race-safe idiom), or another `@` whose return value is checked.
- `Model::all()` on small, bounded tables (countries, plans, settings).
- Query builder `update()`/`delete()` on models with no observers, events or mutators, when the bulk write is intended.
- `{!! !!}` on HTML the app renders itself (a view, an `HtmlString`), not on user input.
- `switch` on values of one known type (enum cases, ints under `strict_types`).

## References

- [references/examples.md](references/examples.md): before/after code for `strpos`, strict `in_array`, reference loops, JSON flags, shared `DateTime` and after-commit dispatch.
