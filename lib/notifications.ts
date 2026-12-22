import { query } from './db';

type Email = { id: number; to: string; subject: string };

/** Stand-in for a real email service. Replace the body of this function to send real email. */
async function deliverEmail(email: Email, forceFailure: boolean) {
  if (forceFailure) throw new Error('Email server did not respond (simulated)');
  console.log(`Email to ${email.to}: ${email.subject}`);
}

/**
 * Sends unsent notifications, for the given leads or for all of them.
 * It never touches leads or assignments, so a retry cannot assign a lead again.
 */
export async function sendNotifications(leadIds: number[] | null = null) {
  // Claiming a row in one UPDATE means two retries at once cannot send the same email.
  // A row stuck in "sending" for a minute belongs to a crashed process and is claimed again.
  const emails = await query<Email>(
    `UPDATE notifications n
        SET status = 'sending', attempts = attempts + 1, updated_at = now()
       FROM lead_assignments a
       JOIN providers p ON p.id = a.provider_id
       JOIN leads l ON l.id = a.lead_id
      WHERE a.id = n.assignment_id
        AND (n.status IN ('pending', 'failed')
             OR (n.status = 'sending' AND n.updated_at < now() - interval '1 minute'))
        AND ($1::int[] IS NULL OR a.lead_id = ANY($1))
      RETURNING n.id, p.email AS "to", 'New lead #' || l.id || ' from ' || l.city AS subject`,
    [leadIds],
  );
  if (emails.length === 0) return { sent: 0, failed: 0 };

  const [settings] = await query<{ fail_notifications: boolean }>('SELECT fail_notifications FROM app_settings');
  const sent: number[] = [];
  const failed: number[] = [];
  const errors: string[] = [];
  await Promise.all(emails.map(async (email) => {
    try {
      await deliverEmail(email, settings.fail_notifications);
      sent.push(email.id);
    } catch (error) {
      failed.push(email.id);
      errors.push(error instanceof Error ? error.message : String(error));
    }
  }));

  await query(
    `UPDATE notifications SET status = 'sent', last_error = NULL, updated_at = now() WHERE id = ANY($1::int[])`,
    [sent],
  );
  await query(
    `UPDATE notifications n SET status = 'failed', last_error = f.error, updated_at = now()
       FROM unnest($1::int[], $2::text[]) AS f(id, error) WHERE n.id = f.id`,
    [failed, errors],
  );
  return { sent: sent.length, failed: failed.length };
}
