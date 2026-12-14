/**
 * mobile-overview.service.ts — One-call dashboard for the mobile home screen.
 *
 * Everything is scoped to the caller's tenant from live operational tables:
 *   CONTINENTAL → every tenant, REC → the REC and its member states, MEMBER_STATE → itself.
 * The scope part is cached 2 minutes per tenant; the personal part ("me") is never cached.
 * Each block is queried independently so one failing query (e.g. the historical matview
 * missing on an environment) only empties that block.
 */

import { Pool } from 'pg';
import type { RedisClient } from './redis-client';

const CACHE_TTL = 120; // 2 minutes
const MV = 'analytics.mv_campaign_stats';

/**
 * ARIS 3 history bulk-loaded as submissions (757K animal health rows + livestock): not field
 * collection, so kept out of every live figure (it feeds the historical health block instead).
 */
const HISTORICAL_CAMPAIGN_IDS = ['805e4141-dc1c-4f82-b7e0-686c1efacee9', '35ddef54-7df3-4c2d-ae52-cf84febcd8c4'];
const isHistorical = (alias: string) => `(${alias}.id = ANY('{${HISTORICAL_CAMPAIGN_IDS.join(',')}}'::uuid[])
  OR ${alias}.name::text ILIKE '%historique%' OR ${alias}.name::text ILIKE '%historical%')`;

export type ScopeLevel = 'CONTINENTAL' | 'REC' | 'MEMBER_STATE';

export interface OverviewScope {
  level: ScopeLevel;
  tenantId: string;
  name: string;
  code: string;
  /** ISO codes of the member states in scope; empty for continental (= all) */
  countryCodes: string[];
}

export interface MobileOverview {
  scope: OverviewScope;
  generatedAt: string;
  me: {
    total: number;
    last30d: number;
    pending: number;
    validated: number;
    returned: number;
    rejected: number;
    activeDays30d: number;
    lastSubmittedAt: string | null;
  };
  kpis: {
    submissionsTotal: number;
    submissions30d: number;
    submissionsPrev30d: number;
    submissionsToday: number;
    pendingValidation: number;
    validated: number;
    returned: number;
    rejected: number;
    validationRate: number;
    activeCollectors30d: number;
    countriesReporting30d: number;
    geolocatedRate: number;
    activeCampaigns: number;
  };
  weekly: Array<{ weekStart: string; count: number }>;
  campaigns: Array<{
    id: string;
    name: Record<string, string>;
    domain: string;
    endDate: string | null;
    target: number | null;
    submissions: number;
    submissions7d: number;
  }>;
  coverage: {
    /** COUNTRY for REC/continental scopes, ADMIN1 for a member state */
    level: 'COUNTRY' | 'ADMIN1';
    items: Array<{ code: string; name: string; nameFr: string; count: number }>;
  };
  recent: Array<{
    id: string;
    status: string;
    submittedAt: string;
    campaign: Record<string, string> | null;
    agent: string;
    countryCode: string | null;
  }>;
  health: {
    reports: number;
    outbreaks: number;
    diseases: number;
    topDiseases: Array<{ label: string; value: number }>;
    yearly: Array<{ year: string; value: number }>;
  };
}

export class MobileOverviewService {
  private pool: Pool;

  constructor(
    private readonly redis: RedisClient,
    databaseUrl?: string,
  ) {
    const url = databaseUrl
      || process.env['DATABASE_URL']
      || process.env['DIRECT_DATABASE_URL']
      || 'postgresql://aris:aris@localhost:5432/aris';
    this.pool = new Pool({ connectionString: url, max: 3, idleTimeoutMillis: 30_000 });
  }

  async getOverview(user: { userId: string; tenantId: string; tenantLevel?: string }): Promise<MobileOverview> {
    const { scope, tenantIds } = await this.resolveScope(user.tenantId, user.tenantLevel);
    const cacheKey = `analytics:mobile-overview:${scope.level}:${scope.tenantId}`;

    let shared: Omit<MobileOverview, 'me' | 'scope'> | null = null;
    const cached = await this.redis.get(cacheKey).catch(() => null);
    if (cached) {
      try { shared = JSON.parse(cached); } catch { shared = null; }
    }
    if (!shared) {
      shared = await this.queryScope(scope, tenantIds);
      await this.redis.set(cacheKey, JSON.stringify(shared), CACHE_TTL).catch(() => undefined);
    }

    const me = await this.queryMe(user.userId);
    return { scope, ...shared, me };
  }

