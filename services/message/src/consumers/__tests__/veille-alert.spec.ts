import { NotificationChannel, TOPIC_AU_VEILLE_SIGNAL_CREATED } from '@aris/shared-types';
import { NotificationConsumer } from '../notification.consumer';

function setup() {
  const kafka = { subscribe: vi.fn().mockResolvedValue({}), disconnectAll: vi.fn() };
  const notifications = { send: vi.fn().mockResolvedValue({ data: { id: 'n1' } }) };
  const prisma = {
    tenant: { findMany: vi.fn().mockResolvedValue([{ id: 'ke-tenant', parentId: 'igad-tenant' }]) },
    user: { findMany: vi.fn().mockResolvedValue([{ id: 'u1', tenantId: 'au-tenant' }, { id: 'u2', tenantId: 'ke-tenant' }]) },
  };
  const consumer = new NotificationConsumer(kafka as any, notifications as any, {} as any, {} as any, undefined, prisma as any);
  const handler = async (payload: unknown) => {
    await consumer.start();
    const call = kafka.subscribe.mock.calls.find((c: any[]) => c[0].topic === TOPIC_AU_VEILLE_SIGNAL_CREATED);
    await call![1](payload, {});
  };
  return { handler, notifications, prisma };
}

const signal = { id: 's1', domain: 'animal-health', countries: ['ke'], url: 'https://example.org/a', title: 'Rift Valley fever in Kenya' };

describe('veille alerts', () => {
  it('notifies continental users and the users of the country and its REC for an alert', async () => {
    const { handler, notifications, prisma } = setup();
    await handler({ ...signal, severity: 3, priority: 40 });

    expect(prisma.tenant.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { level: 'MEMBER_STATE', countryCode: { in: ['KE'] } } }));
    const where = prisma.user.findMany.mock.calls[0][0].where;
    expect(where.OR).toEqual([{ tenant: { level: 'CONTINENTAL' } }, { tenantId: { in: ['ke-tenant', 'igad-tenant'] } }]);
    expect(notifications.send).toHaveBeenCalledTimes(2);
    const [message] = notifications.send.mock.calls[0];
    expect(message.channel).toBe(NotificationChannel.IN_APP);
    expect(message.subject).toContain('(KE)');
    expect(message.body).toContain('/veille?signal=s1');
  });

  it('notifies on a high priority even without the alert severity', async () => {
    const { handler, notifications } = setup();
    await handler({ ...signal, severity: 1, priority: 65 });
    expect(notifications.send).toHaveBeenCalledTimes(2);
  });

  it('ignores ordinary signals', async () => {
    const { handler, notifications, prisma } = setup();
    await handler({ ...signal, severity: 2, priority: 40 });
    expect(prisma.user.findMany).not.toHaveBeenCalled();
    expect(notifications.send).not.toHaveBeenCalled();
  });

  it('only notifies continental users when no country is named', async () => {
    const { handler, prisma } = setup();
    await handler({ ...signal, countries: [], severity: 3, priority: 50 });
    expect(prisma.tenant.findMany).not.toHaveBeenCalled();
    expect(prisma.user.findMany.mock.calls[0][0].where.OR).toEqual([{ tenant: { level: 'CONTINENTAL' } }]);
  });
});
