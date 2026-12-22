import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { POST as paymentWebhook } from '@/app/api/webhook/payment-success/route';
import { requireLogin } from '@/lib/auth';
import { handler, readJson } from '@/lib/http';
import { requestSubscription } from '@/lib/payments';
import { requireEnv, signWebhook } from '@/lib/signature';
import { parse } from '@/lib/validation';

const schema = z.object({
  providerId: z.number().int().min(1).max(8),
  scenario: z.enum(['success', 'failed', 'duplicate', 'invalid_signature']),
});

/** Plays the part of the payment gateway: signs an event and hands it to the real webhook route. */
export const POST = handler(async (request) => {
  requireLogin(request);
  const { providerId, scenario } = parse(schema, await readJson(request));

  const payment = await requestSubscription(providerId);
  const body = JSON.stringify({
    eventId: `evt_${randomUUID()}`,
    type: scenario === 'failed' ? 'payment.failed' : 'payment.success',
    paymentId: payment.paymentId,
    amountPaise: payment.amountPaise,
  });
  const secret = scenario === 'invalid_signature' ? 'not-the-real-secret' : requireEnv('PAYMENT_WEBHOOK_SECRET');
  const headers = { 'content-type': 'application/json', 'x-prowider-signature': signWebhook(body, secret) };

  // The duplicate scenario delivers the same event three times at once.
  const deliveries = await Promise.all(
    Array.from({ length: scenario === 'duplicate' ? 3 : 1 }, async () => {
      const response = await paymentWebhook(new Request(new URL('/api/webhook/payment-success', request.url), {
        method: 'POST', headers, body,
      }));
      return { status: response.status, body: await response.json() };
    }),
  );
  return Response.json({ paymentId: payment.paymentId, deliveries });
});