  /** The caller's scope, and the tenant ids whose fiches it covers (null = every tenant). */
  async resolveScope(
    tenantId: string,
    tenantLevel?: string,
  ): Promise<{ scope: OverviewScope; tenantIds: string[] | null }> {
    const { rows } = await this.pool.query(
      `SELECT id, name, code, level::text AS level, parent_id, country_code
         FROM public.tenants WHERE id = $1 OR parent_id = $1`,
      [tenantId],
    );
    const self = rows.find((r: any) => r.id === tenantId);
    const rawLevel = String(tenantLevel || self?.level || 'MEMBER_STATE').toUpperCase();
    const level: ScopeLevel = rawLevel === 'CONTINENTAL' || rawLevel === 'REC' ? rawLevel : 'MEMBER_STATE';

    const members = level === 'REC'
      ? rows.filter((r: any) => r.id !== tenantId)
      : level === 'MEMBER_STATE' && self ? [self] : [];
    const countryCodes = members
      .map((r: any) => String(r.country_code || '').toUpperCase())
      .filter((cc: string) => cc.length === 2);

    const tenantIds = level === 'CONTINENTAL' ? null
      : level === 'REC' ? rows.map((r: any) => r.id as string) : [tenantId];

    return {
      scope: {
        level,
        tenantId,
        name: self?.name ?? '',
        code: String(self?.country_code || self?.code || ''),
        countryCodes: level === 'CONTINENTAL' ? [] : countryCodes,
      },
      tenantIds,
    };
  }

