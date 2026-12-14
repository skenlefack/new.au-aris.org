'use client';

import { useMemo } from 'react';
import { COUNTRIES } from '@/data/countries-config';
import { RECS } from '@/data/recs-config';
import { useAuthStore, type AuthUser } from '@/lib/stores/auth-store';
import {
  useTenantStore,
  findTenantById,
  deriveCountryCodeFromEmail,
  type TenantNode,
} from '@/lib/stores/tenant-store';

/** ISO code of a member-state tenant node, when it is a known country */
function nodeCountryCode(node: TenantNode): string | null {
  const cc = (node.countryCode || node.code || '').toUpperCase();
  return COUNTRIES[cc] ? cc : null;
}

export interface CountryScope {
  /** Tenant level the scope was derived from */
  level: 'CONTINENTAL' | 'REC' | 'MEMBER_STATE';
  /** Country codes the user may pick; null = every country (continental) */
  allowedCodes: string[] | null;
  /** True when exactly one country is allowed: the field is preset and read-only */
  locked: boolean;
}

/**
 * Countries a user may select in any form, from their own tenant:
 * - continental tenant → all countries
 * - REC tenant → the REC's member countries
 * - country tenant → that country only
 * An REC or country user whose tenant cannot be resolved gets no country rather than all of them.
 */
export function resolveCountryScope(user: AuthUser | null, tenantTree: TenantNode[]): CountryScope {
  if (!user) return { level: 'CONTINENTAL', allowedCodes: null, locked: false };

  const node = user.tenantId ? findTenantById(tenantTree, user.tenantId) : null;
  const rawLevel = (user.tenantLevel ?? node?.level ?? '').toUpperCase();
  const level: CountryScope['level'] =
    rawLevel === 'CONTINENTAL' || rawLevel === 'REC' || rawLevel === 'MEMBER_STATE'
      ? rawLevel
      : ['SUPER_ADMIN', 'CONTINENTAL_ADMIN'].includes(user.role)
        ? 'CONTINENTAL'
        : user.role === 'REC_ADMIN'
          ? 'REC'
          : 'MEMBER_STATE';

  if (level === 'CONTINENTAL') return { level, allowedCodes: null, locked: false };

  if (level === 'REC') {
    let codes: string[] = [];
    if (node?.level === 'REC' && node.children?.length) {
      codes = node.children.map(nodeCountryCode).filter((cc): cc is string => !!cc);
    }
    if (codes.length === 0) {
      const rec =
        Object.values(RECS).find((r) => r.tenantId === user.tenantId) ??
        (node ? RECS[node.code.toLowerCase()] : undefined);
      codes = rec?.countryCodes ?? [];
    }
    return { level, allowedCodes: codes, locked: codes.length === 1 };
  }

  const code =
    (node ? nodeCountryCode(node) : null) ??
    Object.values(COUNTRIES).find((c) => c.tenantId === user.tenantId)?.code ??
    deriveCountryCodeFromEmail(user.email);
  const codes = code && COUNTRIES[code] ? [code] : [];
  return { level, allowedCodes: codes, locked: codes.length === 1 };
}

/** Country scope of the logged-in user (see resolveCountryScope) */
export function useCountryScope(): CountryScope {
  const user = useAuthStore((s) => s.user);
  const tenantTree = useTenantStore((s) => s.tenantTree);
  return useMemo(() => resolveCountryScope(user, tenantTree), [user, tenantTree]);
}

/** Restricts a list of country codes to the user's scope (null scope keeps the list) */
export function intersectCountryScope(codes: string[], scope: CountryScope): string[] {
  if (!scope.allowedCodes) return codes;
  const allowed = new Set(scope.allowedCodes);
  return codes.filter((cc) => allowed.has(cc.toUpperCase()));
}
