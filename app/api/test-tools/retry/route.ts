import { z } from 'zod';
import { requireLogin } from '@/lib/auth';
import { handler, readJson } from '@/lib/http';
import { retryPendingLeads } from '@/lib/leads';
import { sendNotifications } from '@/lib/notifications';
import { parse } from '@/lib/validation';

export const maxDuration = 60;

const schema = z.object({ target: z.enum(['allocations', 'notifications']) });

export const POST = handler(async (request) => {
  requireLogin(request);
  const { target } = parse(schema, await readJson(request));
  if (target === 'notifications') return Response.json(await sendNotifications());

  const results = await retryPendingLeads();
  const assigned = results.filter((lead) => lead.status === 'assigned').map((lead) => lead.leadId);
  if (assigned.length > 0) await sendNotifications(assigned);
  return Response.json({ assigned: assigned.length, stillPending: results.length - assigned.length });
});
