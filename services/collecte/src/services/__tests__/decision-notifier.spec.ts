import { decisionOf, decisionText, notifySubmitterOfDecision } from '../decision-notifier';

const submission = { id: 'sub-1', campaignId: 'camp-1', submittedBy: 'agent-1', tenantId: 'tenant-rw' };

function mockPrisma(opts: { locale?: string | null; active?: boolean; existing?: unknown } = {}) {
  return {
    $queryRawUnsafe: vi.fn(async (sql: string) => {
      if (sql.includes('FROM public.users')) return [{ tenant_id: 'tenant-rw', locale: opts.locale ?? 'fr', is_active: opts.active ?? true }];
      if (sql.includes('collection_campaigns')) return [{ name: { en: 'Disease Mapping', fr: 'Cartographie des maladies' } }];
      return opts.existing ? [opts.existing] : [];
    }),
    $executeRawUnsafe: vi.fn().mockResolvedValue(1),
  };
}

describe('decisionOf', () => {
  it('reads a return from the reason prefix used by single actions', () => {
    expect(decisionOf('REJECTED', '[RETURN] GPS missing')).toBe('RETURNED');
    expect(decisionOf('REJECTED', 'Duplicate')).toBe('REJECTED');
    expect(decisionOf('RETURNED')).toBe('RETURNED');
    expect(decisionOf('VALIDATED')).toBe('VALIDATED');
    expect(decisionOf('SUBMITTED')).toBeNull();
  });
});

describe('decisionText', () => {
  it('writes one fiche and several fiches, in French, with the reason', () => {
    expect(decisionText('fr', 'RETURNED', 1, 'Cartographie', '[RETURN] GPS manquant')).toEqual({
      subject: 'Fiche renvoyée pour correction — Cartographie',
      body: 'Votre fiche a été renvoyée pour correction (campagne Cartographie). Motif : GPS manquant',
    });
    expect(decisionText('fr', 'VALIDATED', 3, null, null).subject).toBe('3 fiches validées');
    expect(decisionText('pt', 'VALIDATED', 2, null, null).subject).toBe('2 fichas validadas');
    expect(decisionText('en', 'REJECTED', 1, null, 'Duplicate').body).toBe('Your fiche was rejected. Reason: Duplicate');
  });
});

describe('notifySubmitterOfDecision', () => {
  it('creates a notification for the collector in their tenant and language, linking to the fiche', async () => {
    const prisma = mockPrisma();
    await notifySubmitterOfDecision(prisma as any, submission, 'VALIDATED', null, 'validator-1');

    const [sql, tenantId, userId, subject, , metadata] = prisma.$executeRawUnsafe.mock.calls[0];
    expect(sql).toContain('INSERT INTO public.notifications');
    expect(tenantId).toBe('tenant-rw');
    expect(userId).toBe('agent-1');
    expect(subject).toBe('Fiche validée — Cartographie des maladies');
    expect(JSON.parse(metadata)).toMatchObject({
      kind: 'SUBMISSION_DECISION', decision: 'VALIDATED', campaignId: 'camp-1', count: 1,
      submissionIds: ['sub-1'], link: '/collecte/submissions/sub-1/review',
    });
  });

  it('adds to the unread notification of the same decision (bulk validation raises one alert)', async () => {
    const existing = { id: 'n-1', metadata: { submissionIds: ['sub-0'], count: 250 } };
    const prisma = mockPrisma({ locale: 'en', existing });
    await notifySubmitterOfDecision(prisma as any, submission, 'VALIDATED', null, 'validator-1');

    const [sql, id, subject, , metadata] = prisma.$executeRawUnsafe.mock.calls[0];
    expect(sql).toContain('UPDATE public.notifications');
    expect(id).toBe('n-1');
    expect(subject).toBe('251 fiches validated — Disease Mapping');
    expect(JSON.parse(metadata)).toMatchObject({ count: 251, submissionIds: ['sub-0', 'sub-1'], link: '/workflow' });
  });

  it('does not count the same fiche twice', async () => {
    const prisma = mockPrisma({ existing: { id: 'n-1', metadata: { submissionIds: ['sub-1'], count: 1 } } });
    await notifySubmitterOfDecision(prisma as any, submission, 'VALIDATED', null, 'validator-1');
    expect(prisma.$executeRawUnsafe).not.toHaveBeenCalled();
  });

  it('stays silent when people decide on their own fiche or the collector is inactive', async () => {
    const own = mockPrisma();
    await notifySubmitterOfDecision(own as any, submission, 'VALIDATED', null, 'agent-1');
    expect(own.$queryRawUnsafe).not.toHaveBeenCalled();

    const inactive = mockPrisma({ active: false });
    await notifySubmitterOfDecision(inactive as any, submission, 'REJECTED', 'x', 'validator-1');
    expect(inactive.$executeRawUnsafe).not.toHaveBeenCalled();
  });

  it('never throws', async () => {
    const prisma = { $queryRawUnsafe: vi.fn().mockRejectedValue(new Error('db down')), $executeRawUnsafe: vi.fn() };
    await expect(notifySubmitterOfDecision(prisma as any, submission, 'VALIDATED', null, 'v')).resolves.toBeUndefined();
  });
});
