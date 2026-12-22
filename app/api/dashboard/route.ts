import { getDashboard } from '@/lib/dashboard';
import { handler } from '@/lib/http';

// GET /api/dashboard?search=asha&service=1&pages=1:2,4:3   (provider 1 on page 2, provider 4 on page 3)
export const GET = handler(async (request) => {
  const params = new URL(request.url).searchParams;
  const service = Number(params.get('service'));
  const pages: Record<number, number> = {};
  for (const match of (params.get('pages') ?? '').matchAll(/([1-8]):([1-9]\d{0,5})/g)) {
    pages[Number(match[1])] = Number(match[2]);
  }
  const providers = await getDashboard({
    search: (params.get('search') ?? '').replaceAll('\0', '').trim().slice(0, 100),
    serviceId: [1, 2, 3].includes(service) ? service : null,
    pages,
  });
  return Response.json({ providers }, { headers: { 'Cache-Control': 'no-store' } });
});
