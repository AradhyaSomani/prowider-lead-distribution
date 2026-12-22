import { requireLogin } from '@/lib/auth';
import { handler } from '@/lib/http';
import { resetTestData } from '@/lib/testTools';

export const POST = handler(async (request) => {
  requireLogin(request);
  await resetTestData();
  return Response.json({ ok: true });
});
