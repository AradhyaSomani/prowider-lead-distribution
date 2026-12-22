import { z } from 'zod';
import { requireLogin } from '@/lib/auth';
import { handler, HttpError, readJson } from '@/lib/http';
import { createLead } from '@/lib/leads';
import { sendNotifications } from '@/lib/notifications';
import { randomMobile, runIntegrityChecks, testEnquiry } from '@/lib/testTools';
import { parse } from '@/lib/validation';

export const maxDuration = 60;

const schema = z.object({
  count: z.number().int().min(1).max(20),
  // 0 mixes the three services.
  serviceId: z.number().int().min(0).max(3),
  // Sends every enquiry with the same mobile number, to test the duplicate rule.
  sameMobile: z.boolean().default(false),
});

export const POST = handler(async (request) => {
  requireLogin(request);
  const { count, serviceId, sameMobile } = parse(schema, await readJson(request));
  const mobile = sameMobile ? randomMobile() : undefined;

  // All enquiries start together, each in its own transaction, exactly like separate customers.
  const settled = await Promise.allSettled(
    Array.from({ length: count }, (_, i) => createLead(testEnquiry(serviceId || (i % 3) + 1, mobile))),
  );
  const leads = settled.filter((r) => r.status === 'fulfilled').map((r) => r.value);
  const rejected = settled.filter((r) => r.status === 'rejected').map((r) => r.reason);
  const isDuplicate = (error: unknown) => error instanceof HttpError && error.code === 'duplicate_enquiry';
  const errors = rejected.filter((error) => !isDuplicate(error));
  errors.forEach((error) => console.error(error));

  const assigned = leads.filter((lead) => lead.status === 'assigned');
  const notifications = assigned.length > 0
    ? await sendNotifications(assigned.map((lead) => lead.leadId))
    : { sent: 0, failed: 0 };

  return Response.json({
    requested: count,
    assigned: assigned.length,
    pending: leads.length - assigned.length,
    duplicatesRejected: rejected.length - errors.length,
    errors: errors.length,
    notifications,
    leads: leads.sort((a, b) => a.leadId - b.leadId),
    checks: await runIntegrityChecks(),
  });
});
