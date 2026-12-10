---
name: observability
description: Checks that changed code can be debugged and operated in production, such as log context, levels and structure, double logging, missing metrics and spans on new paths, lost trace context, metric cardinality and units, and health checks that lie.
kind: review
languages: [typescript, javascript, python, go, rust, java, kotlin, csharp, c, cpp, ruby, php, swift]
agents: [correctness, infra]
default: auto
version: 1
---
Picture the on-call engineer with only the logs, metrics and traces this change emits: can they tell that the new path failed, for whom, and why? Match what the codebase already does. If sibling code uses structured logs, a metrics registry or OpenTelemetry, the new code should too; don't ask a codebase with no metrics to adopt Prometheus.

## What to look for

1. **Failures nobody will see.**
   - Errors caught and logged at `debug` or `info` when production runs at `info` or `warn`. A retry loop that gives up, a fallback that serves stale data, a message sent to a dead-letter queue: each needs a `warn`/`error` log or a counter someone can alert on.
   - Errors reduced to their message: `logger.error(err.message)` drops the stack and cause. Pass the error: pino `logger.error({ err }, "charge failed")`, Python `logger.exception(...)` or `exc_info=True`, SLF4J `log.error("charge failed for {}", orderId, e)` (a trailing exception is logged with its stack), zap `zap.Error(err)`, slog `slog.Any("err", err)`, Serilog `Log.Error(ex, "...")`.
2. **Logs without context.** `log.error("failed")`, `logger.info("done")`: which operation, which entity, what outcome? A log line on a request or job path needs the ids to find it again (request or trace id, tenant, user or account id, order or job id), the operation, and the outcome (status, duration, count, error class).
   - Use the request-scoped logger the codebase provides, not the global one: `req.log` (Fastify, pino-http), `logger.child({ requestId })`, `structlog.contextvars.bind_contextvars(...)`, `logger.With(...)` in slog or zap, SLF4J `MDC.put(...)`, Serilog `LogContext.PushProperty`.
   - MDC is thread-local: it doesn't follow work handed to an executor, `CompletableFuture.supplyAsync` or a reactive chain. Copy it (`MDC.getCopyOfContextMap()` then `MDC.setContextMap(...)` in the task) or use a context-propagating executor.
3. **Unstructured logs in a structured codebase.** Interpolated strings throw away the fields the log pipeline indexes.
   - pino: `` logger.info(`order ${id} paid`) `` becomes `logger.info({ orderId: id }, "order paid")` (object first).
   - structlog: `log.info(f"order {order_id} paid")` becomes `log.info("order_paid", order_id=order_id)`.
   - zap and slog: `logger.Info(fmt.Sprintf(...))` becomes `logger.Info("order paid", zap.String("order_id", id))` or `slog.Info("order paid", "order_id", id)`. An unpaired slog argument logs as `!BADKEY` (`go vet` checks this since Go 1.21).
   - Serilog and `Microsoft.Extensions.Logging`: `$"Order {id} paid"` defeats message templates; write `"Order {OrderId} paid", id`.
4. **Wrong levels.**
   - Expected outcomes at `error`: 404s, validation failures, wrong passwords, declined cards, cache misses, client disconnects. They fire alerts and bury real errors. Use `info` or `warn`.
   - Real failures at `info` or `debug` (item 1).
   - Per-item logs in hot loops or high-QPS handlers: cost and noise. Log one summary (count, duration) after the loop.
   - `console.log`, `print()`, `fmt.Println`, `System.out.println` in service code that has a logger.
5. **Double logging.** Log-and-rethrow at each layer (`catch (e) { logger.error(e); throw e; }`, `except Exception: log.exception(...); raise`) records one failure several times, each with partial context, and inflates error counts. Log once where the error is handled; on the way up, add context instead: `fmt.Errorf("charge %s: %w", id, err)`, `raise ChargeError(order_id) from exc`, `throw new ChargeException(orderId, e)`.
6. **Personal data and secrets in logs.** Whole request bodies, `Authorization` or `Cookie` headers, tokens, or full user objects in log fields or span attributes. The privacy skill covers this; redact at the logger (pino `redact`, a structlog processor).
7. **New paths with no telemetry.** A new HTTP or gRPC endpoint, background job, cron task, queue consumer or external call should get what its siblings get: a count by outcome, a latency histogram, a span.
   - First check what middleware and auto-instrumentation already cover: OpenTelemetry auto-instrumentation for `http`, Express or `pg`, `otelhttp.NewHandler`, Spring Boot Actuator's `http.server.requests`, ASP.NET Core instrumentation, the Django, Flask and FastAPI instrumentors.
   - Jobs and consumers rarely get anything for free: processed, failed and retried counts, duration, and queue lag or message age.
8. **Spans that break traces.**
   - Started but not ended on every path: `tracer.startSpan()` with `span.end()` only on success, so error paths leak the span and the trace is incomplete. Use `tracer.startActiveSpan(name, (span) => { try { ... } finally { span.end(); } })` in JS, `with tracer.start_as_current_span(...)` in Python, `ctx, span := tracer.Start(ctx, "x"); defer span.End()` in Go, `try (Scope s = span.makeCurrent()) { ... } finally { span.end(); }` in Java.
   - Errors not recorded: JS `span.recordException(err)` plus `span.setStatus({ code: SpanStatusCode.ERROR })`; Go `span.RecordError(err)` plus `span.SetStatus(codes.Error, err.Error())`.
   - Go: passing the old `ctx` onward instead of the one `tracer.Start` returned, so child spans attach to the wrong parent.
   - Span names with ids (`GET /users/8812`): name it by route template and put the id in an attribute.
