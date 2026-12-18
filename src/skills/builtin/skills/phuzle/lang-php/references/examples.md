# PHP and Laravel edge cases: before and after

## `strpos` at position 0

```php
// Before: "Bearer abc" has its match at 0, and 0 == false, so every valid header is rejected.
if (strpos($header, 'Bearer ') == false) {
    return null;
}

// After (PHP 8.0+)
if (!str_starts_with($header, 'Bearer ')) {
    return null;
}
```

## Loose `in_array`

```php
// Before: a JSON body {"role": true} passes, because true == "viewer" (any non-empty string is truthy).
if (!in_array($payload['role'], ['viewer', 'editor'])) {
    throw new InvalidArgumentException('unknown role');
}

// After
if (!in_array($payload['role'], ['viewer', 'editor'], true)) {
    throw new InvalidArgumentException('unknown role');
}
```

## Reference left behind by `foreach`

```php
// Before: the second loop writes each element into $row, which still points at the last element,
// so the last row ends up as a copy of the second to last.
foreach ($rows as &$row) {
    $row['total'] = $row['qty'] * $row['price'];
}
foreach ($rows as $row) {
    $export[] = $row;
}

// After
foreach ($rows as &$row) {
    $row['total'] = $row['qty'] * $row['price'];
}
unset($row);
```

## JSON errors

```php
// Before: a truncated body and the literal "null" both give null; invalid UTF-8 gives false.
$payload = json_decode($body, true);
$out = json_encode($data);

// After (PHP 7.3+)
$payload = json_decode($body, true, 512, JSON_THROW_ON_ERROR);
$out = json_encode($data, JSON_THROW_ON_ERROR | JSON_INVALID_UTF8_SUBSTITUTE);
```

## Shared mutable `DateTime`

```php
// Before: modify() changes $this->periodStart, so every later call starts a month further on.
public function periodEnd(): DateTime
{
    return $this->periodStart->modify('+1 month');
}

// After
public function periodEnd(): DateTimeImmutable
{
    return $this->periodStart->modify('+1 month'); // $periodStart is a DateTimeImmutable
}
```

## Dispatch after commit (Laravel)

```php
// Before: a fast worker can run SendInvoice before COMMIT and find no invoice,
// or send it for a transaction that later rolls back.
DB::transaction(function () use ($order) {
    $invoice = Invoice::create([...]);
    SendInvoice::dispatch($invoice);
});

// After
DB::transaction(function () use ($order) {
    $invoice = Invoice::create([...]);
    SendInvoice::dispatch($invoice)->afterCommit();
});
```

## `env()` outside config (Laravel)

```php
// Before: null in production once `php artisan config:cache` has run.
$client = new StripeClient(env('STRIPE_SECRET'));

// After: config/services.php has 'stripe' => ['secret' => env('STRIPE_SECRET')]
$client = new StripeClient(config('services.stripe.secret'));
```
