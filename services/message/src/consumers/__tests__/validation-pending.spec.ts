import { NotificationChannel, TOPIC_MS_COLLECTE_FORM_SUBMITTED } from '@aris/shared-types';
import { NotificationConsumer, validationPendingText } from '../notification.consumer';

const VALIDATORS = [
  { id: 'val-1', tenant_id: 'tenant-bi', locale: 'fr' },
  { id: 'val-2', tenant_id: 'tenant-eac', locale: null },
];

function setup(opts: { validators?: unknown[]; existing?: unknown } = {}) {
  const kafka = { subscribe: vi.fn().mockResolvedValue({}), disconnectAll: vi.fn() };
  const notifications = { send: vi.fn().mockResolvedValue({ data: { id: 'n1' } }) };
  const prisma = {
    $queryRawUnsafe: vi.fn(async (sql: string) => {
      if (sql.includes('collecte_validation_chains')) return opts.validators ?? VALIDATORS;
      if (sql.includes('collection_campaigns')) return [{ name: { en: 'Disease Mapping', fr: 'Cartographie des maladies' } }];
      return [{ name: 'Jean Ndayi' }];
    }),
    notification: {
      findFirst: vi.fn().mockResolvedValue(opts.existing ?? null),
      update: vi.fn().mockResolvedValue({}),
    },
  };
  const consumer = new NotificationConsumer(kafka as any, notifications as any, {} as any, {} as any, undefined, prisma as any);
  const handler = async (payload: unknown) => {
    await consumer.start();
    const call = kafka.subscribe.mock.calls.find((c: any[]) => c[0].topic === TOPIC_MS_COLLECTE_FORM_SUBMITTED);
    await call![1](payload, {});
  };
  return { handler, notifications, prisma };
}

const event = { submissionId: 'sub-1', campaignId: 'camp-1', submittedBy: 'agent-1' };

describe('fiches awaiting validation', () => {
  it('notifies every active validator of the collector, in the validator tenant and language', async () => {
    const { handler, notifications, prisma } = setup();
    await handler(event);

    expect(prisma.$queryRawUnsafe.mock.calls[0][1]).toBe('agent-1');
    expect(notifications.send).toHaveBeenCalledTimes(2);

    const [fr, frTenant] = notifications.send.mock.calls[0];
    expect(frTenant).toBe('tenant-bi');
    expect(fr.userId).toBe('val-1');
    expect(fr.channel).toBe(NotificationChannel.IN_APP);
    expect(fr.subject).toBe('1 fiche à valider — Cartographie des maladies');
    expect(fr.body).toContain('Jean Ndayi');
    expect(fr.metadata).toMatchObject({ kind: 'VALIDATION_PENDING', campaignId: 'camp-1', submissionIds: ['sub-1'], count: 1, link: '/workflow' });

    const [en, enTenant] = notifications.send.mock.calls[1];
    expect(enTenant).toBe('tenant-eac');
    expect(en.subject).toBe('1 fiche to validate — Disease Mapping');
  });

  it('updates the unread notification of the same campaign instead of adding one', async () => {
    const existing = {
      id: 'n-old',
      metadata: { kind: 'VALIDATION_PENDING', campaignId: 'camp-1', submissionIds: ['sub-0'], submitters: ['Awa Bari'] },
    };
    const { handler, notifications, prisma } = setup({ validators: [VALIDATORS[0]], existing });
    await handler(event);

    expect(notifications.send).not.toHaveBeenCalled();
    const { where, data } = prisma.notification.update.mock.calls[0][0];
    expect(where).toEqual({ id: 'n-old' });
    expect(data.subject).toBe('2 fiches à valider — Cartographie des maladies');
    expect(data.body).toContain('Awa Bari, Jean Ndayi');
    expect(data.metadata.submissionIds).toEqual(['sub-0', 'sub-1']);
    expect(data.createdAt).toBeInstanceOf(Date);
  });

  it('falls back to English when the campaign name is not translated', async () => {
    const { handler, notifications, prisma } = setup({ validators: [{ id: 'val-3', tenant_id: 't', locale: 'ar' }] });
    prisma.$queryRawUnsafe.mockImplementation(async (sql: string) => {
      if (sql.includes('collecte_validation_chains')) return [{ id: 'val-3', tenant_id: 't', locale: 'ar' }];
      if (sql.includes('collection_campaigns')) return [{ name: { ar: '', en: 'Disease Mapping' } }];
      return [{ name: 'Jean Ndayi' }];
    });
    await handler(event);
    expect(notifications.send.mock.calls[0][0].subject).toContain('Disease Mapping');
  });

  it('keeps counting beyond the ids it stores', async () => {
    const existing = { id: 'n-old', metadata: { kind: 'VALIDATION_PENDING', campaignId: 'camp-1', submissionIds: ['sub-0'], count: 900 } };
    const { handler, prisma } = setup({ validators: [VALIDATORS[1]], existing });
    await handler(event);
    const { data } = prisma.notification.update.mock.calls[0][0];
    expect(data.metadata.count).toBe(901);
    expect(data.subject).toBe('901 fiches to validate — Disease Mapping');
  });

  it('does not count a redelivered event twice', async () => {
    const existing = { id: 'n-old', metadata: { kind: 'VALIDATION_PENDING', campaignId: 'camp-1', submissionIds: ['sub-1'] } };
    const { handler, notifications, prisma } = setup({ validators: [VALIDATORS[0]], existing });
    await handler(event);
    expect(prisma.notification.update).not.toHaveBeenCalled();
    expect(notifications.send).not.toHaveBeenCalled();
  });

  it('does nothing when the collector has no validator', async () => {
    const { handler, notifications } = setup({ validators: [] });
    await handler(event);
    expect(notifications.send).not.toHaveBeenCalled();
  });

  it('ignores events without a submission or a submitter', async () => {
    const { handler, prisma } = setup();
    await handler({ campaignId: 'camp-1' });
    expect(prisma.$queryRawUnsafe).not.toHaveBeenCalled();
  });
});

describe('validationPendingText', () => {
  it('shortens long submitter lists', () => {
    const { body } = validationPendingText('en', 5, ['A', 'B', 'C', 'D', 'E'], null);
    expect(body).toBe('5 fiches submitted by A, B, C +2 await your validation.');
  });
});
