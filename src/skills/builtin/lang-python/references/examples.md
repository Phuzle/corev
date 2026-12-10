# Python traps: before and after

## Mutable default argument

```python
# Before: every call without `tags` appends to the same list, across requests.
def build_contact(email, tags=[]):
    tags.append("newsletter")
    return {"email": email, "tags": tags}

# After
def build_contact(email, tags=None):
    tags = [*(tags or []), "newsletter"]
    return {"email": email, "tags": tags}
```

Dataclasses and attrs:

```python
@dataclass
class Batch:
    items: list[str] = field(default_factory=list)
    retry: RetryPolicy = field(default_factory=RetryPolicy)  # not `= RetryPolicy()` on Python < 3.11
```

## Late-binding closures

```python
# Before: every handler opens the last item.
for item in items:
    menu.add_command(label=item.name, command=lambda: open_item(item))

# After
for item in items:
    menu.add_command(label=item.name, command=lambda item=item: open_item(item))
# or: command=functools.partial(open_item, item)
```

## Fire-and-forget tasks

```python
# Before: the task can be garbage-collected before it finishes, and its exception is lost.
async def checkout(order):
    await save(order)
    asyncio.create_task(send_receipt(order.id))

# After (3.11+): structured, errors propagate, siblings are cancelled on failure.
async def checkout(order):
    await save(order)
    async with asyncio.TaskGroup() as tg:
        tg.create_task(send_receipt(order.id))

# After, when the work must outlive the request: keep a strong reference.
_background: set[asyncio.Task[None]] = set()

def spawn(coro):
    task = asyncio.create_task(coro)
    _background.add(task)
    task.add_done_callback(_background.discard)
```

## Blocking inside `async def`

```python
# Before: every other request on this event loop waits for the HTTP call and the sleep.
async def fetch_rates():
    resp = requests.get(RATES_URL, timeout=5)
    time.sleep(1)
    return resp.json()

# After
async def fetch_rates(client: httpx.AsyncClient):
    resp = await client.get(RATES_URL, timeout=5)
    await asyncio.sleep(1)
    return resp.json()
# or keep the sync client: resp = await asyncio.to_thread(requests.get, RATES_URL, timeout=5)
```

## Outbound HTTP without a timeout

```python
# Before: a stalled server holds this worker forever.
resp = requests.post(CRM_URL, json=payload)

# After: (connect, read) seconds.
resp = requests.post(CRM_URL, json=payload, timeout=(3.05, 10))
resp.raise_for_status()
```

## pandas chained assignment

```python
# Before: assigns into a temporary copy; df is unchanged (always, under Copy-on-Write).
df[df["age"] > 30]["segment"] = "senior"

# After
df.loc[df["age"] > 30, "segment"] = "senior"

# Before: inplace returns None.
df = df.dropna(subset=["email"], inplace=True)

# After
df = df.dropna(subset=["email"])
```

## Django row locks

```python
# Before: TransactionManagementError in production; passes under TestCase.
def pay_invoice(invoice_id, amount):
    invoice = Invoice.objects.select_for_update().get(pk=invoice_id)
    invoice.paid += amount
    invoice.save(update_fields=["paid"])

# After: the lock lives as long as the transaction.
def pay_invoice(invoice_id, amount):
    with transaction.atomic():
        invoice = Invoice.objects.select_for_update().get(pk=invoice_id)
        invoice.paid += amount
        invoice.save(update_fields=["paid"])
```

## `QuerySet.update()` and signals

```python
# Before: the post_save receiver that emails the customer never runs, and `updated_at` (auto_now) stays stale.
Order.objects.filter(pk__in=ids).update(status="shipped")

# After, when the side effects matter (and the set is small):
for order in Order.objects.filter(pk__in=ids):
    order.status = "shipped"
    order.save(update_fields=["status", "updated_at"])
```

## Stripping a suffix

```python
"logs.csv".rstrip(".csv")        # "log": strips any of . c s v
"logs.csv".removesuffix(".csv")  # "logs" (3.9+)
```
