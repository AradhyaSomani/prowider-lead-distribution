import { handler, HttpError } from '@/lib/http';
import { paymentEventSchema, processPaymentEvent } from '@/lib/payments';
import { isValidWebhook, requireEnv } from '@/lib/signature';
import { parse } from '@/lib/validation';

export const POST = handler(async (request) => {
  // The signature covers the exact bytes sent, so check the raw text before parsing it.
  const body = await request.text();
  if (!isValidWebhook(body, request.headers.get('x-prowider-signature'), requireEnv('PAYMENT_WEBHOOK_SECRET'))) {
    throw new HttpError(401, 'invalid_signature', 'The webhook signature is missing, wrong or too old.');
  }

  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    throw new HttpError(400, 'invalid_json', 'The request body must be valid JSON.');
  }
  // Duplicates also get a 200: gateways keep resending anything that is not a 2xx.
  return Response.json({ received: true, ...(await processPaymentEvent(parse(paymentEventSchema, json))) });
});
