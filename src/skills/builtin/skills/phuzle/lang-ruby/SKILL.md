---
name: lang-ruby
description: Ruby and Rails bugs that pass tests, such as nils hidden by safe navigation, memoisation that never sticks, string vs symbol keys, broad rescues, Active Record calls that skip validations or callbacks, and side effects or jobs that run before commit.
kind: language
languages: [ruby]
default: auto
version: 1
---
Assume RuboCop already ran: look for what it misses. Check `.ruby-version` and the `rails` line in `Gemfile.lock` before reporting version-dependent behaviour, and apply the Rails items only to Rails code (`app/`, `ActiveRecord::Base`, `ApplicationJob`).

## What to look for

1. **Nil.**
   - `NoMethodError` on nil: chaining on `find_by`, `Hash#[]`, `ENV["X"]`, `params[:x]`, `first`, `detect`, or a `belongs_to ..., optional: true` association.
   - `&.` chains (`order&.customer&.email`) that turn a broken invariant into a silent nil, which then becomes a blank email, a `0` total or a skipped branch. Use `&.` only where nil is a valid state, and raise where it is not.
   - `Hash#[]` where a missing key is an error: `ENV["API_KEY"]` returns nil and fails far away; `ENV.fetch("API_KEY")` raises `KeyError` at boot. `fetch(:k, default)` evaluates the default eagerly; use the block form for expensive defaults.
   - `Hash.new([])` or `Hash.new({})` shares one default object: `h[k] << x` mutates it and leaves `h` empty. Use `Hash.new { |hash, key| hash[key] = [] }`.
2. **Memoisation and constants.**
   - `@admin ||= expensive_check` recomputes every call when the result is `false` or `nil`. Use `return @admin if defined?(@admin)`.
   - Mutable constants: `DEFAULTS = { retries: 3 }` then `opts = DEFAULTS; opts[:retries] = 5` changes it for every caller. `.freeze` the constant and `merge` (not `merge!`) into a copy; `.freeze` is shallow.
   - `# frozen_string_literal: true` makes `str << "x"`, `gsub!` and `force_encoding` on literals raise `FrozenError`. Build with `+""` or `String.new`. On Ruby 3.4, mutating a literal in a file without the comment emits a deprecation warning when `-W:deprecated` is on (chilled strings).
   - Values computed in the class body run once at boot: `CUTOFF = 30.days.ago`, `validates :starts_on, inclusion: { in: Date.today.. }`. Use a lambda or compute in a method. Rails rejects a non-callable `scope` body, so the trap now lives in constants and option hashes.
3. **Keys and conversions.**
   - `JSON.parse(body)` returns string keys, so `data[:user]` is always nil. Use `data["user"]` or `JSON.parse(body, symbolize_names: true)`. Plain Sidekiq job arguments round-trip through JSON the same way (symbols become strings).
   - `params[:id].to_i`, `"abc".to_i` and `nil.to_i` return 0, and `"12abc".to_i` is 12: garbage becomes a valid-looking number. Use `Integer(str)` (raises `ArgumentError`) or `Integer(str, exception: false)`. `Integer("08")` raises because a leading zero means octal: pass base 10.
   - Ruby 3.0 separated keyword arguments: passing a hash where `**opts` or keywords are expected raises `ArgumentError`. Use `call(**opts)`.
4. **Exceptions and control flow.**
   - `rescue Exception` also catches `Interrupt`, `SignalException`, `SystemExit` and `NoMemoryError`: the process can't be stopped cleanly. Use `rescue => e` (`StandardError`) or a specific class.
   - An explicit `return` inside `ensure` discards the exception being raised.
   - `retry` with no attempt counter loops forever on a permanent failure. Count attempts and re-raise.
   - `method_missing` without `respond_to_missing?` (breaks `respond_to?` and `method`), or without `super` for unknown names (typos return nil instead of raising).
   - `public_send`/`send` with a name taken from params: `send` also reaches private methods. Map input through an allowlist (the `security` skill covers the rest).
