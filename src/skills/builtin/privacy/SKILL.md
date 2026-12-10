---
name: privacy
description: Finds personal data handled carelessly, such as PII sent to analytics, error trackers or LLMs, tracking before consent, new personal fields missing from export, deletion and retention, PII in URLs or shared caches, unprotected sensitive data, and reversible pseudonymisation.
kind: review
languages: [typescript, javascript, python, go, rust, java, kotlin, csharp, c, cpp, ruby, php, swift, sql]
paths: ["**/models/**", "**/analytics/**", "**/tracking/**", "**/*.prisma", "**/schema.rb", "**/migrations/**"]
agents: [security, data]
default: auto
version: 1
---
Personal data is anything that identifies a person alone or in combination: name, email, phone, postal address, IP address, device and advertising ids, precise location, photos, and free text people type. For each new field, event, log line or outbound call that carries it, ask: is it needed, where does it go, who can read it, and how is it deleted. Name the concept (data minimisation, purpose limitation, consent, right to erasure, retention) and the practical fix; don't give legal conclusions such as "this violates GDPR".

## What to look for

1. **Personal data sent to third parties.**
   - Analytics events with direct identifiers or free text: `analytics.track("Checkout Started", { email })`, `posthog.capture`, `mixpanel.track`, `amplitude.track`, `gtag("event", ...)` carrying email, name, phone, address, search terms, or URLs with tokens. An opaque user id is enough to join events.
   - Error trackers: `Sentry.setUser({ email })`, Python `sentry_sdk.init(send_default_pii=True)`, `setContext` or `setExtra` with whole user or order objects, breadcrumbs that record URLs with personal query strings. Scrub in `beforeSend` / `before_send`.
   - Exception messages built from personal data (`` throw new Error(`no account for ${email}`) ``) travel to logs, error trackers and API responses.
   - LLM and other AI APIs: whole user records, tickets, emails or documents put in a prompt when the task needs a few fields; prompts and completions logged in full; embeddings of personal content in a vector store the deletion path doesn't know about.
   - Session replay (Sentry Replay, LogRocket, FullStory, PostHog recordings) with masking turned off, such as Sentry Replay's `maskAllText: false`.
   - Ad pixels and conversion APIs: Meta Pixel advanced matching (`fbq("init", id, { em: email })`) and server-side conversions that send hashed emails or phones. Hashing doesn't make them anonymous (item 9).
2. **New personal data that export, deletion and retention don't know about.** A new column, table, event stream, upload bucket, cache, search index (Elasticsearch, Algolia), warehouse table or vector store holding personal data must be reachable from:
   - the erasure path: find the existing job or service (`DeleteUserJob`, `anonymize_user`, `AccountDeletionService`) and check the new store is in it;
   - the export (subject access, portability) path, if the codebase has one;
   - a retention rule: a TTL, lifecycle policy or purge job.
   - Copies that survive deletion: an email denormalised onto `orders.customer_email`, `ON DELETE SET NULL` that keeps message bodies, a per-user cache never invalidated, files in object storage referenced only by the deleted row.
3. **Collecting more than the feature needs** (data minimisation, purpose limitation).
   - A full date of birth for an "over 18" check; a full address for a country-level feature; precise location (`enableHighAccuracy: true`, `ACCESS_FINE_LOCATION`) where city-level would do; raw IP addresses kept indefinitely "for analytics".
   - A whole third-party payload stored (OAuth profile, KYC vendor response, webhook body) when two fields are used.
   - Data collected for one purpose reused for another: support or security data mined for marketing, transactional email addresses added to newsletters.
4. **Tracking before consent.**
   - Analytics, ads and replay SDKs started on app load before the consent decision is known: `posthog.init`, `mixpanel.init`, `gtag("config", ...)`, `fbq("init", ...)`, Segment `analytics.load` in `_app.tsx`, a root layout or `main.ts`. Where the codebase has a consent manager, start them only after opt-in.
   - Google Consent Mode: `gtag("consent", "default", { analytics_storage: "denied", ad_storage: "denied" })` must run before `gtag("config", ...)`.
   - Non-essential cookies or `localStorage` ids set before consent; withdrawal that doesn't stop the SDK (`posthog.opt_out_capturing()`) or clear its cookies.
   - Server-side or mobile tracking that ignores the stored choice; Firebase Analytics collects by default until `setAnalyticsCollectionEnabled(false)`; the Global Privacy Control signal (`Sec-GPC: 1`, `navigator.globalPrivacyControl`) ignored where the codebase handles "do not sell or share".
5. **Personal data in URLs, cache keys and shared caches.**
   - Emails, phone numbers, names or tokens in paths or query strings (`/users/lookup?email=`, `/verify?email=...&code=...`). URLs end up in access, proxy and CDN logs, browser history and analytics page views, and leak through `Referer`. Use a POST body or an opaque id.
   - Per-user responses cached where other users can get them: `Cache-Control: public` or `s-maxage` on `/me`, account or order responses; a CDN or reverse-proxy rule that caches despite `Authorization` or `Cookie`; a shared cache key that omits the user or tenant. Per-user responses need `Cache-Control: private` or `no-store`.
   - Cache keys and metric labels built from emails or phone numbers show up in monitoring tools and key dumps; use the user id.
