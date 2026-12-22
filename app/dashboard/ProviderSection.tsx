'use client';
import { useEffect, useRef, useState } from 'react';
import { DataTable } from '@/components/DataTable';
import { QuotaMeter } from '@/components/QuotaMeter';
import { api, type ApiError } from '@/lib/client';
import type { ProviderSection as Section } from '@/lib/dashboard';

const dateFormat = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });

type Props = { provider: Section; filtered: boolean; onPage: (page: number) => void; onChanged: () => void };

export function ProviderSection({ provider, filtered, onPage, onChanged }: Props) {
  const [message, setMessage] = useState('');

  // Leads that arrive while the page is open are highlighted: anything after the newest one seen at first.
  const newestSeen = useRef<number | null>(null);
  useEffect(() => {
    if (provider.totalLeads === 0) newestSeen.current = 0;
    else if (newestSeen.current === null && !filtered) newestSeen.current = provider.leads[0]?.assignmentId ?? 0;
  }, [provider, filtered]);
  const isNew = (id: number) => newestSeen.current !== null && id > newestSeen.current;

  async function subscribe() {
    try {
      await api('/api/subscribe', { providerId: provider.id });
      setMessage('');
      onChanged();
    } catch (error) {
      setMessage((error as ApiError).message);
    }
  }

  const subscribed = provider.subscriptionStatus === 'active';
  return (
    <section className="provider" aria-labelledby={`provider-${provider.id}`}>
      <div className="provider-head">
        <h2 id={`provider-${provider.id}`}>{provider.name}</h2>
        <span>{provider.services.join(', ')}</span>
        {!provider.isActive && <span className="warn">Inactive</span>}
        <QuotaMeter quota={provider.monthlyQuota} remaining={provider.remaining} />
        <span>{provider.totalLeads} received</span>
        <span className="subscription">
          {subscribed ? 'Subscribed' : 'Not subscribed'}
          {provider.paymentPending
            ? ' (payment pending)'
            : <button type="button" className="link" onClick={subscribe}>{subscribed ? 'Renew' : 'Subscribe'}</button>}
        </span>
      </div>
      {message && <p className="provider-note" role="status">{message}</p>}

      <DataTable
        head={['Customer', 'Mobile', 'City', 'Service', 'Description', 'Received']}
        empty={filtered ? 'No matching leads.' : 'No leads yet.'}
        rows={provider.leads.map((lead) => ({
          key: lead.assignmentId,
          className: isNew(lead.assignmentId) ? 'is-new' : undefined,
          cells: [lead.customerName, lead.mobile, lead.city, lead.service, lead.description, dateFormat.format(new Date(lead.receivedAt))],
        }))}
      />
      {provider.pageCount > 1 && (
        <nav className="pager" aria-label={`${provider.name} pages`}>
          <button type="button" className="plain" disabled={provider.page === 1} onClick={() => onPage(provider.page - 1)}>Previous</button>
          Page {provider.page} of {provider.pageCount}
          <button type="button" className="plain" disabled={provider.page === provider.pageCount} onClick={() => onPage(provider.page + 1)}>Next</button>
        </nav>
      )}
    </section>
  );
}