5. **Time.** `Time.now`, `Date.today` and `Time.parse` use the server's zone, not `config.time_zone`: in Rails use `Time.current`, `Date.current`, `Time.zone.parse`. Comparing `Date.today` with `Date.current` near midnight gives off-by-one-day bugs.
6. **Active Record writes.**
   - `update_all`, `delete_all`, `update_column(s)`, `insert_all`, `upsert_all` skip validations and callbacks (`update_all` and `update_column` also skip `updated_at`; `delete_all` does not run `dependent:` for the deleted rows' children). Flag them when the model relies on callbacks for counters, search indexing, auditing or cleanup.
   - `save`, `update` and `create` return `false` (or an unsaved record) on validation failure. Ignoring the result loses the write silently: check it or use `save!`, `update!`, `create!`.
   - `find` raises `ActiveRecord::RecordNotFound` (a 404 in controllers); `find_by` and `where(...).first` return nil. Code after `find_by` must handle nil, or use `find_by!`.
   - `validates :email, uniqueness: true` is a `SELECT` before the `INSERT`: concurrent requests both pass. It needs a unique index (with a matching `lower()` index for `case_sensitive: false`) and a rescue of `ActiveRecord::RecordNotUnique`.
   - `has_many` without `dependent:` leaves orphans, or raises `ActiveRecord::InvalidForeignKey` on destroy when a foreign key exists. Pick `:destroy`, `:delete_all`, `:nullify` or `:restrict_with_error`.
   - `default_scope { where(...) }` also sets attributes on `new`/`create`, leaks into every association and join, and `unscoped` removes every condition, not only the default one. Prefer named scopes; remove one condition with `unscope(where: :column)`.
7. **Transactions, callbacks and jobs.**
   - Emails, HTTP calls, cache writes and job enqueues in `after_save`, `after_create` or `after_destroy` run inside the transaction: they fire even if it rolls back, and a job can start before the commit and not find the row. Use `after_commit` or `after_create_commit`. Declaring `after_create_commit :sync` and `after_update_commit :sync` registers only the last one; use `after_save_commit :sync`.
   - `perform_later` inside `transaction do ... end`: the job can run before the commit. Enqueue after the block, unless the app defers enqueues to commit (`enqueue_after_transaction_commit`, Rails 7.2+).
   - Jobs taking Active Record objects: the record is serialised as a GlobalID and reloaded, so a row deleted before the job runs raises `ActiveJob::DeserializationError`. Pass ids and handle a missing row, or `discard_on ActiveJob::DeserializationError`.
8. **Controllers and views.**
   - `render` and `redirect_to` in one action: `redirect_to` does not stop execution, so a later `render` raises `AbstractController::DoubleRenderError`. Use `redirect_to ... and return` or `return redirect_to(...)`.
   - `params.permit!` or `params.require(:user).permit!` allows every attribute, including `admin` and `role`. List the attributes.
   - `html_safe`, `raw` and `<%==` on anything containing user input: XSS (the `security` skill owns the details).
9. **Threads.** Class-level state (`@@cache`, `@cache ||= {}` on the class, a constant `Hash` filled at runtime) is shared by every Puma and Sidekiq thread; the `concurrency` skill covers the rest.

## How to report

- **critical**: crash or corruption on a common path: `NoMethodError` on nil for normal input, `delete_all` skipping `dependent:` cleanup of user data, `permit!` on a model with a role column, an unbounded `retry` that hangs a worker.
- **major**: fails under realistic conditions: side effects or jobs before commit, an ignored `save` result, `uniqueness` without an index, `JSON.parse` lookups with symbol keys, `||=` memoising a slow `false`, `Time.now` in zone-sensitive logic, a double render on an error branch.
- **minor**: fragile but correct today: `find_by` where an invariant guarantees the row, `has_many` without `dependent:` on a table that is never deleted from, an unfrozen constant nobody mutates yet.
- **nit**: RuboCop territory (guard clauses, `%w`, `unless`/`else`). Skip.

Good finding:

> **major** · `app/models/user.rb:6`: `validates :email, uniqueness: true` is only a `SELECT` before the `INSERT`. Two concurrent sign-ups with the same address both pass it and both insert, because `db/schema.rb` has no unique index on `users.email`. Add `add_index :users, :email, unique: true` in a migration and rescue `ActiveRecord::RecordNotUnique` where users are created.

Good suggestion (memoising a value that can be `false`):

```ruby
def premium?
  return @premium if defined?(@premium)

  @premium = billing_client.plan_for(account_id) == "premium"
end
```

## Not a finding

- `&.` where nil is a legitimate state and the result is handled (`user&.name || "Guest"`).
- `||=` memoising values that can't be `false` or `nil` (records from `find`, arrays, hashes).
- `update_all`, `delete_all` or `insert_all` in migrations, backfills and maintenance jobs, or on models with no callbacks that matter, when the bulk write is the intent.
- `find_by` followed by a nil check, `|| raise`, or `find_by!`.
- `Time.now` and `Date.today` outside Rails, or with an explicit zone (`Time.now.utc`).
- `rescue => e` (that is `StandardError`, not `Exception`); `rescue Exception` that logs and re-raises at a process boundary.
- Default argument values (`def recent(since: 1.day.ago)`): Ruby evaluates them on every call.
- Mutating interpolated strings under `frozen_string_literal` (not frozen since Ruby 3.0), or strings from `dup`, `+""` or `String.new`.
- Symbol keys on `params`, `HashWithIndifferentAccess`, or `JSON.parse(..., symbolize_names: true)`; Active Job arguments with symbol keys (Active Job preserves them).
- `has_many` without `dependent:` when the schema has `on_delete: :cascade`, or the children are meant to outlive the parent (audit logs).
- `send` with a literal or allowlisted method name.

## References

- [references/examples.md](references/examples.md): before/after code for commit callbacks, enqueue after commit, double render, bounded `retry` and shared hash defaults.
