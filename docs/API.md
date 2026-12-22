# API

All bodies are JSON. Every error has the same shape; `fields` appears only for validation errors.

```json
{ "error": { "code": "validation_error", "message": "Check the highlighted fields.", "fields": { "city": "Enter your city." } } }
```

## POST /api/leads

Saves an enquiry and distributes it.

```json
{ "customerName": "Asha Nair", "mobile": "9999999999", "city": "Chennai", "serviceId": 1, "description": "Need help moving house" }
```

`mobile` also accepts `+91` or a leading `0`, with spaces or dashes.

`201`:

```json
{ "leadId": 1, "serviceId": 1, "status": "assigned", "providerIds": [1, 2, 3], "pendingReason": null }
```

`status` is `pending`, with an empty `providerIds` and a reason, when the rules cannot be met.

| Status | Code | When |
| --- | --- | --- |
| 400 | `validation_error`, `invalid_json` | Something is missing or wrong |
| 409 | `duplicate_enquiry` | This mobile already has an enquiry for this service |

## GET /api/dashboard

All providers with quotas and leads, five leads per page.

| Parameter | Example | Meaning |
| --- | --- | --- |
| `search` | `asha` | Name, mobile, city or description |
| `service` | `1` | Only this service |
| `pages` | `1:2,4:3` | Provider 1 on page 2, provider 4 on page 3 |

## POST /api/subscribe

Creates a pending payment, or returns the one already waiting. Activates nothing.

```json
{ "providerId": 1 }
```

`201`:

```json
{ "paymentId": "2eca4d9f-0cfd-4e4e-94d4-a6ca8b5ebea4", "providerId": 1, "amountPaise": 99900, "status": "pending" }
```

## POST /api/webhook/payment-success

The payment gateway's callback, for both successful and failed payments.

```json
{ "eventId": "evt_123", "type": "payment.success", "paymentId": "2eca4d9f-0cfd-4e4e-94d4-a6ca8b5ebea4", "amountPaise": 99900 }
```

`type` is `payment.success` or `payment.failed`. Required header:

```
x-prowider-signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">
```

`200`:

```json
{ "received": true, "duplicate": false, "outcome": "subscription_activated" }
```

`outcome` is `subscription_activated`, `payment_failed` or `ignored_already_settled`.

| Status | Code | When |
| --- | --- | --- |
| 401 | `invalid_signature` | Signature missing, wrong or older than 5 minutes |
| 404 | `unknown_payment` | No such payment |
| 422 | `amount_mismatch` | The amount differs from the payment |

## Test tools

All need the login cookie and return `401` without it.

| Endpoint | Body |
| --- | --- |
| `POST /api/test-tools/session` | `{ "password": "..." }` logs in, or `429` after 10 wrong passwords in 15 minutes. `DELETE` logs out. Neither needs the cookie |
| `GET /api/test-tools/state` | Quotas, pending leads, unsent emails, payment history, database checks |
| `POST /api/test-tools/leads` | `{ "count": 20, "serviceId": 0, "sameMobile": false }`. Service 0 mixes all three |
| `POST /api/test-tools/payments` | `{ "providerId": 1, "scenario": "success" }`, or `failed`, `duplicate`, `invalid_signature` |
| `POST /api/test-tools/retry` | `{ "target": "allocations" }` or `notifications` |
| `POST /api/test-tools/settings` | `{ "failNotifications": true }` |
| `POST /api/test-tools/providers` | `{ "providerId": 1, "isActive": false }` |
| `POST /api/test-tools/reset` | Deletes leads and payments, restores quotas |
