# Webhooks API

A production-grade **webhook delivery service** built with **NestJS + TypeScript**.
It receives events, queues them, and delivers them to subscribed URLs with
automatic retries, exponential backoff, HMAC payload signing and idempotency.

> Portfolio project focused on clean architecture, robust failure handling and
> production-ready patterns.

---

## What it does

1. Clients register **subscriptions** (a URL + the event types they care about).
2. A client **triggers an event** (`POST /events`).
3. The service creates one **delivery** per matching active subscriber and
   enqueues a job per delivery (BullMQ + Redis).
4. A **worker** signs the payload (HMAC-SHA256) and `POST`s it to the subscriber
   with a 10s timeout.
5. On failure (timeout or HTTP ≥ 400) it **retries with exponential backoff**
   (`5s → 30s → 2m → 10m → 1h`). After the budget is exhausted the delivery is
   marked **`DEAD`** and can be retried manually.

### Key guarantees

| Concern | How it's handled |
| --- | --- |
| **Async fan-out** | BullMQ job per delivery; worker processes them off the request path. |
| **Retries / backoff** | Explicit schedule in [`retry-policy.ts`](src/common/retry-policy.ts); re-enqueued with growing delays. |
| **Idempotent ingest** | `Idempotency-Key` header dedupes incoming events (unique constraint + race handling). |
| **Idempotent delivery** | Each delivery sends a unique `X-Idempotency-Key` so receivers can dedupe. |
| **Payload signing** | `X-Webhook-Signature: t=<ts>,v1=<hmac>` over `${timestamp}.${body}` (Stripe-style). |
| **Outbound timeout** | 10s hard timeout via `AbortController` so the worker never blocks. |
| **Uniform errors** | Global exception filter returns a consistent error envelope. |
| **Validation** | `class-validator` DTOs on every endpoint, strict whitelisting. |
| **Audit trail** | Every attempt is recorded in `delivery_attempts` (status code, duration, error). |
| **Wildcard routing** | Subscriptions can match event families, e.g. `order.*` or `*`. |
| **Circuit breaker** | Subscriptions are auto-disabled after N consecutive `DEAD` deliveries. |
| **Secret rotation** | `POST /subscriptions/:id/rotate-secret` issues a fresh signing secret. |
| **API key auth** | Optional `X-API-Key` guard on write endpoints (`API_KEY` env). |
| **Rate limiting** | Per-IP throttling via `@nestjs/throttler`. |
| **Observability** | Terminus health (DB+Redis), `/stats` metrics, Prometheus `/metrics`, live Bull Board UI. |
| **Tracing** | Correlation id (`X-Request-Id`) per request, echoed back and logged. |
| **Bulk ops** | `POST /deliveries/retry-dead` re-queues every dead-letter at once. |

---

## Architecture

```
src/
├── main.ts                    # bootstrap: validation, filter, Swagger
├── app.module.ts
├── app.controller.ts          # GET /health
├── config/                    # typed @nestjs/config configuration
├── common/
│   ├── retry-policy.ts        # ★ pure backoff/retry logic (unit-tested)
│   ├── signature.util.ts      # ★ HMAC signing + verification
│   ├── filters/               # global exception filter (uniform errors)
│   └── dto/                   # shared pagination DTO
├── prisma/                    # PrismaService (global module)
├── queue/                     # BullMQ wiring + queue constants
├── subscriptions/             # subscriptions CRUD + wildcard match + circuit breaker
├── events/                    # events module (ingest + idempotency)
├── deliveries/                # ★ delivery engine + BullMQ worker
│   ├── deliveries.service.ts  #   sign → POST → record → retry/dead
│   └── delivery.processor.ts  #   BullMQ WorkerHost
├── stats/                     # GET /stats aggregate metrics
├── metrics/                   # Prometheus /metrics (prom-client)
├── health/                    # Terminus health (Postgres + Redis)
├── admin/                     # Bull Board dashboard (/admin/queues)
├── redis/                     # shared ioredis client
└── test-sink/                 # optional local receiver (POST /test/sink)

common/ also holds a correlation-id middleware and a request-logging interceptor.
```

