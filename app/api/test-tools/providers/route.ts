import { z } from 'zod';
import { requireLogin } from '@/lib/auth';
import { query } from '@/lib/db';
import { handler, readJson } from '@/lib/http';
import { parse } from '@/lib/validation';

const schema = z.object({ providerId: z.number().int().min(1).max(8), isActive: z.boolean() });

export const POST = handler(async (request) => {
  requireLogin(request);
  const { providerId, isActive } = parse(schema, await readJson(request));
  await query('UPDATE providers SET is_active = $2 WHERE id = $1', [providerId, isActive]);
  return Response.json({ providerId, isActive });
});
