// These tests run against a real PostgreSQL database and wipe it. See TEST_DATABASE_URL.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { after, before, beforeEach, test } from 'node:test';

if (!process.env.TEST_DATABASE_URL) throw new Error('Set TEST_DATABASE_URL to an empty database to run the tests');
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.PAYMENT_WEBHOOK_SECRET = 'test-secret';
process.env.SESSION_SECRET = 'test-session-secret';
process.env.TEST_TOOLS_PASSWORD = 'test-password';

import { POST as webhook } from '../app/api/webhook/payment-success/route';
import { logIn, requireLogin } from '../lib/auth';
import { closePool, query } from '../lib/db';
import { getDashboard, getProviders } from '../lib/dashboard';
import { HttpError } from '../lib/http';
import { createLead, retryPendingLeads } from '../lib/leads';
import { sendNotifications } from '../lib/notifications';
import { requestSubscription } from '../lib/payments';
import { signWebhook } from '../lib/signature';
import { randomMobile, resetTestData, runIntegrityChecks, testEnquiry } from '../lib/testTools';

before(async () => {
  await query(await readFile('db/schema.sql', 'utf8'));
  await query(await readFile('db/seed.sql', 'utf8'));
});
beforeEach(resetTestData);
after(closePool);

async function assertConsistent() {
  for (const check of await runIntegrityChecks()) assert.equal(check.problems, 0, check.name);
}
const quotaOf = async (id: number) => (await getProviders()).find((p) => p.id === id)!.remaining;
const send = (serviceIds: number[]) => Promise.all(serviceIds.map((id) => createLead(testEnquiry(id))));
const isDuplicate = (error: unknown) => error instanceof HttpError && error.code === 'duplicate_enquiry';

async function deliver(event: object, secret = 'test-secret', timestamp?: number) {
  const body = JSON.stringify(event);
  const response = await webhook(new Request('http://localhost/api/webhook/payment-success', {
    method: 'POST', body, headers: { 'x-prowider-signature': signWebhook(body, secret, timestamp) },
  }));
  return { status: response.status, body: await response.json() };
}
async function newEvent(providerId: number, type = 'payment.success') {
  const payment = await requestSubscription(providerId);
  return { eventId: `evt_${randomUUID()}`, type, paymentId: payment.paymentId, amountPaise: payment.amountPaise };
}

test('the same mobile can ask for different services but not the same one twice', async () => {
  await createLead(testEnquiry(1, '9999999999'));
  await createLead(testEnquiry(2, '9999999999'));
  await assert.rejects(createLead(testEnquiry(1, '9999999999')), isDuplicate);
});

test('20 simultaneous enquiries with one mobile save exactly one lead', async () => {
  const mobile = randomMobile();
  const results = await Promise.allSettled(Array.from({ length: 20 }, () => createLead(testEnquiry(1, mobile))));
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.ok(results.every((r) => r.status === 'fulfilled' || isDuplicate(r.reason)));
  await assertConsistent();
});

test('mandatory providers get every lead of their service', async () => {
  for (const [service, mandatory] of [[1, [1]], [2, [5]], [3, [1, 4]]] as const) {
    const lead = await createLead(testEnquiry(service));
    assert.equal(new Set(lead.providerIds).size, 3);
    for (const id of mandatory) assert.ok(lead.providerIds.includes(id));
  }
});

test('simultaneous leads are shared fairly between rotating providers', async () => {
  const leads = await send(Array(9).fill(1));
  for (const id of [2, 3, 4]) assert.equal(leads.filter((l) => l.providerIds.includes(id)).length, 6);

  await resetTestData();
  const service3 = await send(Array(6).fill(3));
  for (const id of [2, 3, 5, 6, 7, 8]) assert.equal(service3.filter((l) => l.providerIds.includes(id)).length, 1);
});

test('20 simultaneous leads for one service: 10 assigned, 10 pending, no quota exceeded', async () => {
  const leads = await send(Array(20).fill(1));
  assert.equal(leads.filter((l) => l.status === 'assigned').length, 10);
  assert.ok(leads.filter((l) => l.status === 'pending').every((l) => l.pendingReason!.includes('Provider 1')));
  assert.equal(await quotaOf(1), 0);
  await assertConsistent();
});

test('60 simultaneous leads across all services stay consistent without deadlocks', async () => {
  await send(Array.from({ length: 60 }, (_, i) => (i % 3) + 1));
  await assertConsistent();
});

test('an inactive provider gets no leads; an inactive mandatory provider makes the lead pending', async () => {
  await query('UPDATE providers SET is_active = false WHERE id = 2');
  assert.deepEqual((await createLead(testEnquiry(1))).providerIds, [1, 3, 4]);
  await query('UPDATE providers SET is_active = false WHERE id = 1');
  const lead = await createLead(testEnquiry(1));
  assert.equal(lead.status, 'pending');
  assert.match(lead.pendingReason!, /Provider 1 is inactive/);

  await query('UPDATE providers SET is_active = true');
  const retries = await Promise.all([retryPendingLeads(), retryPendingLeads()]);
  assert.equal(retries.flat().filter((l) => l.status === 'assigned').length, 1);
  await assertConsistent();
});

test('a new month starts a fresh quota', async () => {
  await query("UPDATE providers SET quota_used = 10, quota_reset_at = '2020-01-15' WHERE id IN (1, 2, 3)");
  assert.equal((await createLead(testEnquiry(1))).status, 'assigned');
  assert.equal(await quotaOf(1), 9);
  await assertConsistent();
});

