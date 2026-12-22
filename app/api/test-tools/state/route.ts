import { requireLogin } from '@/lib/auth';
import { handler } from '@/lib/http';
import { getTestState } from '@/lib/testTools';

export const GET = handler(async (request) => {
  requireLogin(request);
  return Response.json(await getTestState(), { headers: { 'Cache-Control': 'no-store' } });
});