9. **Trace and correlation context lost at boundaries.**
   - Queues: the producer must inject the context into message headers or attributes and the consumer extract it (`propagation.inject(context.active(), headers)`, Go `otel.GetTextMapPropagator().Inject(ctx, carrier)`), or each message starts a new trace. Kafka headers, SQS message attributes, RabbitMQ headers, job payloads (Sidekiq, Celery, BullMQ).
   - Outgoing HTTP through a client the instrumentation doesn't wrap (a bare `http.Client` instead of one with `otelhttp.NewTransport`) drops `traceparent`; an `X-Request-ID` correlation header not forwarded.
   - Async hand-offs: goroutines started with `context.Background()` instead of the request `ctx`, Java executors not wrapped with `Context.taskWrapping(...)`.
10. **Metric cardinality.** Every distinct label set is a separate time series. Labels from unbounded values (user id, email, order id, request id, a raw URL path with ids, a raw error message, SQL text, user agent, any client-supplied header) grow without limit and can take down Prometheus or blow up the metrics bill. Use the route template (`/users/:id`), an error class or code, a status class, a small enum. Per-entity detail belongs in logs and span attributes.
11. **Metric types, names and units.**
    - Base units in name and value: `_seconds`, `_bytes`. Milliseconds observed into a `_seconds` histogram, or into default buckets (Go `prometheus.DefBuckets`, prom-client and Python defaults span 5 ms to 10 s, in seconds), land in the top buckets and make percentiles useless.
    - Counters end in `_total` and only go up (Go `Add` with a negative value panics, prom-client throws). A value that goes up and down is a gauge.
    - Latency as a histogram, not a gauge of the last value or an average. Prometheus summaries can't be aggregated across instances.
    - Metrics created inside a handler: registering a name twice fails (Go `MustRegister` panics with "duplicate metrics collector registration attempted", Python raises `ValueError: Duplicated timeseries in CollectorRegistry`). Create them once at package or module level.
    - OpenTelemetry names follow the semantic conventions the codebase already uses (`http.server.request.duration`, unit `s`).
12. **Health and readiness endpoints that lie.**
    - A liveness probe that calls the database or another service: one dependency blip and the orchestrator restarts every pod. Liveness checks the process; readiness may check dependencies, with a short timeout.
    - A health endpoint that returns 200 unconditionally while the app can't serve (pool exhausted, consumer stopped, migrations running), or one that does heavy work, has no timeout, or logs at `info` on every probe.
13. **No signal for a new failure mode.** New retries, fallbacks, circuit breakers, rate limits, dead-letter queues and partial-failure paths need a counter by outcome (`fallback_total{reason}`, `dlq_messages_total`) so an alert can fire. A fallback with no signal hides an outage behind degraded results.

## How to report

Name the signal that is missing or wrong, and the incident where it would hurt: "a failed refund sync leaves no trace at `info`", not "add logging".

- **critical**: the telemetry itself causes an outage or a leak. An unbounded-cardinality label on a hot path; a liveness probe that depends on the database; a metric registered per request (panic or exception on the second call); a decremented counter in Go; tokens or secrets in logs; per-item logging that floods disk or the log bill.
- **major**: a new endpoint, job or consumer whose failures are invisible (swallowed, logged at `debug`); spans not ended on error paths; trace context dropped at a queue or HTTP boundary; expected 4xx logged at `error` on a busy path; milliseconds in a `_seconds` metric; log-and-rethrow across layers; a new fallback or DLQ with no metric.
- **minor**: a log line missing an id or outcome; an interpolated message in a structured codebase; the wrong level on a rare path; an error status not set on a span; a metric name without a unit.
- **nit**: message wording, field-name casing. Usually skip.

Good finding:

> **critical** · `internal/httpapi/metrics.go:27`: the `path` label is `r.URL.Path`, so every order id (`/orders/8812`, `/orders/8813`, ...) creates a new series for this histogram and each of its buckets. Prometheus memory grows with the order count until it falls over. Label with the route template instead: `chi.RouteContext(r.Context()).RoutePattern()`, read after `next.ServeHTTP` returns.

Good suggestion (span ended and failure recorded on every path):

```ts
return tracer.startActiveSpan("payments.charge", async (span) => {
  try {
    span.setAttribute("payment.provider", provider);
    return await gateway.charge(request);
  } catch (err) {
    span.recordException(err as Error);
    span.setStatus({ code: SpanStatusCode.ERROR });
    throw err;
  } finally {
    span.end();
  }
});
```

## Not a finding

- Endpoints, clients and database calls that middleware or auto-instrumentation already covers. Don't ask for manual spans or timers on top.
- `with tracer.start_as_current_span(...)` in Python (which also records the exception and sets the error status by default) and `defer span.End()` in Go: the span ends on every path.
- Bounded labels: HTTP method, status code or class, route template, region, a fixed set of error codes or job types.
- Micrometer `Timer.builder(...).register(registry)` or `registry.counter(name, tags)` called per request: Micrometer returns the existing meter. OpenTelemetry instruments with the same name are also reused.
- 4xx logged at `info` or `warn`; one `error` log at the top-level handler for a 500.
- Logging at a layer that converts an internal error into a different, sanitised one that is not logged again.
- Interpolated messages in a codebase without structured logging (stdlib `logging` with a text formatter, `log.Printf`); `%s` vs f-string preferences.
- `print` and `console.log` in CLIs, scripts, build tools, tests and migrations.
- Readiness checks that ping the database with a short timeout: that is their job.
- Missing telemetry in tests, local tooling, or code paths the codebase never instruments.
