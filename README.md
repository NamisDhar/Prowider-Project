<<<<<<< HEAD
<<<<<<< HEAD
# Prowider Project

=======
=======
>>>>>>> 6b9cec0584b6d573f93a6665736d068c60e672f6
# Prowider — Lead Generation & Automatic Distribution System

Full-stack web application built with **Next.js (App Router, TypeScript, Tailwind CSS)**, **PostgreSQL + Prisma ORM (Neon)**, **Server-Sent Events (SSE)** for real-time dashboard updates, and **HMAC-SHA256 verified idempotent payment webhooks**.

---

## Submission Links

- **Working Live Demo URL:** `<ADD_YOUR_VERCEL_URL_HERE>` *(e.g., `https://prowider.vercel.app`)*
  - Request Service: `<ADD_YOUR_VERCEL_URL_HERE>/request-service`
  - Provider Dashboard: `<ADD_YOUR_VERCEL_URL_HERE>/dashboard`
  - Test Tools (Protected): `<ADD_YOUR_VERCEL_URL_HERE>/test-tools`
- **GitHub Repository URL:** `<ADD_YOUR_GITHUB_REPO_URL_HERE>` *(e.g., `https://github.com/<username>/prowider`)*

---

## 1. Local Installation & Setup

### Prerequisites
- Node.js 20+
- PostgreSQL 14+ (Neon, Supabase, or local PostgreSQL)

### Steps
```bash
# 1. Install dependencies (postinstall runs prisma generate automatically)
npm install

# 2. Configure environment variables
cp .env.example .env
# Set DATABASE_URL, DIRECT_URL, WEBHOOK_SECRET, and TEST_TOOLS_SECRET in .env

# 3. Apply database migrations
npx prisma migrate dev --name init
# (Or, if applying existing committed migrations: npx prisma migrate deploy)

# 4. Seed the 3 services, 8 providers, and 3 persistent rotation pools (idempotent)
npx prisma db seed

# 5. Start the development server
npm run dev
```

Visit:
- **Customer Enquiry Form:** `http://localhost:3000/request-service`
- **Real-Time Provider Dashboard:** `http://localhost:3000/dashboard`
- **Protected Test Tools:** `http://localhost:3000/test-tools` (unlock with `TEST_TOOLS_SECRET`)

---

## 2. Neon PostgreSQL & Vercel Deployment

### Environment Variables
| Variable | Purpose |
| :--- | :--- |
| `DATABASE_URL` | Neon pooled PostgreSQL connection string (`-pooler` hostname, `?sslmode=require`) used by the Next.js app at runtime. |
| `DIRECT_URL` | Neon direct (non-pooled) PostgreSQL connection string used by Prisma CLI migrations (`prisma migrate dev` / `prisma migrate deploy`). |
| `WEBHOOK_SECRET` | Secret key used server-side to compute/verify HMAC-SHA256 signatures on `POST /api/webhook/payment-success`. |
| `TEST_TOOLS_SECRET` | Shared passcode protecting `/test-tools` UI and privileged API routes (`x-test-tools-secret` header). |

### Deploy Steps
1. Ensure `.env` is ignored by Git (`.gitignore` already excludes `.env` and `.env*.local`).
2. Push this repository to GitHub (including `prisma/migrations/`).
3. Import the repository into **Vercel**.
4. Add `DATABASE_URL`, `DIRECT_URL`, `WEBHOOK_SECRET`, and `TEST_TOOLS_SECRET` in **Vercel → Project Settings → Environment Variables**.
5. Vercel runs `npm run build`, which executes `prisma generate && next build`.
6. Apply migrations and seed against your Neon production database:
   ```bash
   npx prisma migrate deploy
   npx prisma db seed
   ```
7. Update the **Submission Links** section at the top of this README with your live Vercel URL and GitHub URL.

