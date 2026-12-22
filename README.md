# Prowider lead distribution

Customers send one enquiry. The system saves it and gives it to exactly three providers, following fixed rules, a fair rotation and a monthly quota of 10 leads per provider.

Built with Next.js (App Router, TypeScript), PostgreSQL and plain SQL through `pg`.

- Live demo: https://prowider-lead-distribution-theta.vercel.app
- Test tools password: sent with the submission, not stored in this repository

| Page | What it does |
| --- | --- |
| `/request-service` | Public enquiry form, no login |
| `/dashboard` | All eight providers, their quotas and leads. Updates on its own |
| `/test-tools` | Password-protected panel to test everything without Postman |

API reference: [docs/API.md](docs/API.md)

## Run it locally

You need Node.js 22.9 or later and a PostgreSQL database. If you have Docker, `docker compose up -d` starts one that matches the example settings.

```bash
npm install
cp .env.example .env.local     # then fill in the three empty values
npm run db:setup               # creates tables, 3 services, 8 providers
npm run dev                    # http://localhost:3005
```

Create the two secrets with `openssl rand -hex 32`.

| Variable | Used for |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string |
| `PAYMENT_WEBHOOK_SECRET` | Signs and verifies payment webhooks |
| `TEST_TOOLS_PASSWORD` | Login for `/test-tools` |
| `SESSION_SECRET` | Signs the `/test-tools` login cookie |
| `TEST_DATABASE_URL` | Only for `npm test`. Must be a separate database, because the tests wipe it |

### Tests

```bash
docker compose exec db createdb -U prowider prowider_test   # once
npm test
```

There are 22 tests. Most run against a real PostgreSQL database, including 20 identical enquiries at once, 60 mixed leads at once, and the same webhook delivered 5 times at once.

## Deploy (Vercel and Neon)

1. Create a Neon project in the **Singapore** region and copy its pooled connection string.
2. Import this repository in Vercel.
3. Add `DATABASE_URL`, `PAYMENT_WEBHOOK_SECRET`, `TEST_TOOLS_PASSWORD` and `SESSION_SECRET` as environment variables.
4. Deploy. The `vercel-build` script creates the tables and starting data first. It is safe to run on every deploy and never resets existing data.

`vercel.json` runs the functions in Singapore. If your database is elsewhere, change the region to match, because each allocation makes several database round trips.

## Database design

| Table | Purpose |
| --- | --- |
| `services` | The three services, and each one's rotation position |
| `providers` | Quota, quota used, active flag, subscription status |
| `provider_services` | Which provider offers which service |
| `allocation_rules` | For each service, which providers are mandatory and which rotate, in what order |
| `leads` | Enquiries, `assigned` or `pending` with a reason |
| `lead_assignments` | Which three providers received each lead |
| `notifications` | One email record per assignment: status, attempts, last error |
| `payments` | Subscription payments: `pending`, `success` or `failed` |
| `payment_events` | History of every genuine webhook event |
| `app_settings` | The "make emails fail" switch |
| `login_failures` | Wrong passwords on `/test-tools`, to limit guessing |

The database enforces the important rules itself, so a bug in the application cannot break them:

| Rule | Enforced by |
| --- | --- |
| One enquiry per mobile and service | `UNIQUE (mobile, service_id)` |
| A provider gets a lead once | `UNIQUE (lead_id, provider_id)` |
| At most three providers per lead | `UNIQUE (lead_id, slot)`, slot 1 to 3 |
| Exactly three when assigned, none when pending | Trigger checked at commit |
| Quota never exceeded | `CHECK (quota_used BETWEEN 0 AND monthly_quota)` |
| An event is processed once | `PRIMARY KEY (event_id)` |
| One waiting payment per provider | Partial unique index |

## How leads are distributed

The code is in `lib/allocation.ts` (choosing) and `lib/leads.ts` (saving).

1. Every mandatory provider of the service is selected.
2. The remaining places go to the next available providers in the rotation, starting after the last one picked. Inactive and full providers are skipped.
3. The rotation position is saved in `services.rotation_cursor`, in the same transaction, so it survives restarts.

