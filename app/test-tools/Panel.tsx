'use client';
import { useState } from 'react';
import { DataTable } from '@/components/DataTable';
import { QuotaMeter } from '@/components/QuotaMeter';
import { api, type ApiError } from '@/lib/client';
import type { LeadResult } from '@/lib/leads';
import type { Check, TestState } from '@/lib/testTools';

type Result = { id: number; time: string; title: string; good: boolean; lines: string[]; leads?: LeadResult[] };

type LeadsResponse = {
  requested: number; assigned: number; pending: number; duplicatesRejected: number; errors: number;
  notifications: { sent: number; failed: number }; leads: LeadResult[]; checks: Check[];
};
type PaymentResponse = {
  deliveries: { status: number; body: { duplicate?: boolean; outcome?: string; error?: { message: string } } }[];
};

const OUTCOMES: Record<string, string> = {
  subscription_activated: 'subscription activated, quota reset to 10',
  payment_failed: 'payment marked as failed, subscription and quota unchanged',
  ignored_already_settled: 'ignored, this payment was already settled',
};

const brokenRules = (checks: Check[]) => checks.filter((check) => check.problems > 0);

export function Panel({ state, refresh }: { state: TestState; refresh: () => Promise<void> }) {
  const [serviceId, setServiceId] = useState(0);
  const [providerId, setProviderId] = useState(1);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<Result[]>([]);

  /** Runs one operation, then adds its result to the top of the list. */
  async function run(title: string, work: () => Promise<Pick<Result, 'good' | 'lines' | 'leads'>>) {
    setBusy(true);
    let outcome: Pick<Result, 'good' | 'lines' | 'leads'>;
    try {
      outcome = await work();
    } catch (error) {
      outcome = { good: false, lines: [(error as ApiError).message] };
    }
    setResults((current) => [{ id: Date.now(), time: new Date().toLocaleTimeString('en-IN'), title, ...outcome }, ...current].slice(0, 10));
    await refresh();
    setBusy(false);
  }

  const generate = (title: string, count: number, sameMobile = false) => run(title, async () => {
    const r = await api<LeadsResponse>('/api/test-tools/leads', { count, serviceId: sameMobile ? serviceId || 1 : serviceId, sameMobile });
    const broken = brokenRules(r.checks);
    const lines = [`${r.requested} sent: ${r.assigned} assigned, ${r.pending} pending, ${r.duplicatesRejected} rejected as duplicates, ${r.errors} errors.`];
    if (r.assigned > 0) lines.push(`Emails: ${r.notifications.sent} sent, ${r.notifications.failed} failed.`);
    lines.push(broken.length === 0 ? 'All database checks passed.' : `Broken: ${broken.map((c) => c.name).join('; ')}`);
    return { good: r.errors === 0 && broken.length === 0, lines, leads: r.leads };
  });

  const pay = (title: string, scenario: string) => run(`${title}, Provider ${providerId}`, async () => {
    const { deliveries } = await api<PaymentResponse>('/api/test-tools/payments', { providerId, scenario });
    const lines = deliveries.map(({ status, body }, i) => {
      const text = body.error ? `rejected. ${body.error.message}`
        : body.duplicate ? 'duplicate, ignored. Quota not reset again.'
        : `processed: ${OUTCOMES[body.outcome!] ?? body.outcome}.`;
      return `${deliveries.length > 1 ? `Delivery ${i + 1}: ` : ''}HTTP ${status}, ${text}`;
    });
    const expected = scenario === 'invalid_signature' ? deliveries[0].status === 401
      : deliveries.every((d) => d.status === 200) && deliveries.filter((d) => !d.body.duplicate).length === 1;
    return { good: expected, lines };
  });

  const retryAllocations = () => run('Retry pending leads', async () => {
    const r = await api<{ assigned: number; stillPending: number }>('/api/test-tools/retry', { target: 'allocations' });
    return { good: true, lines: [`${r.assigned} assigned, ${r.stillPending} still pending.`] };
  });

  const retryEmails = () => run('Retry emails', async () => {
    const r = await api<{ sent: number; failed: number }>('/api/test-tools/retry', { target: 'notifications' });
    return { good: r.failed === 0, lines: [`${r.sent} sent, ${r.failed} failed. No lead was assigned again.`] };
  });

  const setFailing = (failNotifications: boolean) =>
    run(failNotifications ? 'Make emails fail' : 'Let emails work', async () => {
      await api('/api/test-tools/settings', { failNotifications });
      return { good: true, lines: [failNotifications ? 'Emails to providers will now fail. Leads are still saved.' : 'Emails to providers will now be sent.'] };
    });

  const setActive = (id: number, isActive: boolean) =>
    run(`Provider ${id} ${isActive ? 'activated' : 'deactivated'}`, async () => {
      await api('/api/test-tools/providers', { providerId: id, isActive });
      return { good: true, lines: [isActive ? 'It can receive leads again.' : 'It will not receive new leads.'] };
    });

  const reset = () => {
    if (!window.confirm('Delete all leads, payments and payment history, and restore every quota to 10?')) return;
    run('Reset test data', async () => {
      await api('/api/test-tools/reset', {});
      return { good: true, lines: ['Leads and payments deleted. All quotas are back to 10.'] };
    });
  };

  const logOut = async () => {
    await api('/api/test-tools/session', undefined, 'DELETE');
    await refresh();
  };

  return (
    <>
      <div className="page-head">
        <h1>Test tools</h1>
        <div className="buttons">
          <button type="button" className="plain" disabled={busy} onClick={reset}>Reset test data</button>
          <button type="button" className="plain" onClick={logOut}>Log out</button>
        </div>
      </div>

      <div className="tools">
        <div>
          <fieldset disabled={busy}>
            <legend>Leads</legend>
            <label className="inline">
              Service
              <select value={serviceId} onChange={(event) => setServiceId(Number(event.target.value))}>
                <option value={0}>All three, mixed</option>
                {[1, 2, 3].map((id) => <option key={id} value={id}>Service {id}</option>)}
              </select>
            </label>
            <div className="buttons">
              <button type="button" onClick={() => generate('1 lead', 1)}>Generate 1 lead</button>
              <button type="button" onClick={() => generate('10 leads at once', 10)}>10 at once</button>
              <button type="button" onClick={() => generate('20 leads at once', 20)}>20 at once</button>
              <button type="button" className="plain" onClick={() => generate(`Same number 10 times, Service ${serviceId || 1}`, 10, true)}>
                Same number 10 times
              </button>
            </div>
            <p className="hint">A lead stays pending when a mandatory provider has used all 10 of its leads.</p>
          </fieldset>

          <fieldset disabled={busy}>
            <legend>Payment webhook</legend>
            <label className="inline">
              Provider
              <select value={providerId} onChange={(event) => setProviderId(Number(event.target.value))}>
                {state.providers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
            <div className="buttons">
              <button type="button" className="plain" onClick={() => pay('Successful payment', 'success')}>Successful payment</button>
              <button type="button" className="plain" onClick={() => pay('Failed payment', 'failed')}>Failed payment</button>
              <button type="button" className="plain" onClick={() => pay('Duplicate webhook', 'duplicate')}>Duplicate webhook (3 times)</button>
              <button type="button" className="plain" onClick={() => pay('Invalid signature', 'invalid_signature')}>Invalid signature</button>
            </div>
          </fieldset>

          <fieldset disabled={busy}>
            <legend>Email notifications</legend>
            <label className="choice">
              <input type="checkbox" checked={state.failNotifications} onChange={(event) => setFailing(event.target.checked)} />
              {' '}Make emails fail
            </label>
            <p className="hint">Tick this, generate a lead, untick it, then retry under Unsent emails.</p>
          </fieldset>
        </div>

        <section className="results" aria-live="polite">
          <h2>Results</h2>
          {busy && <p>Running…</p>}
          {!busy && results.length === 0 && <p className="empty">Nothing run yet.</p>}
          {results.map((result) => (
            <article key={result.id}>
              <h3>{result.title} <span className={result.good ? 'ok' : 'warn'}>{result.good ? 'OK' : 'Failed'}</span> <time>{result.time}</time></h3>
              {result.lines.map((line, i) => <p key={i}>{line}</p>)}
              {result.leads && result.leads.length > 0 && (
                <details>
                  <summary>Which providers got each lead</summary>
                  <ul>
                    {result.leads.map((lead) => (
                      <li key={lead.leadId}>
                        Lead {lead.leadId}, Service {lead.serviceId}: {lead.status === 'assigned'
                          ? `Providers ${lead.providerIds.join(', ')}` : `pending. ${lead.pendingReason}`}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </article>
          ))}
        </section>
      </div>

      <section className="block">
        <h2>Provider quotas</h2>
        <DataTable
          head={['Provider', 'Services', 'Quota this month', 'Total received', 'Subscription', 'Active']}
          empty=""
          rows={state.providers.map((p) => ({
            key: p.id,
            cells: [
              p.name,
              p.services.join(', '),
              <QuotaMeter key="quota" quota={p.monthlyQuota} remaining={p.remaining} />,
              p.totalLeads,
              `${p.subscriptionStatus === 'active' ? 'Active' : 'None'}${p.paymentPending ? ', payment pending' : ''}`,
              <input key="active" type="checkbox" aria-label={`${p.name} is active`} checked={p.isActive} disabled={busy}
                onChange={(event) => setActive(p.id, event.target.checked)} />,
            ],
          }))}
        />
      </section>

      <section className="block">
        <div className="block-head">
          <h2>Pending leads ({state.pendingLeads.length})</h2>
          <button type="button" className="plain" disabled={busy || state.pendingLeads.length === 0} onClick={retryAllocations}>Retry pending leads</button>
        </div>
        <DataTable head={['Lead', 'Service', 'Reason']} empty="No pending leads."
          rows={state.pendingLeads.map((lead) => ({ key: lead.id, cells: [lead.id, lead.service, lead.reason] }))} />
      </section>

      <section className="block">
        <div className="block-head">
          <h2>Unsent emails ({state.unsent.length})</h2>
          <button type="button" className="plain" disabled={busy || state.unsent.length === 0} onClick={retryEmails}>Retry emails</button>
        </div>
        <DataTable head={['Lead', 'Provider', 'Status', 'Attempts', 'Error']} empty="No unsent emails."
          rows={state.unsent.map((n) => ({ key: n.id, cells: [n.leadId, n.provider, n.status, n.attempts, n.error] }))} />
      </section>

      <section className="block">
        <h2>Payment events</h2>
        <DataTable head={['Provider', 'Event', 'Result', 'Duplicates ignored', 'Event ID']} empty="No payment events."
          rows={state.events.map((e) => ({
            key: e.eventId,
            cells: [e.provider, e.type, OUTCOMES[e.outcome] ?? e.outcome, e.duplicates, e.eventId],
          }))} />
      </section>

      <section className="block">
        <h2>Database checks</h2>
        <DataTable head={['Problem', 'Found']} empty=""
          rows={state.checks.map((c) => ({ key: c.name, cells: [c.name, <span key="count" className={c.problems ? 'warn' : undefined}>{c.problems}</span>] }))} />
      </section>
    </>
  );
}