> **Note on SSE in Serverless Environments:** `/api/events` uses an in-process `EventEmitter` which works seamlessly on a single Node.js instance. On multi-instance serverless deployments, `/dashboard` automatically falls back to lightweight polling (`5s` interval) if the SSE stream disconnects or reconnects. For cross-instance real-time fan-out at scale, swap `src/lib/events.ts` with Redis Pub/Sub (e.g. Upstash) or PostgreSQL `LISTEN/NOTIFY`.

---

## 3. API Documentation

| Endpoint | Method | Auth | Description |
| :--- | :--- | :--- | :--- |
| `/api/leads` | `POST` | Public | Validates enquiry with Zod, runs transactional distribution (`ASSIGNED` to 3 providers or `PENDING_ALLOCATION` with exact reason). Returns `409 Conflict` for duplicate `(mobile, serviceId)`. `simulateNotificationFailure` is honored only when `x-test-tools-secret` is valid. |
| `/api/dashboard` | `GET` | Public | Returns all 8 providers, quotas, persistent rotation cursors, summary counts, and paginated leads. Supports `?search=`, `?service=ALL\|SERVICE_1\|SERVICE_2\|SERVICE_3`, `?page=`, `?pageSize=`. |
| `/api/events` | `GET` | Public | Server-Sent Events (SSE) stream emitting `connected` and `prowider_update` events with `20s` heartbeats and `retry: 3000`. |
| `/api/subscribe` | `POST` | `TEST_TOOLS_SECRET` | Creates a `SubscriptionPayment` with `status = "PENDING"` and returns `paymentId` + `externalPaymentId`. Does **not** activate subscription or reset quota. |
| `/api/webhook/payment-success` | `POST` | HMAC-SHA256 (`x-webhook-signature`) | Verifies HMAC-SHA256 against the raw request body using `WEBHOOK_SECRET`. Deduplicates by `eventId`. Resets quota atomically on `SUCCEEDED`, leaves quota untouched on `FAILED`, logs `INVALID_SIGNATURE` (`401`), and returns `200` `{ status: "duplicate_ignored" }` for duplicates. |
| `/api/leads/[id]/retry-allocation` | `POST` | `TEST_TOOLS_SECRET` | Retries allocation for a `PENDING_ALLOCATION` lead under the same row-level locking transaction. |
| `/api/assignments/[id]/retry-notification` | `POST` | `TEST_TOOLS_SECRET` | Retries notification delivery for a `LeadAssignment`, incrementing `retryCount` without creating duplicate assignments. |
| `/api/test-tools/verify` | `POST` | `TEST_TOOLS_SECRET` | Verifies the passcode entered on `/test-tools`. |
| `/api/test-tools/overview` | `GET` | `TEST_TOOLS_SECRET` | Returns live provider quotas, pending leads, failed notifications, rotation cursors, payments, and recent webhook audit events. |
| `/api/test-tools/providers/[id]` | `PATCH` | `TEST_TOOLS_SECRET` | Toggles `isActive` on a provider and emits a live SSE update. |
| `/api/test-tools/simulate-webhook` | `POST` | `TEST_TOOLS_SECRET` | Server-side helper that signs webhook payloads using `WEBHOOK_SECRET` (never exposed to browser) and calls `/api/webhook/payment-success`. |

---

## 4. Database Design & Unique Constraints

Defined in `prisma/schema.prisma` and migrated via `prisma/migrations/20261222094500_init/migration.sql` (PostgreSQL only):
- **`Service`**: `SERVICE_1`, `SERVICE_2`, `SERVICE_3` (`@unique` on `code`).
- **`Provider`**: `Provider 1`–`Provider 8` with `email`, `isActive`, `monthlyQuota` (default `10`), `leadsReceivedThisMonth`, and `subscriptionActive` (`@unique` on `name` and `email`).
- **`ProviderService`**: Normalized join table with composite primary key and unique constraint on `(providerId, serviceId)`.
- **`RotationState`**: Persistent round-robin cursor (`poolKey`, `cursorIndex`, `lastProviderId`) for `SERVICE_1_POOL`, `SERVICE_2_POOL`, and `SERVICE_3_POOL` so rotation survives server restarts.
- **`Lead`**: Stores customer enquiry, `status` (`ASSIGNED` / `PENDING_ALLOCATION`), and `pendingReason`.
  - **Critical constraint:** `@@unique([mobile, serviceId])` blocks duplicate enquiries for the same mobile + service even under concurrent requests, while allowing the same mobile to request a different service.
