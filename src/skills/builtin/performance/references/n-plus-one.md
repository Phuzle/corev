# N+1 patterns by ORM

An N+1 is one query for the list, then one more query per row for a relation or an aggregate. Before reporting one, read the query that builds the collection: the eager load is often a few lines above the loop, or in a scope or manager.

| ORM | Lazy read that triggers it | Eager-load fix | Aggregate fix |
| --- | --- | --- | --- |
| Django | `order.customer`, `order.items.all()` | `select_related("customer")` (FK/one-to-one), `prefetch_related("items")` (reverse FK/M2M) | `annotate(n=Count("items"))` |
| Rails (ActiveRecord) | `post.author`, `post.comments.size` on unloaded | `includes(:author)`, `preload`, `eager_load` | `counter_cache: true`, `left_joins(:comments).group(:id).count` |
| SQLAlchemy | `user.orders` with default `lazy="select"` | `selectinload(User.orders)`, `joinedload(User.profile)` | `func.count` in a subquery, `column_property` |
| Prisma | `await prisma.user.findUnique(...)` per row | `include: { author: true }`, or one `findMany({ where: { id: { in: ids } } })` | `_count: { select: { posts: true } }` |
| TypeORM | `await order.customer` (lazy relation) | `relations: ["customer"]`, `leftJoinAndSelect` | `loadRelationCountAndMap` |
| Sequelize | `await post.getAuthor()` | `include: [Author]` | `attributes: { include: [[fn("COUNT", ...), "n"]] }` with `group` |
| Hibernate / JPA | `order.getCustomer()` on a LAZY `@ManyToOne` in a loop | `JOIN FETCH` in JPQL, `@EntityGraph`, `@BatchSize` | a projection query with `COUNT` |
| EF Core | `order.Customer` with lazy-loading proxies | `.Include(o => o.Customer)`, `.AsSplitQuery()` for wide graphs | `.Select(o => new { o.Id, Count = o.Items.Count() })` |
| GORM (Go) | `db.Model(&o).Association("Items")` per row | `Preload("Items")`, `Joins("Customer")` | `Select("orders.*, count(items.id)")` with `Group` |
| Ecto (Elixir) | `Repo.preload` inside `Enum.map` | `Repo.preload(orders, :customer)` once, or `preload:` in the query | `select` with `count` and `group_by` |
| Laravel (Eloquent) | `$post->author` in `foreach` | `Post::with('author')` | `withCount('comments')` |

## Non-ORM variants

- **GraphQL resolvers**: a `User.posts` resolver that runs a query per user in the parent list. Fix with a per-request DataLoader keyed by parent id.
- **HTTP fan-out**: `for (const id of ids) await api.get(id)` when the API has a batch endpoint (`?ids=1,2,3`), or when calls could at least run concurrently with a cap (`p-limit`, a semaphore, `errgroup.SetLimit`).
- **Cache round trips**: `redis.get` per item instead of `MGET` or a pipeline.
- **Templates**: a template that touches `item.category.name` per row moves the N+1 out of the view and into the render. Check templates changed in the same PR.

## How to size it

State the multiplier: "one query per order; the page shows up to 200 orders, so up to 201 queries". If the list is paginated to a small page, it is usually still **major** on a hot list endpoint (each query costs a network round trip) but **minor** on an internal admin page with a page size of 10.
