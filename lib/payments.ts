import { z } from 'zod';
import { transaction } from './db';
import { HttpError } from './http';

export const SUBSCRIPTION_AMOUNT_PAISE = 99_900;

export type Payment = { paymentId: string; providerId: number; amountPaise: number; status: string };

/**
 * Creates a pending payment. This never activates anything: only the webhook can.
 * Asking twice returns the payment that is already waiting.
 */
export async function requestSubscription(providerId: number): Promise<Payment> {
  return transaction(async (tx) => {
    const provider = await tx.query('SELECT 1 FROM providers WHERE id = $1', [providerId]);
    if (!provider.rowCount) throw new HttpError(404, 'unknown_provider', 'This provider does not exist.');
    // The unique index on pending payments makes this safe when two requests arrive together.
    await tx.query(
      `INSERT INTO payments (provider_id, amount_paise) VALUES ($1, $2)
       ON CONFLICT (provider_id) WHERE status = 'pending' DO NOTHING`,
      [providerId, SUBSCRIPTION_AMOUNT_PAISE],
    );
    const { rows } = await tx.query<Payment>(
      `SELECT id AS "paymentId", provider_id AS "providerId", amount_paise AS "amountPaise", status
         FROM payments WHERE provider_id = $1 AND status = 'pending'`,
      [providerId],
    );
    if (!rows[0]) throw new HttpError(409, 'payment_changed', 'The pending payment was just completed. Try again.');
    return rows[0];
  });
}

export const paymentEventSchema = z.object({
  eventId: z.string().min(1).max(200),
  type: z.enum(['payment.success', 'payment.failed']),
  paymentId: z.uuid(),
  amountPaise: z.number().int().positive(),
});
export type PaymentEvent = z.infer<typeof paymentEventSchema>;

export type EventOutcome = 'subscription_activated' | 'payment_failed' | 'ignored_already_settled';

/** Applies one verified gateway event. Safe to call any number of times with the same event. */
export async function processPaymentEvent(event: PaymentEvent): Promise<{ duplicate: boolean; outcome: EventOutcome }> {
  return transaction(async (tx) => {
    const { rows } = await tx.query<{ provider_id: number; amount_paise: number; status: string }>(
      'SELECT provider_id, amount_paise, status FROM payments WHERE id = $1 FOR NO KEY UPDATE',
      [event.paymentId],
    );
    const payment = rows[0];
    if (!payment) throw new HttpError(404, 'unknown_payment', 'No payment has this id.');
    if (payment.amount_paise !== event.amountPaise) {
      throw new HttpError(422, 'amount_mismatch', 'The amount does not match the payment.');
    }

    // A failed payment can still succeed later (the customer tried again). A success is final.
    let outcome: EventOutcome = 'ignored_already_settled';
    if (event.type === 'payment.success' && payment.status !== 'success') outcome = 'subscription_activated';
    if (event.type === 'payment.failed' && payment.status === 'pending') outcome = 'payment_failed';

    // The primary key on event_id lets only the first delivery through.
    const inserted = await tx.query(
      `INSERT INTO payment_events (event_id, payment_id, type, outcome, payload)
       VALUES ($1, $2, $3, $4, $5) ON CONFLICT (event_id) DO NOTHING`,
      [event.eventId, event.paymentId, event.type, outcome, JSON.stringify(event)],
    );
    if (!inserted.rowCount) {
      const { rows: [first] } = await tx.query<{ outcome: EventOutcome }>(
        'UPDATE payment_events SET duplicate_count = duplicate_count + 1 WHERE event_id = $1 RETURNING outcome',
        [event.eventId],
      );
      return { duplicate: true, outcome: first.outcome };
    }

    if (outcome === 'subscription_activated') {
      await tx.query("UPDATE payments SET status = 'success', updated_at = now() WHERE id = $1", [event.paymentId]);
      // Lock first, so the reset time is later than any lead that was being assigned.
      await tx.query('SELECT 1 FROM providers WHERE id = $1 FOR NO KEY UPDATE', [payment.provider_id]);
      await tx.query(
        `UPDATE providers SET subscription_status = 'active', subscribed_at = now(), monthly_quota = 10,
                quota_used = 0, quota_reset_at = clock_timestamp()
          WHERE id = $1`,
        [payment.provider_id],
      );
    } else if (outcome === 'payment_failed') {
      await tx.query("UPDATE payments SET status = 'failed', updated_at = now() WHERE id = $1", [event.paymentId]);
    }
    return { duplicate: false, outcome };
  });
}