- **`LeadAssignment`**: Tracks each provider assignment, `notificationStatus` (`SENT` / `FAILED` / `PENDING`), `notificationError`, and `retryCount`.
  - **Critical constraint:** `@@unique([leadId, providerId])` guarantees no provider can ever receive the same lead twice.
- **`SubscriptionPayment`**: Tracks `PENDING`, `SUCCEEDED`, and `FAILED` subscription payments with unique nullable `externalPaymentId`.
- **`PaymentWebhookEvent`**: Immutable audit log with unique `eventId`, `signatureValid`, JSON `payload`, `processedAt`, and `outcome`.

---

## 5. Lead Distribution, Round-Robin Rotation & Concurrency Safety

Implemented in `src/lib/distribution.ts` (`createAndDistributeLead` and `retryPendingLeadAllocation`):
- **Exact Rules (always 3 providers per assigned lead, or none):**
  - **Service 1:** Mandatory `Provider 1` + 2 round-robin from `Providers 2, 3, 4`.
  - **Service 2:** Mandatory `Provider 5` + 2 round-robin from `Providers 6, 7, 8`.
  - **Service 3:** Mandatory `Provider 1` & `Provider 4` + 1 round-robin from `Providers 2, 3, 5, 6, 7, 8`.
- **Concurrency & Deadlock Safety:**
  1. Executes inside `prisma.$transaction`.
  2. Locks the service's `RotationState` row with `SELECT ... FOR UPDATE`.
  3. Locks all candidate `Provider` rows in deterministic ascending `name` order (`ORDER BY "name" ASC FOR UPDATE`) to eliminate deadlocks under mixed concurrent bursts (10/20+ simultaneous requests).
  4. Evaluates eligibility (`isActive === true && leadsReceivedThisMonth < monthlyQuota`) strictly against locked rows.
  5. Never partially assigns: if a mandatory provider is inactive/exhausted or fewer than the required rotational providers remain eligible, saves `status = "PENDING_ALLOCATION"` with the exact `pendingReason`.
  6. Atomically creates the `Lead`, increments `leadsReceivedThisMonth` for all 3 selected providers, inserts 3 `LeadAssignment` rows, and updates `RotationState` (`cursorIndex` & `lastProviderId`).
  7. Sends notifications **after** transaction commit so delivery failures never roll back or lose a lead; failures are recorded on `LeadAssignment` for retry.

---

## 6. Webhook HMAC Security & Duplicate Event Prevention

Implemented in `src/app/api/webhook/payment-success/route.ts` and `src/lib/security.ts`:
- **HMAC-SHA256 Verification:** Computes HMAC-SHA256 over the exact raw request body (`await req.text()`) using `WEBHOOK_SECRET` and compares against `x-webhook-signature` with constant-time `crypto.timingSafeEqual`.
- **No Event-ID Poisoning:** Invalid/missing signature requests are rejected with `401` and logged with a synthetic unique key (`invalid:<claimedEventId>:<uuid>`), storing the claimed `eventId` in `payload` so unauthenticated callers cannot block a legitimate future webhook.
- **Idempotency:** Checks `PaymentWebhookEvent.eventId` inside the DB transaction (and catches concurrent `P2002` collisions). Replayed events safely return `200` with `{ status: "duplicate_ignored" }` and **never reset a provider's quota twice**.
- **Server-Side Test Signing:** `/test-tools` never receives `WEBHOOK_SECRET`; it calls `/api/test-tools/simulate-webhook` (protected by `TEST_TOOLS_SECRET`), which signs payloads on the server.
<<<<<<< HEAD
>>>>>>> 6b9cec0 (Complete Prowider lead generation and distribution system)
=======
>>>>>>> 6b9cec0584b6d573f93a6665736d068c60e672f6
