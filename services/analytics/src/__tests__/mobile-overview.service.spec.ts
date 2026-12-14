import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MobileOverviewService } from '../services/mobile-overview.service';

const REC_ID = '00000000-0000-4000-a000-000000000020';
const BI_ID = '00000000-0000-4000-a000-000000000502';
const KE_ID = '00000000-0000-4000-a000-000000000101';

const TENANTS = [
  { id: REC_ID, name: 'EAC', code: 'EAC', level: 'REC', parent_id: null, country_code: null },
  { id: BI_ID, name: 'Burundi', code: 'BI', level: 'MEMBER_STATE', parent_id: REC_ID, country_code: 'bi' },
  { id: KE_ID, name: 'Kenya', code: 'KE', level: 'MEMBER_STATE', parent_id: REC_ID, country_code: 'KE' },
];

function makeService(query: (sql: string, params: unknown[]) => any) {
  const store = new Map<string, string>();
  const redis = {
    get: vi.fn(async (k: string) => store.get(k) ?? null),
    set: vi.fn(async (k: string, v: string) => { store.set(k, v); }),
  };
  const service = new MobileOverviewService(redis as any, 'postgresql://unused');
  const pool = { query: vi.fn(async (sql: string, params: unknown[]) => query(sql, params)), end: vi.fn() };
  (service as any).pool = pool;
  return { service, pool, redis };
}

/** Answers each overview query from its SQL text */
function fakeDb(sql: string, params: unknown[]) {
  if (sql.includes('FROM public.tenants WHERE id = $1 OR parent_id = $1')) {
    const id = params[0];
    return { rows: TENANTS.filter((t) => t.id === id || t.parent_id === id) };
  }
  if (sql.includes('COUNT(DISTINCT s.submitted_by)')) {
    return { rows: [{ total: 10, last30: 6, prev30: 3, today: 1, pending: 2, validated: 6, returned: 1, rejected: 1, geolocated: 5, collectors: 3, countries: 2 }] };
  }
  if (sql.includes('generate_series')) return { rows: [{ week_start: '2026-12-07', count: 4 }] };
  if (sql.includes('FROM public.collection_campaigns c')) {
    return { rows: [{ id: 'c1', name: { en: 'PPR', fr: 'PPR' }, domain: 'animal_health', end_date: null, target_submissions: 50, submissions: 10, submissions7d: 4, active_total: 3 }] };
  }
  if (sql.includes('LEFT JOIN public.users u')) return { rows: [] };
  if (sql.includes('JOIN public.tenants t ON t.id = s.tenant_id')) return { rows: [{ code: 'BI', name: 'Burundi', name_fr: 'Burundi', count: 7 }] };
  if (sql.includes('analytics.mv_campaign_stats')) throw new Error('relation "analytics.mv_campaign_stats" does not exist');
  if (sql.includes('WHERE submitted_by = $1')) return { rows: [{ total: 4, last30: 2, pending: 1, validated: 2, returned: 1, rejected: 0, active_days: 2, last_at: '2026-12-12T10:00:00Z' }] };
  return { rows: [] };
}

describe('MobileOverviewService', () => {
  beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => undefined));

  it('scopes a REC user to the REC and its member states', async () => {
    const { service, pool } = makeService(fakeDb);
    const data = await service.getOverview({ userId: 'u1', tenantId: REC_ID, tenantLevel: 'REC' });

    expect(data.scope).toMatchObject({ level: 'REC', name: 'EAC', countryCodes: ['BI', 'KE'] });
    const kpiCall = pool.query.mock.calls.find(([sql]) => String(sql).includes('COUNT(DISTINCT s.submitted_by)'))!;
    expect(kpiCall[1]).toEqual([[REC_ID, BI_ID, KE_ID]]);
    const campaignCall = pool.query.mock.calls.find(([sql]) => String(sql).includes('FROM public.collection_campaigns c'))!;
    expect(campaignCall[1]).toEqual([[REC_ID, BI_ID, KE_ID], ['BI', 'KE']]);
    expect(data.coverage.level).toBe('COUNTRY');
  });

  it('a continental user is not filtered', async () => {
    const { service, pool } = makeService(fakeDb);
    const data = await service.getOverview({ userId: 'u1', tenantId: 'au', tenantLevel: 'CONTINENTAL' });

    expect(data.scope.countryCodes).toEqual([]);
    const kpiCall = pool.query.mock.calls.find(([sql]) => String(sql).includes('COUNT(DISTINCT s.submitted_by)'))!;
    expect(kpiCall[1]).toEqual([null]);
  });

  it('a country user gets its admin1 coverage and its own country only', async () => {
    const { service, pool } = makeService(fakeDb);
    const data = await service.getOverview({ userId: 'u1', tenantId: BI_ID, tenantLevel: 'MEMBER_STATE' });

    expect(data.scope).toMatchObject({ level: 'MEMBER_STATE', countryCodes: ['BI'], code: 'bi' });
    expect(data.coverage.level).toBe('ADMIN1');
    expect(pool.query.mock.calls.some(([sql]) => String(sql).includes('JOIN public.geo_entities g'))).toBe(true);
  });

  it('computes rates, keeps going when the historical view is missing, and adds personal stats', async () => {
    const { service } = makeService(fakeDb);
    const data = await service.getOverview({ userId: 'u1', tenantId: REC_ID, tenantLevel: 'REC' });

    // validated / (validated + rejected + returned) = 6 / 8
    expect(data.kpis.validationRate).toBe(75);
    expect(data.kpis.geolocatedRate).toBe(50);
    expect(data.kpis.activeCampaigns).toBe(3);
    expect(data.campaigns[0]).toMatchObject({ id: 'c1', target: 50, submissions7d: 4 });
    expect(data.health).toEqual({ reports: 0, outbreaks: 0, diseases: 0, topDiseases: [], yearly: [] });
    expect(data.me).toMatchObject({ total: 4, returned: 1, activeDays30d: 2, lastSubmittedAt: '2026-12-12T10:00:00.000Z' });
  });

  it('keeps the bulk-loaded ARIS 3 history out of every live figure', async () => {
    const { service, pool } = makeService(fakeDb);
    await service.getOverview({ userId: 'u1', tenantId: 'au', tenantLevel: 'CONTINENTAL' });

    const live = pool.query.mock.calls
      .map(([sql]) => String(sql))
      .filter((sql) => sql.includes('public.submissions s') && !sql.includes('WHERE submitted_by = $1'));
    expect(live.length).toBeGreaterThanOrEqual(5);
    for (const sql of live) {
      expect(sql).toContain('805e4141-dc1c-4f82-b7e0-686c1efacee9');
      expect(sql).toContain("ILIKE '%historique%'");
    }
  });

  it('serves the scope part from cache but always recomputes the personal part', async () => {
    const { service, pool } = makeService(fakeDb);
    await service.getOverview({ userId: 'u1', tenantId: REC_ID, tenantLevel: 'REC' });
    pool.query.mockClear();

    const again = await service.getOverview({ userId: 'u2', tenantId: REC_ID, tenantLevel: 'REC' });
    const sqls = pool.query.mock.calls.map(([sql]) => String(sql));
    expect(sqls.some((s) => s.includes('COUNT(DISTINCT s.submitted_by)'))).toBe(false);
    expect(sqls.some((s) => s.includes('WHERE submitted_by = $1'))).toBe(true);
    expect(again.kpis.submissionsTotal).toBe(10);
  });
});