  private async queryScope(
    scope: OverviewScope,
    ids: string[] | null,
  ): Promise<Omit<MobileOverview, 'me' | 'scope'>> {
    const codes = scope.level === 'CONTINENTAL' ? null : scope.countryCodes;
    const inScope = `($1::uuid[] IS NULL OR s.tenant_id = ANY($1::uuid[])) AND s.status <> 'DRAFT'
      AND NOT EXISTS (SELECT 1 FROM public.collection_campaigns hc WHERE hc.id = s.campaign_id AND ${isHistorical('hc')})`;

    const [kpiRes, weeklyRes, campaignRes, coverageRes, recentRes, healthRes, diseaseRes, yearlyRes] =
      await Promise.allSettled([
        this.pool.query(`
          SELECT
            COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE s.submitted_at >= NOW() - INTERVAL '30 days')::int AS last30,
            COUNT(*) FILTER (WHERE s.submitted_at >= NOW() - INTERVAL '60 days'
                               AND s.submitted_at < NOW() - INTERVAL '30 days')::int AS prev30,
            COUNT(*) FILTER (WHERE s.submitted_at >= date_trunc('day', NOW()))::int AS today,
            COUNT(*) FILTER (WHERE s.status IN ('SUBMITTED','VALIDATING'))::int AS pending,
            COUNT(*) FILTER (WHERE s.status = 'VALIDATED')::int AS validated,
            COUNT(*) FILTER (WHERE s.status = 'RETURNED')::int AS returned,
            COUNT(*) FILTER (WHERE s.status = 'REJECTED')::int AS rejected,
            -- GPS sits in the gps_* columns (old sync) or in a geo-point answer { lat, lng }
            COUNT(*) FILTER (WHERE s.gps_lat IS NOT NULL OR EXISTS (
              SELECT 1 FROM jsonb_each(CASE WHEN jsonb_typeof(s.data) = 'object' THEN s.data ELSE '{}'::jsonb END) AS g(k, v)
              WHERE jsonb_typeof(g.v) = 'object' AND g.v ? 'lat'))::int AS geolocated,
            COUNT(DISTINCT s.submitted_by) FILTER (WHERE s.submitted_at >= NOW() - INTERVAL '30 days')::int AS collectors,
            COUNT(DISTINCT t.country_code) FILTER (WHERE s.submitted_at >= NOW() - INTERVAL '30 days')::int AS countries
          FROM public.submissions s
          LEFT JOIN public.tenants t ON t.id = s.tenant_id
          WHERE ${inScope}`, [ids]),

        this.pool.query(`
          SELECT to_char(w.week, 'YYYY-MM-DD') AS week_start, COUNT(s.id)::int AS count
          FROM generate_series(date_trunc('week', NOW()) - INTERVAL '11 weeks', date_trunc('week', NOW()), INTERVAL '1 week') AS w(week)
          LEFT JOIN public.submissions s
            ON date_trunc('week', s.submitted_at) = w.week AND ${inScope}
          GROUP BY w.week ORDER BY w.week`, [ids]),

        this.pool.query(`
          SELECT c.id, c.name, c.domain, to_char(c.end_date, 'YYYY-MM-DD') AS end_date, c.target_submissions,
                 COUNT(s.id)::int AS submissions,
                 COUNT(s.id) FILTER (WHERE s.submitted_at >= NOW() - INTERVAL '7 days')::int AS submissions7d,
                 COUNT(*) OVER ()::int AS active_total
          FROM public.collection_campaigns c
          LEFT JOIN public.submissions s ON s.campaign_id = c.id AND ${inScope}
          WHERE c.status = 'ACTIVE' AND NOT ${isHistorical('c')}
            AND ($2::text[] IS NULL OR CASE
                  WHEN jsonb_typeof(c.target_countries) = 'array'
                    THEN jsonb_array_length(c.target_countries) = 0 OR c.target_countries ?| $2::text[]
                  ELSE TRUE END)
          GROUP BY c.id
          -- Campaigns open to everyone only count once the scope has sent fiches to them
          HAVING COUNT(s.id) > 0 OR CASE
            WHEN jsonb_typeof(c.target_countries) = 'array' THEN c.target_countries ?| $2::text[]
            ELSE FALSE END
          ORDER BY submissions7d DESC, submissions DESC, c.created_at DESC
          LIMIT 8`, [ids, codes]),

        scope.level === 'MEMBER_STATE'
          ? this.pool.query(`
              SELECT MIN(g.id::text) AS code, MIN(g.name) AS name,
                     MIN(COALESCE(NULLIF(g.name_fr, ''), g.name)) AS name_fr, COUNT(*)::int AS count
              FROM public.submissions s
              CROSS JOIN LATERAL (
                SELECT e.v ->> 'level_1' AS admin1
                FROM jsonb_each(CASE WHEN jsonb_typeof(s.data) = 'object' THEN s.data ELSE '{}'::jsonb END) AS e(k, v)
                WHERE jsonb_typeof(e.v) = 'object' AND e.v ? 'level_1'
                LIMIT 1
              ) a
              JOIN public.geo_entities g ON g.id::text = a.admin1
              WHERE ${inScope}
              -- Old and redrawn divisions can share a name (Burundi 2025): one line per name
              GROUP BY lower(g.name)
              ORDER BY count DESC LIMIT 8`, [ids])
          : this.pool.query(`
              SELECT UPPER(t.country_code) AS code, t.name, t.name AS name_fr, COUNT(*)::int AS count
              FROM public.submissions s
              JOIN public.tenants t ON t.id = s.tenant_id
              WHERE ${inScope} AND t.country_code IS NOT NULL
              GROUP BY 1, 2
              ORDER BY count DESC LIMIT 10`, [ids]),

        this.pool.query(`
          SELECT s.id, s.status::text AS status, s.submitted_at, c.name AS campaign_name,
                 TRIM(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')) AS agent,
                 UPPER(t.country_code) AS country_code
          FROM public.submissions s
          LEFT JOIN public.collection_campaigns c ON c.id = s.campaign_id
          LEFT JOIN public.users u ON u.id = s.submitted_by
          LEFT JOIN public.tenants t ON t.id = s.tenant_id
          WHERE ${inScope}
          ORDER BY s.submitted_at DESC LIMIT 6`, [ids]),

        this.pool.query(`
          SELECT COUNT(*)::int AS reports,
                 COALESCE(SUM(num_outbreaks), 0)::bigint AS outbreaks,
                 COUNT(DISTINCT disease) FILTER (WHERE valid_disease)::int AS diseases
          FROM ${MV} WHERE ($1::text[] IS NULL OR UPPER(country) = ANY($1::text[]))`, [codes]),

        this.pool.query(`
          SELECT disease AS label, COUNT(*)::int AS value
          FROM ${MV} WHERE valid_disease AND ($1::text[] IS NULL OR UPPER(country) = ANY($1::text[]))
          GROUP BY 1 ORDER BY value DESC LIMIT 5`, [codes]),

        this.pool.query(`
          SELECT EXTRACT(YEAR FROM submitted_at)::int AS year, COUNT(*)::int AS value
          FROM ${MV} WHERE submitted_at IS NOT NULL AND ($1::text[] IS NULL OR UPPER(country) = ANY($1::text[]))
          GROUP BY 1 ORDER BY 1 DESC LIMIT 8`, [codes]),
      ]);

    const rowsOf = (r: PromiseSettledResult<{ rows: any[] }>, label: string): any[] => {
      if (r.status === 'fulfilled') return r.value.rows;
      console.error(`[MobileOverview] ${label} query failed: ${(r.reason as Error)?.message ?? r.reason}`);
      return [];
    };

    const k = rowsOf(kpiRes, 'kpis')[0] ?? {};
    const campaigns = rowsOf(campaignRes, 'campaigns');
    const health = rowsOf(healthRes, 'health')[0] ?? {};
    const total = Number(k.total ?? 0);
    const decided = Number(k.validated ?? 0) + Number(k.rejected ?? 0) + Number(k.returned ?? 0);

    return {
      generatedAt: new Date().toISOString(),
      kpis: {
        submissionsTotal: total,
        submissions30d: Number(k.last30 ?? 0),
        submissionsPrev30d: Number(k.prev30 ?? 0),
        submissionsToday: Number(k.today ?? 0),
        pendingValidation: Number(k.pending ?? 0),
        validated: Number(k.validated ?? 0),
        returned: Number(k.returned ?? 0),
        rejected: Number(k.rejected ?? 0),
        validationRate: decided > 0 ? Math.round((Number(k.validated ?? 0) / decided) * 1000) / 10 : 0,
        activeCollectors30d: Number(k.collectors ?? 0),
        countriesReporting30d: Number(k.countries ?? 0),
        geolocatedRate: total > 0 ? Math.round((Number(k.geolocated ?? 0) / total) * 1000) / 10 : 0,
        activeCampaigns: Number(campaigns[0]?.active_total ?? 0),
      },
      weekly: rowsOf(weeklyRes, 'weekly').map((r) => ({ weekStart: r.week_start, count: Number(r.count) })),
      campaigns: campaigns.map((r) => ({
        id: r.id,
        name: toNameMap(r.name),
        domain: r.domain ?? '',
        endDate: r.end_date ?? null,
        target: r.target_submissions ?? null,
        submissions: Number(r.submissions),
        submissions7d: Number(r.submissions7d),
      })),
      coverage: {
        level: scope.level === 'MEMBER_STATE' ? 'ADMIN1' : 'COUNTRY',
        items: rowsOf(coverageRes, 'coverage').map((r) => ({
          code: r.code, name: r.name ?? r.code, nameFr: r.name_fr ?? r.name ?? r.code, count: Number(r.count),
        })),
      },
      recent: rowsOf(recentRes, 'recent').map((r) => ({
        id: r.id,
        status: r.status,
        submittedAt: new Date(r.submitted_at).toISOString(),
        campaign: r.campaign_name ? toNameMap(r.campaign_name) : null,
        agent: r.agent || '',
        countryCode: r.country_code ?? null,
      })),
      health: {
        reports: Number(health.reports ?? 0),
        outbreaks: Number(health.outbreaks ?? 0),
        diseases: Number(health.diseases ?? 0),
        topDiseases: rowsOf(diseaseRes, 'diseases').map((r) => ({ label: r.label, value: Number(r.value) })),
        yearly: rowsOf(yearlyRes, 'yearly').reverse().map((r) => ({ year: String(r.year), value: Number(r.value) })),
      },
    };
  }

