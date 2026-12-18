# Date format tokens across libraries

Most format bugs are a token that means something else in another library, or a pattern copied from one library into another. Identify the library first, then read the token.

| Meaning | Java `DateTimeFormatter` | date-fns `format` | moment | Luxon `toFormat` | Python `strftime` | Go layout | .NET custom |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Calendar year | `yyyy`, `uuuu` | `yyyy` | `YYYY` | `yyyy` | `%Y` | `2006` | `yyyy` |
| Week-based year | `YYYY` (locale weeks) | `RRRR` (ISO), `YYYY` (locale, opt-in) | `GGGG` (ISO), `gggg` (locale) | `kkkk` (ISO) | `%G` (ISO) | `ISOWeek()` method | `ISOWeek.GetYear` |
| Month, 2 digits | `MM` | `MM` | `MM` | `MM`, `LL` | `%m` | `01` | `MM` |
| Minute | `mm` | `mm` | `mm` | `mm` | `%M` | `04` | `mm` |
| Day of month, 2 digits | `dd` | `dd` | `DD` | `dd` | `%d` | `02` | `dd` |
| Day of year | `D`, `DDD` | `DDD` (`D`, `DD` opt-in) | `DDD`, `DDDD` | `o`, `ooo` | `%j` | `002` | none |
| Weekday name | `EEEE` | `EEEE` | `dddd` (`dd` is "Su") | `EEEE`, `cccc` | `%A` | `Monday` | `dddd` |
| Hour 00-23 | `HH` | `HH` | `HH` | `HH` | `%H` | `15` | `HH` |
| Hour 01-12 | `hh` + `a` | `hh` + `a` | `hh` + `A` | `hh` + `a` | `%I` + `%p` | `03` + `PM` | `hh` + `tt` |
| Offset `+05:30` | `xxx` (`XXX` prints `Z` for UTC) | `xxx` (`XXX` prints `Z`) | `Z` | `ZZ` | `%z` (`+0530`) | `-07:00` (`Z07:00` prints `Z`) | `zzz` |

dayjs shares moment's core tokens (`YYYY MM DD d dd ddd dddd HH hh mm ss A Z`); week-year and day-of-year tokens need plugins. JS `Intl.DateTimeFormat` takes options (`{ year: "numeric", month: "2-digit" }`), not tokens.

## Common slips

- `YYYY-MM-dd` in Java (`DateTimeFormatter` or `SimpleDateFormat`): right for most of the year, then the last days of December print next year (2024-12-30 prints `2025-12-30`). The bug shows up in invoice numbers, file names and report headers around New Year.
- `yyyy-MM-DD` in Java: `DD` is day of year, so Feb 5 prints `2024-02-36`.
- `yyyy-mm-dd`: minutes in the month slot. Python `"%Y-%M-%d"` is the same mistake.
- `hh:mm` with no AM/PM marker: 13:05 prints `01:05`.
- Java `yyyy` with `ResolverStyle.STRICT` fails to parse: `y` is year-of-era and needs an era field. Use `uuuu`.
- date-fns `format(d, "YYYY-MM-DD")` throws `RangeError` unless `useAdditionalWeekYearTokens` and `useAdditionalDayOfYearTokens` are set. Setting those flags to silence the error is a bug: use `yyyy-MM-dd`.
- A moment pattern (`YYYY-MM-DD`) pasted into date-fns or Java, or the reverse. `D` is day of month in moment but day of year in date-fns and Java.
- moment or dayjs `YYYY-MM-dd`: `dd` prints a weekday name (`2024-03-Su`).
- Go `"2006-02-01"` swaps month and day; `"YYYY-MM-DD"` has no layout tokens, so it prints those letters literally and every parse fails.
- .NET `"yyyy-MM-dd hh:mm"` without `tt` (12-hour clock); `"MM"` vs `"mm"` as in Java.
- Parsing with a pattern that has no offset (`"yyyy-MM-dd HH:mm"`) and then treating the result as UTC or as local without saying which.

## Parsing defaults worth checking

| API | Input without offset becomes |
| --- | --- |
| JS `new Date("2024-03-10")` (date only) | UTC midnight |
| JS `new Date("2024-03-10T09:00")` (date and time) | local time of the runtime |
| Python `datetime.fromisoformat`, `strptime` without `%z` | naive (no zone) |
| Java `LocalDateTime.parse` | no zone; `atZone(...)` decides |
| Go `time.Parse` | UTC (`time.ParseInLocation` for a zone) |
| C# `DateTime.Parse` | `DateTimeKind.Unspecified` (or `Local` if the string has an offset) |
| Postgres `'2024-03-10 09:00'::timestamptz` | the session `TimeZone` |
