# Money: minor units, rounding and allocation

## Minor units (ISO 4217)

| Digits | Currencies |
| --- | --- |
| 0 | BIF, CLP, DJF, GNF, ISK, JPY, KMF, KRW, PYG, RWF, UGX, VND, VUV, XAF, XOF, XPF |
| 2 | most others (USD, EUR, GBP, INR, CNY, BRL, …) |
| 3 | BHD, IQD, JOD, KWD, LYD, OMR, TND |
| 4 | CLF, UYW |

- Payment providers keep their own tables, and a few entries differ from ISO 4217. For API amounts use the provider's table (Stripe and Adyen both publish one); for display use ISO or the platform's formatter.
- Look the exponent up instead of hard-coding `100`: Java `Currency.getInstance(code).getDefaultFractionDigits()`, Python `babel.numbers.get_currency_precision(code)`, Ruby money `Money::Currency.new(code).exponent`, or a money type (Dinero.js, Joda-Money, JSR 354 Moneta, `py-moneyed`, `brick/money`) that carries the currency.
- An amount without a currency is half a value. Store and pass `(amount, currency)` together, and refuse to add or compare two amounts whose currencies differ.

## Rounding defaults

| API | Halves go | Note |
| --- | --- | --- |
| JS `Math.round` | toward +∞ (`Math.round(-2.5) === -2`) | `toFixed` rounds the binary value: `(1.005).toFixed(2) === "1.00"` |
| JS `Intl.NumberFormat` | away from zero (`halfExpand`) | `roundingMode` option changes it |
| Python `round()` | to even (`round(2.5) == 2`) | on floats, `round(2.675, 2) == 2.67` |
| Python `Decimal.quantize` | the context's rounding, default `ROUND_HALF_EVEN` | pass `rounding=ROUND_HALF_UP` when the rule says so |
| Java `Math.round` | toward +∞ (`Math.round(-2.5) == -2`) | |
| Java `BigDecimal.setScale(n)` | throws `ArithmeticException` if rounding is needed | pass a `RoundingMode` |
| Java `DecimalFormat` | `HALF_EVEN` | `setRoundingMode` |
| C# `Math.Round`, `decimal.Round` | to even | `MidpointRounding.AwayFromZero` |
| Go `math.Round` | away from zero | `math.RoundToEven`; no decimal type in the standard library (`int64` minor units or `shopspring/decimal`) |
| Ruby `Float#round` | away from zero | `round(half: :even)`; `BigDecimal` defaults to `ROUND_HALF_UP` |
| PHP `round()` | away from zero | `bcmath` functions truncate to the scale, they don't round |
| Postgres `round(numeric)` | away from zero | `round(double precision)` usually rounds to even |

None of these is wrong on its own. The finding is a mismatch with the rule the business, the tax authority or the other system (payment provider, ledger, ERP) uses, or two code paths that round the same amount differently.

## Where rounding happens

Three lines of 1.05 with 7% tax:

- per line: `round(1.05 × 0.07) = 0.07`, three times, total tax `0.21`
- on the total: `round(3.15 × 0.07) = round(0.2205) = 0.22`

Both are legal somewhere; invoices must match the rule they declare, and the stored total must equal the sum of the stored lines. Watch for changes that round in a new place (per line in the API, on the total in the PDF), and for intermediate rounding inside a calculation (round the result, not each step).

## Splitting and allocation

Dividing and rounding each share independently never guarantees the shares sum to the total. Work in integer minor units and hand out the remainder:

```ts
function splitMinor(totalMinor: number, n: number): number[] {
  const base = Math.floor(totalMinor / n);
  const rest = totalMinor - base * n;
  return Array.from({ length: n }, (_, i) => base + (i < rest ? 1 : 0));
}
// splitMinor(10000, 3) -> [3334, 3333, 3333]
```

```python
def split_minor(total_minor: int, n: int) -> list[int]:
    base, rest = divmod(total_minor, n)
    return [base + 1 if i < rest else base for i in range(n)]
```

For weighted splits (60/40, pro-rata refunds, discount spread over lines) use the largest-remainder method or the money library's `allocate` (Ruby money `Money#allocate`, Dinero.js `allocate`). Check refunds the same way: partial refunds that each round can refund more than was charged.