  private async queryMe(userId: string): Promise<MobileOverview['me']> {
    try {
      const { rows: [r] } = await this.pool.query(`
        SELECT COUNT(*)::int AS total,
               COUNT(*) FILTER (WHERE submitted_at >= NOW() - INTERVAL '30 days')::int AS last30,
               COUNT(*) FILTER (WHERE status IN ('SUBMITTED','VALIDATING'))::int AS pending,
               COUNT(*) FILTER (WHERE status = 'VALIDATED')::int AS validated,
               COUNT(*) FILTER (WHERE status = 'RETURNED')::int AS returned,
               COUNT(*) FILTER (WHERE status = 'REJECTED')::int AS rejected,
               COUNT(DISTINCT date_trunc('day', submitted_at)) FILTER (WHERE submitted_at >= NOW() - INTERVAL '30 days')::int AS active_days,
               MAX(submitted_at) AS last_at
        FROM public.submissions WHERE submitted_by = $1 AND status <> 'DRAFT'`, [userId]);
      return {
        total: Number(r?.total ?? 0),
        last30d: Number(r?.last30 ?? 0),
        pending: Number(r?.pending ?? 0),
        validated: Number(r?.validated ?? 0),
        returned: Number(r?.returned ?? 0),
        rejected: Number(r?.rejected ?? 0),
        activeDays30d: Number(r?.active_days ?? 0),
        lastSubmittedAt: r?.last_at ? new Date(r.last_at).toISOString() : null,
      };
    } catch (err) {
      console.error('[MobileOverview] me query failed:', err);
      return { total: 0, last30d: 0, pending: 0, validated: 0, returned: 0, rejected: 0, activeDays30d: 0, lastSubmittedAt: null };
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

/** Campaign names are multilingual JSON ({ en, fr, ... }) or, for old rows, a plain string. */
function toNameMap(value: unknown): Record<string, string> {
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).filter(([, v]) => typeof v === 'string' && v) as [string, string][],
    );
  }
  return typeof value === 'string' ? { en: value } : {};
}