The data model (PostgreSQL via Prisma): **Subscription**, **Event**,
**Delivery** (with status `PENDING | SUCCESS | FAILED | DEAD`) and
**DeliveryAttempt** (per-attempt history). See
[`prisma/schema.prisma`](prisma/schema.prisma).

---

## Run it (one command)

Requires Docker. This builds the API and starts **API + Postgres + Redis**,
applying migrations automatically on boot:

```bash
cp .env.example .env
docker compose up --build
```

- API: <http://localhost:3000> (redirects to the docs)
- Swagger docs: <http://localhost:3000/api/docs>
- **Queue dashboard (Bull Board):** <http://localhost:3000/admin/queues>
- Health (DB + Redis): <http://localhost:3000/health>
- Metrics: <http://localhost:3000/stats>

> The first run generates the Prisma migration inside the image. If you prefer
> to run migrations yourself against the dockerized DB, see *Local development*.

### Local development (without Docker for the API)

```bash
# 1. Start only the infra
docker compose up -d postgres redis

# 2. Install deps + generate client
npm install
npm run prisma:generate

# 3. Create the database schema (applies the committed migration)
npm run prisma:deploy

# 4. (optional) seed a demo subscriber pointing at the test sink
npm run db:seed

# 5. Run the API in watch mode
npm run start:dev
```

---

## API reference & examples

All examples assume `BASE=http://localhost:3000`.

### Create a subscription

```bash
curl -s -X POST $BASE/subscriptions \
  -H 'content-type: application/json' \
  -d '{
    "url": "http://localhost:3000/test/sink",
    "eventTypes": ["order.created", "payment.succeeded"],
    "description": "My receiver"
  }'
```

```jsonc
// 201 — the full secret is shown ONLY here, save it.
{
  "id": "f1c2…",
  "url": "http://localhost:3000/test/sink",
  "eventTypes": ["order.created", "payment.succeeded"],
  "isActive": true,
  "secretPreview": "whsec_2a1…9f0c",
  "secret": "whsec_2a1b…full…9f0c"
}
```

### List / get / update / delete subscriptions

```bash
curl -s "$BASE/subscriptions?page=1&limit=20"
curl -s "$BASE/subscriptions/<id>"
curl -s -X PATCH "$BASE/subscriptions/<id>" \
  -H 'content-type: application/json' \
  -d '{"isActive": false}'
curl -s -X DELETE "$BASE/subscriptions/<id>"   # 204
```

### Trigger an event (with idempotency)

```bash
curl -s -X POST $BASE/events \
  -H 'content-type: application/json' \
  -H 'Idempotency-Key: 7c9e-unique-key' \
  -d '{
    "type": "order.created",
    "payload": { "orderId": "ord_123", "amount": 4200, "currency": "usd" }
  }'
```

```jsonc
// 201
{
  "id": "evt_…",
  "type": "order.created",
  "occurredAt": "2026-06-04T12:00:00.000Z",
  "deliveriesScheduled": 1,
  "duplicate": false   // true if the Idempotency-Key was already used
}
```

### Inspect deliveries

```bash
# Filter by status and/or subscription, paginated
curl -s "$BASE/deliveries?status=DEAD&subscriptionId=<id>&page=1&limit=20"

# Full attempt history of one delivery
curl -s "$BASE/deliveries/<id>"
```

```jsonc
// GET /deliveries/<id>
{
  "id": "del_…",
  "status": "FAILED",
  "attempts": 2,
  "lastResponseCode": 500,
  "nextRetryAt": "2026-06-04T12:02:00.000Z",
  "attemptLogs": [
    { "attemptNumber": 1, "responseCode": 500, "durationMs": 120, "succeeded": false },
    { "attemptNumber": 2, "responseCode": 500, "durationMs": 110, "succeeded": false }
  ],
  "event": { "id": "evt_…", "type": "order.created" },
  "subscription": { "id": "sub_…", "url": "https://…" }
}
```

