'use client';
import { useEffect, useState } from 'react';
import { usePolling } from '@/lib/client';
import type { ProviderSection as Section } from '@/lib/dashboard';
import { ProviderSection } from './ProviderSection';

const timeFormat = new Intl.DateTimeFormat('en-IN', { timeStyle: 'medium', timeZone: 'Asia/Kolkata' });

export function Dashboard() {
  const [searchText, setSearchText] = useState('');
  const [search, setSearch] = useState('');
  const [service, setService] = useState('');
  const [pages, setPages] = useState<Record<number, number>>({});

  // Wait for a pause in typing before searching.
  useEffect(() => {
    const timer = setTimeout(() => { setSearch(searchText.trim()); setPages({}); }, 300);
    return () => clearTimeout(timer);
  }, [searchText]);

  const params = new URLSearchParams();
  if (search) params.set('search', search);
  if (service) params.set('service', service);
  const pageList = Object.entries(pages).map(([id, page]) => `${id}:${page}`).join(',');
  if (pageList) params.set('pages', pageList);
  const { data, error, updatedAt, refresh } = usePolling<{ providers: Section[] }>(`/api/dashboard?${params}`);

  return (
    <>
      <div className="page-head">
        <h1>Provider dashboard</h1>
        <p className={error ? 'updated is-down' : 'updated'}>
          {error ? 'Connection lost, retrying' : updatedAt && `Updated ${timeFormat.format(updatedAt)}`}
        </p>
      </div>
      <div className="filters">
        <input type="search" aria-label="Search leads" placeholder="Search name, mobile, city or description"
          value={searchText} onChange={(event) => setSearchText(event.target.value)} />
        <select aria-label="Service" value={service} onChange={(event) => { setService(event.target.value); setPages({}); }}>
          <option value="">All services</option>
          {[1, 2, 3].map((id) => <option key={id} value={id}>Service {id}</option>)}
        </select>
      </div>
      {!data && !error && <p>Loading…</p>}
      {data?.providers.map((provider) => (
        <ProviderSection
          key={provider.id}
          provider={provider}
          filtered={Boolean(search || service)}
          onPage={(page) => setPages((current) => ({ ...current, [provider.id]: page }))}
          onChanged={refresh}
        />
      ))}
    </>
  );
}
