import { after } from 'next/server';
import { handler, readJson } from '@/lib/http';
import { createLead } from '@/lib/leads';
import { sendNotifications } from '@/lib/notifications';
import { enquirySchema, parse } from '@/lib/validation';

export const POST = handler(async (request) => {
  const lead = await createLead(parse(enquirySchema, await readJson(request)));
  // The lead is already saved. Email problems are recorded and never reach the customer.
  if (lead.status === 'assigned') after(() => sendNotifications([lead.leadId]));
  return Response.json(lead, { status: 201 });
});
