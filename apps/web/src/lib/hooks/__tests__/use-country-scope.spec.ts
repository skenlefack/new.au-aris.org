import { describe, it, expect } from 'vitest';
import { resolveCountryScope, intersectCountryScope } from '../use-country-scope';
import type { AuthUser } from '@/lib/stores/auth-store';
import type { TenantNode } from '@/lib/stores/tenant-store';
import { RECS } from '@/data/recs-config';

function user(fields: Partial<AuthUser>): AuthUser {
  return {
    id: 'u1', email: 'agent@example.org', firstName: 'A', lastName: 'B',
    role: 'FIELD_AGENT', roles: [], tenantId: 'unknown', ...fields,
  } as AuthUser;
}

describe('resolveCountryScope', () => {
  it('continental tenant sees every country', () => {
    expect(resolveCountryScope(user({ tenantLevel: 'CONTINENTAL', role: 'SUPER_ADMIN' }), []))
      .toEqual({ level: 'CONTINENTAL', allowedCodes: null, locked: false });
  });

  it('REC tenant sees only its member countries, from the tenant tree', () => {
    const rec: TenantNode = {
      id: 'rec-1', name: 'EAC', code: 'EAC', level: 'REC',
      children: [
        { id: 'bi', name: 'Burundi', code: 'BI', level: 'MEMBER_STATE', countryCode: 'BI' },
        { id: 'ke', name: 'Kenya', code: 'KE-TENANT', level: 'MEMBER_STATE', countryCode: 'KE' },
      ],
    };
    const scope = resolveCountryScope(user({ tenantLevel: 'REC', tenantId: 'rec-1' }), [rec]);
    expect(scope.allowedCodes).toEqual(['BI', 'KE']);
    expect(scope.locked).toBe(false);
  });

  it('REC tenant falls back to the REC config when the tree is not loaded', () => {
    const ecowas = RECS.ecowas;
    const scope = resolveCountryScope(user({ tenantLevel: 'REC', tenantId: ecowas.tenantId }), []);
    expect(scope.allowedCodes).toEqual(ecowas.countryCodes);
  });

  it('country tenant is locked on its own country', () => {
    const tree: TenantNode[] = [{ id: 'sd-tenant', name: 'Sudan', code: 'SD', level: 'MEMBER_STATE', countryCode: 'SD' }];
    expect(resolveCountryScope(user({ tenantLevel: 'MEMBER_STATE', tenantId: 'sd-tenant' }), tree))
      .toEqual({ level: 'MEMBER_STATE', allowedCodes: ['SD'], locked: true });
  });

  it('unresolved country tenant gets no country rather than all of them', () => {
    expect(resolveCountryScope(user({ tenantLevel: 'MEMBER_STATE', tenantId: 'nowhere' }), []).allowedCodes)
      .toEqual([]);
  });

  it('campaign targets are restricted to the scope', () => {
    expect(intersectCountryScope(['bi', 'KE', 'SD'], { level: 'REC', allowedCodes: ['BI', 'KE'], locked: false }))
      .toEqual(['bi', 'KE']);
    expect(intersectCountryScope(['SD'], { level: 'CONTINENTAL', allowedCodes: null, locked: false }))
      .toEqual(['SD']);
  });
});
