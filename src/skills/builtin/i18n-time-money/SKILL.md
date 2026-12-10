---
name: i18n-time-money
description: Finds time, locale, money and unit bugs, such as naive or misparsed datetimes, DST and month-end arithmetic, wrong format tokens, locale-dependent formatting and case mapping, untranslatable UI copy, floats for money, lost cents and mixed-up units.
kind: review
languages: [typescript, javascript, python, go, rust, java, kotlin, csharp, c, cpp, ruby, php, swift, sql, html]
agents: [correctness]
default: auto
version: 1
---
These bugs pass every test written in the author's time zone, locale and currency. For each suspect line, name the input that breaks it: a user in UTC-6, the night the clocks change, Jan 31 or Feb 29, an amount in JPY, a server whose locale is `de-DE` or `tr-TR`.

## What to look for

1. **Floating point for money.**
   - `parseFloat(price)`, `Number(amount)`, `float`/`double` fields, `FLOAT`/`REAL`/`DOUBLE PRECISION` columns, then sums or equality: `0.1 + 0.2 !== 0.3`, so a "paid in full" check fails. Use integer minor units or a decimal type (`NUMERIC(p, s)`, `Decimal`, `BigDecimal`, C# `decimal`).
   - Decimals built from floats keep the float's error: Python `Decimal(0.15)` is `0.14999…`, Java `new BigDecimal(0.1)` is `0.1000000000000000055…`. Use `Decimal("0.15")`, `new BigDecimal("0.1")` or `BigDecimal.valueOf(0.1)`.
   - `Math.round(x * 100) / 100` and `toFixed(2)` on floats: `(1.005).toFixed(2)` is `"1.00"`.
   - Java `BigDecimal.equals` compares scale (`2.0` vs `2.00` is false): use `compareTo`. `divide` without a scale throws `ArithmeticException` on `1/3`; `setScale(2)` without a `RoundingMode` throws when rounding is needed.
   - Postgres `money`: no currency, and its text format follows `lc_monetary`.
2. **Currency as an afterthought.**
   - `amount * 100` or `/ 100` for every currency: JPY and KRW have no minor unit, BHD, KWD and JOD have three. Payment APIs take minor units, so a ¥1,500 order becomes ¥150,000. Take the exponent from the payment provider's table or `Currency.getInstance(code).getDefaultFractionDigits()`, not a constant.
   - An amount stored, passed or cached without its currency code; summing, comparing or netting amounts in different currencies; a hard-coded `"$" + amount`.
   - FX conversion with a float rate, or with no stated rounding step.
3. **Rounding mode and place.**
   - Defaults differ: Python `round()` and `Decimal.quantize` use half-even (`round(2.5) == 2`), so does C# `Math.Round`; JS and Java `Math.round(-2.5)` give `-2`; Java `DecimalFormat` uses `HALF_EVEN`; PHP `round` and Ruby `Float#round` go half away from zero. Check the mode matches the invoice, tax or ledger rule.
   - Tax rounded per line then summed differs from tax on the total (three lines of 1.05 at 7%: 0.21 vs 0.22). A change that moves rounding from one to the other changes totals.
   - Splitting: `total / n` rounded per share loses or invents cents (`100.00 / 3` gives `3 × 33.33 = 99.99`). Give the remainder to some shares so they sum to the total.
4. **Naive and misparsed datetimes.**
   - Python: `datetime.utcnow()` and `utcfromtimestamp()` return naive values (deprecated in 3.12); `.timestamp()` on a naive value assumes local time; mixing naive and aware raises `TypeError: can't compare offset-naive and offset-aware datetimes`. Use `datetime.now(timezone.utc)`, in Django `timezone.now()`. A pytz zone passed as `tzinfo=` gets its LMT offset (`-04:56` for New York): use `zoneinfo` or `tz.localize()`.
   - JS: `new Date("2024-03-10")` is UTC midnight but `new Date("2024-03-10T00:00")` is local midnight; `new Date(2024, 2, 10)` and `getMonth()` count months from 0; `getDay()` is the weekday, `getDate()` the day of month; `Date.parse("03/10/2024")` is implementation-defined.
   - Java/Kotlin: `LocalDateTime` for an instant (`createdAt`, `expiresAt`) or `LocalDateTime.now()` on the JVM's zone: use `Instant` or `OffsetDateTime`. A shared static `SimpleDateFormat` is not thread-safe.
   - C# `DateTime.Now` stored next to UTC values, `DateTimeKind.Unspecified` from parsing: prefer `DateTimeOffset`. Rails `Time.now` and `Date.today` ignore `Time.zone`: `Time.current`, `Date.current`. PHP `DateTime::modify` mutates the shared object: `DateTimeImmutable`. Go `time.Parse` without an offset returns UTC: `time.ParseInLocation`.
5. **Database time types.** Postgres `timestamp` (without time zone) for instants, often next to `timestamptz` columns; MySQL `TIMESTAMP` converts from the session zone and ends in 2038, `DATETIME` doesn't convert; `now()::date` and `CURRENT_DATE` use the session `TimeZone`.
6. **Dates that shift by a day.** Birthdays, due dates and holidays stored as midnight timestamps and shown in another zone render the previous day; `toISOString().slice(0, 10)` is the UTC date, not the user's; "today" or a daily limit computed in the server's zone. Keep date-only values as `date`, `LocalDate`, `"YYYY-MM-DD"` strings or Temporal `PlainDate`.
7. **DST and calendar arithmetic.**
   - Elapsed time vs wall time: JS `+ 24 * 60 * 60 * 1000` and Java `ZonedDateTime.plusHours(24)` are 24 real hours, not "same time tomorrow" across a DST change. Python is the reverse: `aware + timedelta(hours=24)` on a `zoneinfo` datetime keeps the wall time (23 or 25 real hours), so do elapsed-time math in UTC. For wall times use calendar APIs (`ZonedDateTime.plusDays`, date-fns `addDays`, Luxon `plus({ days: 1 })`).
   - A job at 02:30 local is skipped on spring-forward day; one in the repeated autumn hour (01:30 in the US, 02:30 in central Europe) runs twice. Zones that switch at 00:00 (Brazil until 2019) have a day with no midnight: use start-of-day APIs (`atStartOfDay(zone)`).
   - A fixed offset (`-05:00`) stored for a future local event instead of a zone id (`America/New_York`).
   - Month end: JS `setMonth(getMonth() + 1)` on Jan 31 lands on Mar 3, as does Go `AddDate(0, 1, 0)`; Python `d.replace(year=d.year + 1)` raises `ValueError` on Feb 29. `plusMonths(1)` and `relativedelta(months=1)` clamp, so a monthly anchor drifts (Jan 31, Feb 28, Mar 28) unless each date is computed from the original.
8. **Format and parse tokens.** Java `DateTimeFormatter` and `SimpleDateFormat`: `YYYY` is the week-based year (2024-12-30 prints `2025-12-30`), `DD` is day of year (Feb 5 prints `02-36`), `mm` is minutes, `hh` without `a` drops PM. date-fns throws `RangeError` on `YYYY` and `DD`. moment and dayjs use `YYYY`/`DD`, but `dd` there is a weekday name. Python `%M` is minutes. Go layouts are `2006-01-02 15:04:05`; `"YYYY-MM-DD"` prints literally. Table: [references/format-tokens.md](references/format-tokens.md).
9. **Clocks and timestamps.**
   - Durations from the wall clock (`Date.now()` deltas, `time.time()`, `System.currentTimeMillis()`, `DateTime.Now`) jump with NTP: `performance.now()`, `process.hrtime.bigint()`, `time.monotonic()`, `System.nanoTime()`, `Stopwatch`.
   - Timestamps compared as strings: `"2024-03-10T10:00:00+01:00" > "2024-03-10T09:30:00Z"` is true, yet it is 30 minutes earlier; `"…:00.5Z" < "…:00Z"`. Parse, or normalise offset and precision first.
   - Seconds vs milliseconds: `new Date(unixSeconds)` lands in 1970; JWT `exp` and `iat` are seconds; `Instant.ofEpochMilli` vs `ofEpochSecond`.
10. **Locale-dependent output and parsing on servers.**
    - `toLocaleString()`, `toLocaleDateString()`, `new Intl.NumberFormat()` or `Intl.DateTimeFormat()` with no locale or `timeZone` in emails, PDFs, CSV, cache keys or stored values: the output follows the host. Pass the user's locale and zone, or a fixed one.
    - Java `String.format("%.2f", x)` gives `1,50` in `de-DE` and `%d` can print Arabic-Indic digits: use `Locale.ROOT` for machine output. C# `double.Parse("1.5")` and `ToString()` follow the current culture (`de-DE` parses it as 15): `CultureInfo.InvariantCulture`.
    - User-entered numbers: `parseFloat("1.234,56")` returns `1.234`. Parse with the user's locale.
11. **Case mapping and sorting.**
    - Java `toUpperCase()`/`toLowerCase()` and C# `ToUpper()`/`ToLower()` use the default culture: in Turkish `"title".toUpperCase()` is `"TİTLE"`, breaking keys, enum lookups and header matching. Use `Locale.ROOT`, `ToUpperInvariant()` or `StringComparison.OrdinalIgnoreCase`.
    - Default `sort()` on user-visible names orders by UTF-16 code unit (`"Zoë"` before `"apple"`): `Intl.Collator(locale).compare`. The reverse bug: `localeCompare` on ids or keys that must match the database's or a binary search's byte order.
12. **UI copy that can't be translated.** Only where the codebase already has an i18n layer (`t()`, `useTranslation`, `FormattedMessage`, `gettext`, `I18n.t`, `NSLocalizedString`, `getString(R.string…)`):
    - Hard-coded user-visible strings in a translated component; new keys missing from the source locale file.
    - Sentences built by concatenation (`t("delete") + " " + n + " " + t("files")`): word order is fixed to English. Use one message with placeholders.
    - Plurals by ternary (`n === 1 ? … : …`): Polish, Russian and Arabic need more forms. Use ICU `{count, plural, one {# file} other {# files}}`, i18next `count`, `ngettext`, `Intl.PluralRules`.
    - Numbers, dates and prices formatted by hand (`toFixed(2) + " €"`, `` `${m}/${d}/${y}` ``) instead of `Intl` or the framework's formatter.
    - Where RTL locales ship: `margin-left`, `left`, `text-align: left` instead of logical properties (`margin-inline-start`); fixed widths that clip longer translations.
13. **Units.**
    - Time: `requests.get(url, timeout=5000)` waits 83 minutes (seconds); Redis `EXPIRE` and `SET … EX` take seconds, `PEXPIRE` and `PX` milliseconds; Express `res.cookie` `maxAge` is milliseconds but the `Max-Age` attribute and `Cache-Control: max-age` are seconds. A config value with no unit in its name read in different units by two consumers.
    - Size: a "10 MB" limit enforced as `10 * 1024 * 1024` on one side and `10_000_000` on the other; JS `str.length` (UTF-16 units) used as a byte count (`Buffer.byteLength`).
    - Geo: Earth radius `6371` (km) mixed with miles; GeoJSON and PostGIS `ST_MakePoint` take longitude first, Google Maps `LatLng` latitude first. Percent vs fraction (`20` vs `0.2`).

## How to report

Name the input and the wrong output: the zone, date, locale or currency, and what the user sees.

- **critical**: wrong money or corrupted records at scale: minor units multiplied for a zero-decimal currency on a payment path, float amounts in a ledger or balance column, a stored instant shifted by the server's offset, a timeout off by 1000× on a hot path.
- **major**: wrong for a whole class of users or on predictable days: date-only values a day off west of UTC, DST arithmetic in schedules, `YYYY` in stored or printed dates, default-locale case mapping on keys, cents lost in splits, plurals or concatenated sentences in a translated UI.
- **minor**: rare or cosmetic: `toLocaleString()` without a locale in an internal report, sort order of a short admin list, a wall-clock duration in a metric.
- **nit**: preferring one date or money library over another. Skip.

Good finding:

> **critical** · `src/payments/intent.ts:13`: `order.total.mul(100)` assumes two minor digits for every currency. For a JPY order of ¥1,500 Stripe receives `amount: 150000` and charges ¥150,000; KWD amounts get the wrong scale too (three digits). Scale by the currency's exponent from Stripe's currency table, or store `totalMinor` and pass it through.

Good suggestion (shares that always sum to the total):

```python
def split_evenly(total_minor: int, people: int) -> list[int]:
    base, rest = divmod(total_minor, people)
    # The first `rest` people pay one minor unit more.
    return [base + 1 if i < rest else base for i in range(people)]
```

## Not a finding

- `Date.now()`, `time.time()` or `Instant.now()` used as a timestamp, not to measure a duration. Go `time.Since(start)`: `time.Now()` carries a monotonic reading.
- 24 hours added for elapsed-time deadlines (token expiry, cache TTL, rate-limit windows): that is the right arithmetic.
- JS `toUpperCase()`/`toLowerCase()`, Python `str.upper()`/`lower()`, Go `strings.ToUpper` and Rust `to_uppercase` are locale-independent. Only Java and C# default-culture calls and `toLocale*Case` are exposed to Turkish i.
- `new Date("…T00:00:00Z")` or any ISO string with an explicit offset; instants formatted with an explicit `timeZone`.
- `toLocaleString()` without a locale in browser code: it uses the user's locale, which is usually the point.
- A fixed locale on purpose (`"en-US"`, `Locale.ROOT`, `InvariantCulture`) for CSV, logs, ids and machine-readable output.
- Floats for non-money values: measurements, scores, display-only percentages. Integer minor units divided into a float only to pass to `Intl.NumberFormat` for display.
- Naive datetimes in a codebase that is consistently naive UTC (Django `USE_TZ = False`, a legacy schema), unless the change mixes them with aware values or calls `.timestamp()` on them.
- `timestamp` without time zone for wall-clock local times stored with a zone column (`starts_at_local` plus `tz`).
- Hard-coded strings in a codebase with no i18n layer, in logs, developer-facing errors, CLIs, admin tools and tests.
- Half-even rounding where the code or a comment says it is the intended rule.

## References

- [references/format-tokens.md](references/format-tokens.md): date format tokens across Java, date-fns, moment, Luxon, Python, Go and .NET, and the common slips.
- [references/money.md](references/money.md): currency minor units, rounding defaults by language, rounding place and allocation code.
