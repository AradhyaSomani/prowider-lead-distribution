import { query } from './db';
import { HttpError } from './http';
import { hmac, requireEnv, safeEqual } from './signature';

// Login for /test-tools: one shared password and a signed, HttpOnly cookie.

const COOKIE = 'prowider_test_tools';
const SESSION_SECONDS = 8 * 60 * 60;
const MAX_FAILURES = 10; // per address, in 15 minutes

/** Checks the password and returns the Set-Cookie value for a new session. */
export async function logIn(password: string, ip: string): Promise<string> {
  const [{ failures }] = await query<{ failures: number }>(
    "SELECT count(*)::int AS failures FROM login_failures WHERE ip = $1 AND failed_at > now() - interval '15 minutes'",
    [ip],
  );
  if (failures >= MAX_FAILURES) {
    throw new HttpError(429, 'too_many_attempts', 'Too many wrong passwords. Try again in 15 minutes.');
  }

  const key = requireEnv('SESSION_SECRET');
  // Hashing first gives both sides the same length, so the comparison reveals nothing.
  if (!safeEqual(hmac(key, password), hmac(key, requireEnv('TEST_TOOLS_PASSWORD')))) {
    await query('INSERT INTO login_failures (ip) VALUES ($1)', [ip]);
    throw new HttpError(401, 'wrong_password', 'That password is not correct.');
  }
  await query("DELETE FROM login_failures WHERE ip = $1 OR failed_at < now() - interval '1 day'", [ip]);

  const expires = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
  return cookie(`${expires}.${hmac(key, `session.${expires}`)}`, SESSION_SECONDS);
}

export const loggedOutCookie = () => cookie('', 0);

function cookie(value: string, maxAge: number) {
  const secure = process.env.VERCEL ? '; Secure' : '';
  return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`;
}

/** Every test-tools route calls this first. */
export function requireLogin(request: Request) {
  const token = request.headers.get('cookie')?.match(new RegExp(`(?:^|; )${COOKIE}=(\\d+)\\.([0-9a-f]+)`));
  const valid = token
    && Number(token[1]) > Date.now() / 1000
    && safeEqual(token[2], hmac(requireEnv('SESSION_SECRET'), `session.${token[1]}`));
  if (!valid) throw new HttpError(401, 'login_required', 'Log in to use the test tools.');
}
