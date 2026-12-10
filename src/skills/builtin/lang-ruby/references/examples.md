# Ruby and Rails edge cases: before and after

## Side effects in `after_save`

```ruby
# Before: runs inside the transaction. If a later callback or the caller's transaction
# rolls back, the warehouse still gets the order; the job may also run before the commit.
class Order < ApplicationRecord
  after_save :notify_warehouse

  def notify_warehouse
    WarehouseClient.new.push(self) if saved_change_to_status?(to: "paid")
  end
end

# After: only after the row is committed. Inside after_commit, use
# saved_change_to_attribute? (the changes are still visible there).
class Order < ApplicationRecord
  after_save_commit :notify_warehouse
end
```

## Enqueueing inside a transaction

```ruby
# Before: a fast worker runs ChargeJob before COMMIT, Order.find raises RecordNotFound,
# and the retry may charge after the transaction rolled back.
Order.transaction do
  order.update!(status: "confirmed")
  order.line_items.each(&:reserve_stock!)
  ChargeJob.perform_later(order.id)
end

# After
Order.transaction do
  order.update!(status: "confirmed")
  order.line_items.each(&:reserve_stock!)
end
ChargeJob.perform_later(order.id)
```

## Double render

```ruby
# Before: redirect_to doesn't return, so the render below raises AbstractController::DoubleRenderError.
def update
  redirect_to(login_path) unless current_user
  @post.update!(post_params)
  render :show
end

# After
def update
  return redirect_to(login_path) unless current_user

  @post.update!(post_params)
  render :show
end
```

## Bounded `retry`

```ruby
# Before: a permanent 4xx or DNS failure retries forever and pins the worker.
begin
  client.post(payload)
rescue Faraday::Error
  sleep 1
  retry
end

# After
attempts = 0
begin
  client.post(payload)
rescue Faraday::ServerError, Faraday::ConnectionFailed
  attempts += 1
  raise if attempts >= 3

  sleep(2**attempts)
  retry
end
```

## Shared hash default

```ruby
# Before: every key shares one array, and `groups` itself stays empty.
groups = Hash.new([])
rows.each { |r| groups[r.team] << r }

# After
groups = Hash.new { |hash, key| hash[key] = [] }
rows.each { |r| groups[r.team] << r }
# or: rows.group_by(&:team)
```

## Strings to integers

```ruby
"25".to_i      # => 25
"25 items".to_i # => 25
"abc".to_i     # => 0, looks like a valid page number
Integer("abc") # ArgumentError
Integer(params[:page], 10, exception: false) || 1
```
