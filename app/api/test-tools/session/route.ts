import { z } from 'zod';
import { loggedOutCookie, logIn } from '@/lib/auth';
import { handler, readJson } from '@/lib/http';
import { parse } from '@/lib/validation';

const schema = z.object({ password: z.string().max(200) });

export const POST = handler(async (request) => {
  const { password } = parse(schema, await readJson(request));
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'unknown';
  return Response.json({ ok: true }, { headers: { 'Set-Cookie': await logIn(password, ip) } });
});

export const DELETE = handler(async () =>
  Response.json({ ok: true }, { headers: { 'Set-Cookie': loggedOutCookie() } }));