test('the database itself refuses a partly assigned lead', async () => {
  const lead = await createLead(testEnquiry(1));
  await query('DELETE FROM notifications');
  await assert.rejects(query('DELETE FROM lead_assignments WHERE lead_id = $1 AND slot = 3', [lead.leadId]), /has 2 assignments/);
});

test('subscribing activates nothing until the webhook arrives', async () => {
  await send(Array(4).fill(1));
  const event = await newEvent(1);
  assert.equal(await quotaOf(1), 6);
  assert.equal((await deliver(event)).body.outcome, 'subscription_activated');
  assert.equal(await quotaOf(1), 10);
  await assertConsistent();
});

test('the same event delivered 5 times at once, then again later, resets the quota once', async () => {
  const event = await newEvent(1);
  const results = await Promise.all(Array.from({ length: 5 }, () => deliver(event)));
  assert.equal(results.filter((r) => !r.body.duplicate).length, 1);
  await createLead(testEnquiry(1));
  assert.equal((await deliver(event)).body.duplicate, true);
  // A different event about the same payment must not reset the quota either.
  assert.equal((await deliver({ ...event, eventId: 'evt_other' })).body.outcome, 'ignored_already_settled');
  assert.equal(await quotaOf(1), 9);
});

test('bad signatures, old webhooks and wrong amounts are refused', async () => {
  const event = await newEvent(1);
  assert.equal((await deliver(event, 'wrong-secret')).status, 401);
  assert.equal((await deliver(event, 'test-secret', Math.floor(Date.now() / 1000) - 600)).status, 401);
  assert.equal((await deliver({ ...event, amountPaise: 1 })).status, 422);
  assert.equal((await deliver({ ...event, paymentId: randomUUID() })).status, 404);
  assert.equal((await getProviders())[0].subscriptionStatus, 'none');
});

test('a failed payment activates nothing and leaves the quota alone', async () => {
  await createLead(testEnquiry(1));
  assert.equal((await deliver(await newEvent(1, 'payment.failed'))).body.outcome, 'payment_failed');
  const [provider] = await getProviders();
  assert.equal(provider.subscriptionStatus, 'none');
  assert.equal(provider.remaining, 9);
});

test('failed emails keep the lead, and retrying twice at once sends each email once', async () => {
  await query('UPDATE app_settings SET fail_notifications = true');
  const lead = await createLead(testEnquiry(1));
  assert.deepEqual(await sendNotifications([lead.leadId]), { sent: 0, failed: 3 });
  await query('UPDATE app_settings SET fail_notifications = false');
  const [first, second] = await Promise.all([sendNotifications(), sendNotifications()]);
  assert.equal(first.sent + second.sent, 3);
  const [{ total }] = await query<{ total: number }>('SELECT count(*)::int AS total FROM lead_assignments');
  assert.equal(total, 3);
});

test('the dashboard searches, filters and pages', async () => {
  for (let i = 0; i < 7; i++) await createLead(testEnquiry(1));
  await createLead({ ...testEnquiry(3), customerName: '100% Zara_' });
  const get = async (filters: object) =>
    (await getDashboard({ search: '', serviceId: null, pages: {}, ...filters }))[0];
  assert.equal((await get({})).matching, 8);
  assert.equal((await get({})).leads.length, 5);
  assert.equal((await get({ pages: { 1: 2 } })).leads.length, 3);
  assert.equal((await get({ pages: { 1: 99 } })).page, 2);
  assert.equal((await get({ serviceId: 3 })).matching, 1);
  assert.equal((await get({ search: '100% zara_' })).matching, 1);
  assert.equal((await get({ search: 'nobody' })).totalLeads, 8);
});

test('subscribing while webhooks arrive never fails or resets twice', async () => {
  await Promise.all(Array.from({ length: 15 }, async (_, i) => {
    const event = await newEvent((i % 3) + 1);
    const { status } = await deliver(event);
    assert.equal(status, 200);
  }));
  const [{ settled }] = await query<{ settled: number }>(
    `SELECT count(*)::int AS settled FROM payments p
      WHERE status = 'success'
        AND (SELECT count(*) FROM payment_events e WHERE e.payment_id = p.id AND e.outcome = 'subscription_activated') <> 1`,
  );
  assert.equal(settled, 0);
});

test('the test tools need a valid login cookie', async () => {
  const request = (cookie?: string) => new Request('http://localhost', { headers: cookie ? { cookie } : {} });
  assert.throws(() => requireLogin(request()), HttpError);
  assert.throws(() => requireLogin(request(`prowider_test_tools=9999999999.${'0'.repeat(64)}`)), HttpError);
  requireLogin(request((await logIn('test-password', '10.0.0.1')).split(';')[0]));
});

test('ten wrong passwords lock that address out, but not others', async () => {
  await query('DELETE FROM login_failures');
  const statusOf = (password: string, ip: string) => logIn(password, ip).then(() => 200, (e: HttpError) => e.status);
  for (let i = 0; i < 10; i++) assert.equal(await statusOf('wrong', '10.0.0.2'), 401);
  assert.equal(await statusOf('test-password', '10.0.0.2'), 429);
  assert.equal(await statusOf('test-password', '10.0.0.3'), 200);
});
