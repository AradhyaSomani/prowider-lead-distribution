import { query } from './db';

export const LEADS_PER_PAGE = 5;

export type ReceivedLead = {
  /** Rises with every assignment, so a higher id arrived later. */
  assignmentId: number;
  customerName: string;
  mobile: string;
  city: string;
  service: string;
  description: string;
  receivedAt: string;
};

export type ProviderSummary = {
  id: number;
  name: string;
  isActive: boolean;
  services: string[];
  monthlyQuota: number;
  remaining: number;
  totalLeads: number;
  subscriptionStatus: 'none' | 'active';
  paymentPending: boolean;
};

export type ProviderSection = ProviderSummary & {
  leads: ReceivedLead[];
  matching: number;
  page: number;
  pageCount: number;
};

export function getProviders(): Promise<ProviderSummary[]> {
  return query<ProviderSummary>(
    `SELECT p.id, p.name, p.is_active AS "isActive",
            (SELECT array_agg(s.name ORDER BY s.id) FROM provider_services ps JOIN services s ON s.id = ps.service_id
              WHERE ps.provider_id = p.id) AS services,
            p.monthly_quota AS "monthlyQuota",
            p.monthly_quota - CASE WHEN p.quota_reset_at < quota_month_start() THEN 0 ELSE p.quota_used END AS remaining,
            (SELECT count(*)::int FROM lead_assignments a WHERE a.provider_id = p.id) AS "totalLeads",
            p.subscription_status AS "subscriptionStatus",
            EXISTS (SELECT 1 FROM payments y WHERE y.provider_id = p.id AND y.status = 'pending') AS "paymentPending"
       FROM providers p ORDER BY p.id`,
  );
}

type Filters = { search: string; serviceId: number | null; pages: Record<number, number> };

export async function getDashboard({ search, serviceId, pages }: Filters): Promise<ProviderSection[]> {
  const pattern = search ? `%${search.replace(/[\\%_]/g, '\\$&')}%` : null;
  const providerIds = Object.keys(pages).map(Number);

  // Each provider has its own page number. A page past the end falls back to the last page.
  const [providers, rows] = await Promise.all([
    getProviders(),
    query<ReceivedLead & { providerId: number; matching: number; page: number }>(
      `WITH matched AS (
         SELECT a.id, a.provider_id, a.assigned_at, l.customer_name, l.mobile, l.city, l.description, s.name AS service,
                count(*) OVER (PARTITION BY a.provider_id)::int AS matching,
                row_number() OVER (PARTITION BY a.provider_id ORDER BY a.id DESC)::int AS row
           FROM lead_assignments a
           JOIN leads l ON l.id = a.lead_id
           JOIN services s ON s.id = l.service_id
          WHERE ($1::int IS NULL OR l.service_id = $1)
            AND ($2::text IS NULL OR l.customer_name ILIKE $2 OR l.mobile ILIKE $2 OR l.city ILIKE $2 OR l.description ILIKE $2)
       ), paged AS (
         SELECT m.*, LEAST(COALESCE(w.page, 1), ceil(m.matching / $5::numeric)::int) AS page
           FROM matched m LEFT JOIN unnest($3::int[], $4::int[]) AS w(provider_id, page) USING (provider_id)
       )
       SELECT provider_id AS "providerId", id AS "assignmentId", customer_name AS "customerName", mobile, city, service, description,
              assigned_at AS "receivedAt", matching, page
         FROM paged WHERE row > (page - 1) * $5::int AND row <= page * $5::int
        ORDER BY provider_id, row`,
      [serviceId, pattern, providerIds, providerIds.map((id) => pages[id]), LEADS_PER_PAGE],
    ),
  ]);

  return providers.map((provider) => {
    const own = rows.filter((row) => row.providerId === provider.id);
    const matching = own[0]?.matching ?? 0;
    return {
      ...provider,
      leads: own.map(({ providerId, matching, page, ...lead }) => lead),
      matching,
      page: own[0]?.page ?? 1,
      pageCount: Math.max(1, Math.ceil(matching / LEADS_PER_PAGE)),
    };
  });
}
