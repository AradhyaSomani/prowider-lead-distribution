import type { PoolClient } from 'pg';
import { query, transaction } from './db';
import { HttpError } from './http';
import { selectProviders, type Candidate } from './allocation';
import type { Enquiry } from './validation';

export type LeadResult = {
  leadId: number;
  serviceId: number;
  status: 'assigned' | 'pending';
  providerIds: number[];
  pendingReason: string | null;
};

/**
 * Leads for the same service go through one at a time, which keeps the rotation fair.
 * Every transaction takes locks in the same order (service, lead, then providers by id),
 * so two transactions cannot deadlock.
 */
async function lockService(tx: PoolClient, serviceId: number): Promise<number> {
  const { rows } = await tx.query<{ rotation_cursor: number }>(
    'SELECT rotation_cursor FROM services WHERE id = $1 FOR NO KEY UPDATE',
    [serviceId],
  );
  if (!rows[0]) throw new HttpError(400, 'unknown_service', 'This service does not exist.');
  return rows[0].rotation_cursor;
}

/** Assigns a pending lead to three providers, or records why it could not. */
async function allocate(tx: PoolClient, leadId: number, serviceId: number, cursor: number): Promise<LeadResult> {
  // The provider rows stay locked until commit, so nobody else can use up their quota meanwhile.
  const { rows: candidates } = await tx.query<Candidate>(
    `SELECT p.id, p.name, p.is_active AS "isActive", r.kind, r.position,
            p.monthly_quota - CASE WHEN p.quota_reset_at < quota_month_start() THEN 0 ELSE p.quota_used END AS remaining
       FROM allocation_rules r JOIN providers p ON p.id = r.provider_id
      WHERE r.service_id = $1
      ORDER BY p.id
        FOR NO KEY UPDATE OF p`,
    [serviceId],
  );

  const selection = selectProviders(candidates, cursor);
  if (!selection.ok) {
    await tx.query('UPDATE leads SET pending_reason = $2 WHERE id = $1', [leadId, selection.reason]);
    return { leadId, serviceId, status: 'pending', providerIds: [], pendingReason: selection.reason };
  }

  // One statement, so the locks are held for a single round trip to the database.
  await tx.query(
    `WITH quota AS (
       UPDATE providers
          SET quota_used = CASE WHEN quota_reset_at < quota_month_start() THEN 0 ELSE quota_used END + 1,
              quota_reset_at = GREATEST(quota_reset_at, quota_month_start())
        WHERE id = ANY($3::int[])
     ), rotation AS (
       UPDATE services SET rotation_cursor = $4 WHERE id = $2
     ), assigned AS (
       INSERT INTO lead_assignments (lead_id, provider_id, slot)
       SELECT $1, provider_id, slot FROM unnest($3::int[]) WITH ORDINALITY AS picked(provider_id, slot)
       RETURNING id
     ), emails AS (
       INSERT INTO notifications (assignment_id) SELECT id FROM assigned
     )
     UPDATE leads SET status = 'assigned', pending_reason = NULL WHERE id = $1`,
    [leadId, serviceId, selection.providerIds, selection.cursor],
  );
  return { leadId, serviceId, status: 'assigned', providerIds: selection.providerIds, pendingReason: null };
}

/** Saves an enquiry and distributes it in a single transaction. */
export async function createLead(enquiry: Enquiry): Promise<LeadResult> {
  return transaction(async (tx) => {
    const cursor = await lockService(tx, enquiry.serviceId);
    const { rows } = await tx.query<{ id: number }>(
      `INSERT INTO leads (customer_name, mobile, city, service_id, description)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT ON CONSTRAINT one_enquiry_per_mobile_and_service DO NOTHING
       RETURNING id`,
      [enquiry.customerName, enquiry.mobile, enquiry.city, enquiry.serviceId, enquiry.description],
    );
    if (!rows[0]) {
      throw new HttpError(
        409,
        'duplicate_enquiry',
        `This mobile number already has an enquiry for Service ${enquiry.serviceId}. You can still ask for a different service.`,
      );
    }
    return allocate(tx, rows[0].id, enquiry.serviceId, cursor);
  });
}

/** Tries pending leads again, oldest first. Each lead gets its own transaction. */
export async function retryPendingLeads(): Promise<LeadResult[]> {
  const pending = await query<{ id: number; service_id: number }>(
    "SELECT id, service_id FROM leads WHERE status = 'pending' ORDER BY id LIMIT 100",
  );
  const results: LeadResult[] = [];
  for (const lead of pending) {
    const result = await transaction(async (tx) => {
      const cursor = await lockService(tx, lead.service_id);
      // Another retry may have assigned it since we listed it.
      const { rowCount } = await tx.query(
        "SELECT 1 FROM leads WHERE id = $1 AND status = 'pending' FOR NO KEY UPDATE",
        [lead.id],
      );
      return rowCount ? allocate(tx, lead.id, lead.service_id, cursor) : null;
    });
    if (result) results.push(result);
  }
  return results;
}
