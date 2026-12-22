import { z } from 'zod';
import { handler, readJson } from '@/lib/http';
import { requestSubscription } from '@/lib/payments';
import { parse } from '@/lib/validation';

const schema = z.object({ providerId: z.number().int().min(1).max(1_000_000) });

export const POST = handler(async (request) => {
  const { providerId } = parse(schema, await readJson(request));
  return Response.json(await requestSubscription(providerId), { status: 201 });
});