6. **Sensitive data without extra protection.** Health, biometric, genetic, sexual orientation, religion, political views, racial or ethnic origin (GDPR special categories); government ids (SSN, passport, national id, tax id); precise location history; financial account numbers; children's data (COPPA below 13, GDPR parental consent below 13 to 16 depending on country).
   - Stored in plain columns every service and admin can read: expect field-level encryption (Rails 7 `encrypts :ssn`, a KMS envelope-encryption helper the codebase already uses, `pgcrypto`), a narrower access role, and an audit log of reads.
   - Kept out of analytics, search indexes, logs and non-production copies.
   - Children's accounts: no behavioural ads or third-party trackers.
7. **Retention.** New stores of personal data with no expiry: event and log tables, raw uploads, sessions, verification codes, IP and location logs. Soft delete (`deleted_at`, `acts_as_paranoid`, `discard`, an `is_deleted` flag) with no job that later hard-deletes or anonymises. Buckets without lifecycle rules; Kafka topics with `retention.ms=-1`. Backups are fine when they expire on a schedule.
8. **Production data in non-production.** Scripts, CI jobs or rake tasks that restore production dumps into staging, dev or laptops (`pg_dump "$PROD_DATABASE_URL" | psql "$STAGING_DATABASE_URL"`), seeds or fixtures built from real exports, support tools that download customer data locally. Mask first (PostgreSQL Anonymizer, a Faker-based scrubber) or use synthetic data.
9. **Pseudonymisation that is reversible.** Unsalted fast hashes of emails, phones or IPs (`sha256(email)`, `md5(phone)`) are reversed by hashing candidate lists, and phone numbers and IPv4 addresses can be enumerated outright. The result is still personal data. Use a keyed hash (HMAC-SHA256 with a secret kept outside the dataset), tokenisation, or aggregates. "Anonymised" exports that keep zip code, birth date and gender, or a user id that joins back, are re-identifiable. Base64, or encryption with the key stored beside the data, isn't pseudonymisation either.
10. **Personal data in logs.** `logger.info("signup", { user })`, `JSON.stringify(req.body)`, logged headers, Go `%+v` of a struct with an email or address. Log the id; redact at the logger (pino `redact`, a structlog processor, a Logback masking pattern) for fields that slip through.

## How to report

Say which personal data, where it ends up, who can then see it, and the smallest change that stops it.

- **critical**: personal data exposed to people who shouldn't see it, or at scale. Per-user responses cached publicly (one user sees another's account); a special-category field or government id sent to a third party or stored in plain text with broad access; production customer data copied into a non-production environment or committed in a fixture; children's data sent to ad networks.
- **major**: direct identifiers in analytics events, error-tracker user context or LLM prompts with no need for them; tracking SDKs started before consent; a new personal-data store missing from the deletion path; emails or tokens in URLs; an unsalted hash presented as anonymous; full request bodies or user objects in logs.
- **minor**: a field collected without a clear use but kept internal; no retention rule on low-sensitivity data; a third-party payload stored whole; an IP address in a debug log.
- **nit**: naming of data-classification annotations or comments. Usually skip.

Good finding:

> **major** · `src/analytics/checkout.ts:22`: the `Checkout Started` event sends `email` and `phone` to Segment, which forwards every property to each destination on the source (Mixpanel and the ad pixels here). The event only needs to be tied to the user, and `userId` already does that. Drop both fields.

Good suggestion (a keyed hash instead of `sha256(email)` for the warehouse export):

```python
import hashlib
import hmac

def pseudonymous_id(email: str) -> str:
    # Without ANALYTICS_ID_KEY, a list of known emails can't be hashed and matched.
    key = settings.ANALYTICS_ID_KEY.encode()
    return hmac.new(key, email.strip().lower().encode(), hashlib.sha256).hexdigest()
```

## Not a finding

- Personal data the feature needs, stored in the primary database under the existing access control: an email on `users`, a shipping address on an order.
- Opaque internal ids (`user_id`, UUIDs) in logs, events, URLs and cache keys: they are the recommended replacement for the identifier itself.
- Data sent to the processor whose job needs it: an email address to the email provider (SES, SendGrid, Postmark), a phone number to the SMS provider, an address to the carrier, card data through the payment provider's own SDK or hosted fields.
- Password hashing: that is credential storage (the security skill), not pseudonymisation.
- Soft delete when a purge job exists (look for it), or records kept for legal obligations (invoices, tax, audit) with the personal fields anonymised.
- Obviously fake fixtures and seeds: `@example.com`, `Jane Doe`, `555-0100`, seeded Faker.
- CRM sync, support tooling or Segment `identify` traits whose purpose is processing contact details, unless they add sensitive data.
- Access logs with IP addresses under a rotation policy.
- Asking for a DPIA, a privacy-policy update or legal sign-off: out of scope for a code review.
