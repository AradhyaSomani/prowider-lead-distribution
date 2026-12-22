import { z } from 'zod';
import { requireLogin } from '@/lib/auth';
import { query } from '@/lib/db';
import { handler, readJson } from '@/lib/http';
import { parse } from '@/lib/validation';

const schema = z.object({ failNotifications: z.boolean() });

export const POST = handler(async (request) => {
  requireLogin(request);
  const { failNotifications } = parse(schema, await readJson(request));
  await query('UPDATE app_settings SET fail_notifications = $1', [failNotifications]);
  return Response.json({ failNotifications });
});