### Manually retry a dead delivery

```bash
curl -s -X POST "$BASE/deliveries/<id>/retry"   # 202, resets budget & re-queues
```

### Rotate a subscription's signing secret

```bash
curl -s -X POST "$BASE/subscriptions/<id>/rotate-secret"   # 200, returns new secret once
```

### Metrics & dashboards

```bash
curl -s "$BASE/stats"          # delivery counts by status, success rate, totals
curl -s "$BASE/metrics"        # Prometheus exposition (webhook_* + process metrics)
open  "$BASE/admin/queues"     # Bull Board: waiting/active/completed/failed/delayed jobs
curl -s "$BASE/health"         # Terminus: { database: up, redis: up }
```

Exported Prometheus metrics include:

| Metric | Type | Labels |
| --- | --- | --- |
| `webhook_events_received_total` | counter | `result` = accepted \| duplicate |
| `webhook_deliveries_total` | counter | `status` = success \| dead |
| `webhook_delivery_attempts_total` | counter | `result` = success \| failure |
| `webhook_delivery_duration_seconds` | histogram | — |

### Bulk-retry dead-letters

```bash
curl -s -X POST "$BASE/deliveries/retry-dead"                          # all DEAD
curl -s -X POST "$BASE/deliveries/retry-dead?subscriptionId=<id>"      # scoped
```

### Request tracing

Every response carries an `X-Request-Id` (generated, or reused from the inbound
header) and each request is logged with method, status, duration and that id —
so you can grep a single request across the logs end-to-end.

### Wildcard subscriptions

A subscription's `eventTypes` may use wildcards so it receives a whole family of
events without listing each one:

```bash
# receives order.created, order.updated, order.items.added, …
curl -s -X POST $BASE/subscriptions -H 'content-type: application/json' \
  -d '{"url":"https://example.com/orders","eventTypes":["order.*"]}'
```

### Authentication & rate limiting

- Set `API_KEY` in the environment to require an `X-API-Key` header on write
  endpoints. Public routes (`/health`, `/test/sink`, docs) are always exempt.
  When `API_KEY` is empty the service runs open (default, for demos).
- All routes are rate-limited per IP (`THROTTLE_LIMIT` requests per
  `THROTTLE_TTL_SECONDS`); exceeding it returns `429`.

### Circuit breaker

After `WEBHOOK_AUTO_DISABLE_THRESHOLD` consecutive `DEAD` deliveries, a
subscription is automatically set to `isActive: false` so a permanently broken
endpoint stops consuming worker capacity. Re-enable it with
`PATCH /subscriptions/:id`.

---

## End-to-end self-test (with the built-in sink)

The project ships an optional receiver at `POST /test/sink` that logs what it
receives and verifies the signature.

```bash
# 1. Tell the sink which secret to verify against (use a subscription's secret)
export TEST_SINK_SECRET="whsec_…the-subscription-secret…"
# restart the API so it picks up the env var, then:

# 2. Point a subscription at the sink
curl -s -X POST $BASE/subscriptions -H 'content-type: application/json' \
  -d '{"url":"http://localhost:3000/test/sink","eventTypes":["demo.ping"]}'

# 3. Fire an event and watch the API logs:
curl -s -X POST $BASE/events -H 'content-type: application/json' \
  -d '{"type":"demo.ping","payload":{"hello":"world"}}'
```

The API log will show `signatureValid=true duplicate=false`, confirming the full
sign → deliver → verify loop.

---

## Webhook signature (for receiver implementers)

Each delivery includes:

| Header | Meaning |
| --- | --- |
| `X-Webhook-Signature` | `t=<unix_seconds>,v1=<hex_hmac_sha256>` |
| `X-Webhook-Timestamp` | the same unix timestamp |
| `X-Idempotency-Key` | unique per delivery — dedupe on this |
| `X-Event-Type` / `X-Event-Id` | convenience routing headers |

Verify it (Node):

```js
import { createHmac, timingSafeEqual } from 'node:crypto';

function verify(secret, rawBody, header) {
  const { t, v1 } = Object.fromEntries(header.split(',').map((p) => p.split('=')));
  const expected = createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex');
  return timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(v1, 'hex'));
}
```

---

## Tests

```bash
npm test          # unit: retry/backoff policy, signing, delivery service logic
npm run test:cov  # with coverage
npm run test:e2e  # integration: endpoints, validation, idempotency (no infra needed)
```

- **`test/retry-policy.spec.ts`** — exhaustive coverage of the backoff schedule
  and dead-letter logic.
- **`test/deliveries.service.spec.ts`** — delivery orchestration (success,
  failure → retry, exhaustion → DEAD, timeout, idempotent no-op) with mocked
  Prisma / queue / `fetch`.
- **`test/signature.spec.ts`** — HMAC signing & verification round-trips.
- **`test/event-matcher.spec.ts`** — wildcard event-type matching.
- **`test/app.e2e-spec.ts`** — real controllers + DTO validation + exception
  filter against an in-memory Prisma, so it runs without Postgres/Redis
  (subscriptions CRUD, fan-out, idempotency, wildcard, rotation, stats).

> **56 tests** total (40 unit + 16 e2e), all green.

---

## Troubleshooting

- **`P1010: User was denied access on the database`** — almost always a *port
  collision*: a Postgres already running natively on your host `:5432` shadows
  the container for loopback connections, so the client talks to the wrong
  server. This project maps the container to host **`:5433`** to avoid it. Make
  sure your `DATABASE_URL` uses `localhost:5433` for host runs (it does in
  `.env.example`). Inside `docker compose`, the API uses `postgres:5432` on the
  internal network, unaffected.
- **Migrations & shadow database** — `prisma migrate deploy` applies the
  committed migration without a shadow DB. The initial migration lives in
  `prisma/migrations/0_init`.

## Configuration

All via environment variables (see [`.env.example`](.env.example)):

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port |
| `DATABASE_URL` | — | PostgreSQL connection string |
| `REDIS_HOST` / `REDIS_PORT` | `localhost` / `6379` | Redis for BullMQ |
| `WEBHOOK_HTTP_TIMEOUT_MS` | `10000` | Outbound request timeout |
| `WEBHOOK_WORKER_CONCURRENCY` | `10` | Concurrent jobs per worker |
| `WEBHOOK_SIGNATURE_TOLERANCE_SECONDS` | `300` | Replay window for verification |
| `WEBHOOK_AUTO_DISABLE_THRESHOLD` | `5` | Consecutive `DEAD` deliveries before auto-disabling (0 = off) |
| `API_KEY` | — | If set, write endpoints require this `X-API-Key` |
| `THROTTLE_TTL_SECONDS` | `60` | Rate-limit window |
| `THROTTLE_LIMIT` | `120` | Max requests per window per IP |
| `TEST_SINK_SECRET` | — | Optional, lets the test sink verify signatures |

---

## Tech stack

- **NestJS 10** + **TypeScript 5**
- **PostgreSQL 16** + **Prisma 5**
- **Redis 7** + **BullMQ 5** (+ **Bull Board** dashboard)
- **@nestjs/throttler** (rate limiting) + **@nestjs/terminus** (health)
- **prom-client** (Prometheus metrics)
- **class-validator** / **class-transformer**
- **@nestjs/swagger** (OpenAPI)
- **Jest** + **Supertest**
- **Docker Compose** + **GitHub Actions** CI

## License

MIT