For Service 1 the picks are 2 and 3, then 4 and 2, then 3 and 4. After three leads each has received two.

If a mandatory provider is inactive or full, or too few rotating providers are available, nobody receives the lead. It is saved as `pending` with the reason, and can be retried from `/test-tools`.

**This means 20 leads for Service 1 give 10 assigned and 10 pending.** Provider 1 must receive every Service 1 lead but can only take 10, so this is the rules working as specified.

Quotas follow the calendar month in India. A count that was started before this month is treated as zero, so no scheduled job is needed.

## How simultaneous requests are handled

One transaction does all of this: lock the service, insert the lead, lock its providers, choose three, use up quota, save the assignments and email records, move the rotation.

- **Service row lock**: leads for one service are allocated one at a time, so the rotation stays fair. Different services overlap only where they share providers.
- **Provider row locks**: two leads cannot both take a provider's last place, even from different services.
- **Fixed lock order** (service, lead, then providers by id): prevents deadlocks.
- **Short locks**: the quota, assignments, email records and rotation are written in one SQL statement.
- **Unique constraint on mobile and service**: when identical enquiries arrive together, one is saved and the others get HTTP 409.
- **All or nothing**: any error rolls back everything, so there are no half-assigned leads.

`/test-tools` checks these rules directly in the database after every test.

## Webhook security and duplicate events

- `POST /api/subscribe` only creates a pending payment. Nothing in the browser can activate a subscription.
- The webhook carries an HMAC-SHA256 signature of its timestamp and raw body, made with a shared secret. It is compared in constant time, and anything older than 5 minutes is refused.
- The event is stored under its unique event ID in the same transaction that activates the subscription and resets the quota. A repeat finds the ID already there and changes nothing.
- A *different* event for a payment that already succeeded is recorded and ignored, so one payment can reset the quota only once.
- The amount must match the stored payment.
- Duplicates get HTTP 200 with `"duplicate": true`. Gateways keep resending anything that is not a 2xx.
- Invalid signatures get HTTP 401 and are not stored, so strangers cannot fill the history.

## Authentication

`/test-tools` and every route behind it need a password. Logging in sets an HttpOnly, SameSite=Strict cookie, signed with `SESSION_SECRET` and valid for 8 hours. Ten wrong passwords from one address block it for 15 minutes. The code is in `lib/auth.ts`.

## Failed notifications

An email record is saved together with each assignment, and the email is sent after the transaction commits. If sending fails, the lead is unaffected and the record becomes `failed` with its error. A retry claims only unsent records and never touches assignments, so it cannot assign a lead twice.

Emails are simulated. To send real ones, replace the body of `deliverEmail` in `lib/notifications.ts`.

## Live updates

The dashboard asks for fresh data every 2.5 seconds, and at once when its tab becomes visible. Polling was chosen over WebSockets because Vercel functions do not hold long-lived connections well.

## Scaling

- The app keeps no state in memory, so any number of instances can run side by side. All coordination happens in PostgreSQL.
- Leads for one service queue behind a row lock. With the database in the same region each takes a few milliseconds, so this limit is far above the quotas.
- Dashboard queries use an index on provider and assignment. With many viewers, polling is the first thing to replace, using a push service.

## Decisions and limits

- Section 5 of the brief says a customer submits "without selecting any Service", but also lists Service Type as a field and bases the rules on it. This is read as "without logging in", so the service is required.
- The brief asks for one shared dashboard, so `/dashboard` is public and shows customer details. A real version would need provider logins.
- Pending leads are retried with a button, not automatically after a payment, so the reset to 10 stays visible.
- "Inactive" is a separate switch from the subscription: providers start with a quota of 10 and no subscription.
- Subscriptions do not expire, and the public form has no rate limit.

## Project layout

```
app/          pages and API routes (thin: validate, call lib, respond)
components/   shared UI: header, table, quota meter
lib/          business logic: allocation, leads, payments, notifications, auth
db/           schema.sql and seed.sql
scripts/      setup-db.mjs
tests/        allocation rules and database tests
```
