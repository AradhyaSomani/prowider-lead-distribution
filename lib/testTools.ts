import { randomInt } from 'node:crypto';
import { query, transaction } from './db';
import { getProviders } from './dashboard';
import type { Enquiry } from './validation';

const NAMES = ['Asha Nair', 'Rohan Mehta', 'Priya Iyer', 'Karan Singh', 'Meera Das', 'Imran Shaikh'];
const CITIES = ['Chennai', 'Pune', 'Kochi', 'Jaipur', 'Kolkata', 'Bengaluru'];

export function randomMobile(): string {
  return `9${String(randomInt(1_000_000_000)).padStart(9, '0')}`;
}

export function testEnquiry(serviceId: number, mobile = randomMobile()): Enquiry {
  return {
    customerName: NAMES[randomInt(NAMES.length)],
    mobile,
    city: CITIES[randomInt(CITIES.length)],
    serviceId,
    description: `Test enquiry for Service ${serviceId}, created from the test tools.`,
  };
}

/** Clears leads and payments and restores all quotas. Rules and providers stay. */
export async function resetTestData() {
  await transaction(async (tx) => {
    await tx.query('TRUNCATE notifications, lead_assignments, leads, payment_events, payments RESTART IDENTITY');
    await tx.query(
      `UPDATE providers SET is_active = true, monthly_quota = 10, quota_used = 0, subscription_status = 'none',
              subscribed_at = NULL, quota_reset_at = clock_timestamp()`,
    );
    await tx.query('UPDATE services SET rotation_cursor = 0');
    await tx.query('UPDATE app_settings SET fail_notifications = false');
  });
}

// ---------- What the page shows ----------

export type Check = { name: string; problems: number };

/** Looks for broken rules directly in the database. Every count should be 0. */
export async function runIntegrityChecks(): Promise<Check[]> {
  return query<Check>(
    `SELECT 'Same mobile and service saved twice' AS name, count(*)::int AS problems
       FROM (SELECT 1 FROM leads GROUP BY mobile, service_id HAVING count(*) > 1) x
     UNION ALL
     SELECT 'Same lead given to a provider twice', count(*)::int
       FROM (SELECT 1 FROM lead_assignments GROUP BY lead_id, provider_id HAVING count(*) > 1) x
     UNION ALL
     SELECT 'Assigned lead without exactly 3 providers, or pending lead with any', count(*)::int
       FROM leads l
      WHERE (SELECT count(*) FROM lead_assignments a WHERE a.lead_id = l.id) <> CASE l.status WHEN 'assigned' THEN 3 ELSE 0 END
     UNION ALL
     SELECT 'Assigned lead missing a mandatory provider', count(*)::int
       FROM leads l JOIN allocation_rules r ON r.service_id = l.service_id AND r.kind = 'mandatory'
      WHERE l.status = 'assigned'
        AND NOT EXISTS (SELECT 1 FROM lead_assignments a WHERE a.lead_id = l.id AND a.provider_id = r.provider_id)
     UNION ALL
     SELECT 'Provider over its monthly quota', count(*)::int FROM providers WHERE quota_used > monthly_quota
     UNION ALL
     SELECT 'Quota count that does not match the leads received', count(*)::int
       FROM providers p
      WHERE p.quota_used <> (SELECT count(*) FROM lead_assignments a
                              WHERE a.provider_id = p.id AND a.assigned_at >= p.quota_reset_at)`,
  );
}

export async function getTestState() {
  const [providers, pendingLeads, unsent, events, settings, checks] = await Promise.all([
    getProviders(),
    query<{ id: number; service: string; reason: string; createdAt: string }>(
      `SELECT l.id, s.name AS service, l.pending_reason AS reason, l.created_at AS "createdAt"
         FROM leads l JOIN services s ON s.id = l.service_id
        WHERE l.status = 'pending' ORDER BY l.id LIMIT 100`,
    ),
    query<{ id: number; leadId: number; provider: string; status: string; attempts: number; error: string | null }>(
      `SELECT n.id, a.lead_id AS "leadId", p.name AS provider, n.status, n.attempts, n.last_error AS error
         FROM notifications n JOIN lead_assignments a ON a.id = n.assignment_id JOIN providers p ON p.id = a.provider_id
        WHERE n.status <> 'sent' ORDER BY n.id LIMIT 100`,
    ),
    query<{ eventId: string; provider: string; type: string; outcome: string; duplicates: number; receivedAt: string }>(
      `SELECT e.event_id AS "eventId", p.name AS provider, e.type, e.outcome, e.duplicate_count AS duplicates,
              e.received_at AS "receivedAt"
         FROM payment_events e JOIN payments y ON y.id = e.payment_id JOIN providers p ON p.id = y.provider_id
        ORDER BY e.received_at DESC LIMIT 20`,
    ),
    query<{ fail_notifications: boolean }>('SELECT fail_notifications FROM app_settings'),
    runIntegrityChecks(),
  ]);
  return { providers, pendingLeads, unsent, events, failNotifications: settings[0].fail_notifications, checks };
}

export type TestState = Awaited<ReturnType<typeof getTestState>>;
