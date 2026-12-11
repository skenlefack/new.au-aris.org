import { NotificationChannel } from '@aris/shared-types';
import { BacklogReminderService, backlogMessage } from '../backlog-reminder.service';

const ROWS = [
  // validator over the threshold across two campaigns
  { id: 'val-rw', tenant_id: 't-rw', locale: 'fr', first_name: 'Evodie', campaign: { en: 'Disease Mapping', fr: 'Cartographie' }, pending: 20 },
  { id: 'val-rw', tenant_id: 't-rw', locale: 'fr', first_name: 'Evodie', campaign: 'Legacy survey', pending: 10 },
  // validator under the threshold
  { id: 'val-sd', tenant_id: 't-sd', locale: 'en', first_name: 'Nada', campaign: { en: 'Disease Mapping' }, pending: 25 },
];

function setup(opts: { existing?: unknown; emailedToday?: number } = {}) {
  const prisma = {
    $queryRawUnsafe: vi.fn().mockResolvedValue(ROWS),
    notification: {
      findFirst: vi.fn().mockResolvedValue(opts.existing ?? null),
      update: vi.fn().mockResolvedValue({}),
      count: vi.fn().mockResolvedValue(opts.emailedToday ?? 0),
    },
  };
  const notifications = { send: vi.fn().mockResolvedValue({ data: { id: 'n1', status: 'SENT' } }) };
  return { service: new BacklogReminderService(prisma as any, notifications as any), prisma, notifications };
}

describe('BacklogReminderService', () => {
  it('only keeps validators with more than 25 fiches, summed over their campaigns', async () => {
    const { service } = setup();
    const backlogs = await service.findBacklogs();
    expect(backlogs).toHaveLength(1);
    expect(backlogs[0]).toMatchObject({
      userId: 'val-rw', total: 30,
      campaigns: [{ name: 'Cartographie', count: 20 }, { name: 'Legacy survey', count: 10 }],
    });
  });

  it('sends the reminder in-app and by email, in the validator tenant', async () => {
    const { service, notifications } = setup();
    const result = await service.run();

    expect(result).toEqual({ reminded: 1, emails: 1 });
    const [inApp, inAppTenant] = notifications.send.mock.calls[0];
    expect(inAppTenant).toBe('t-rw');
    expect(inApp).toMatchObject({ userId: 'val-rw', channel: NotificationChannel.IN_APP, subject: '30 fiches attendent votre validation' });
    expect(inApp.metadata).toEqual({ kind: 'VALIDATION_BACKLOG', total: 30, link: '/workflow' });

    const [email] = notifications.send.mock.calls[1];
    expect(email.channel).toBe(NotificationChannel.EMAIL);
    expect(email.subject).toBe('[ARIS] 30 fiches attendent votre validation');
    expect(email.body).toContain('https://au-aris.org/workflow');
    expect(email.body).toContain('Bonjour Evodie');
  });

  it('refreshes an unread reminder instead of adding one, and emails at most once a day', async () => {
    const { service, prisma, notifications } = setup({ existing: { id: 'n-old' }, emailedToday: 1 });
    const result = await service.run();

    expect(prisma.notification.update.mock.calls[0][0]).toMatchObject({ where: { id: 'n-old' }, data: { subject: '30 fiches attendent votre validation' } });
    expect(notifications.send).not.toHaveBeenCalled();
    expect(result.emails).toBe(0);
  });

  it('does not count an email that failed, and only delivered emails block today', async () => {
    const { service, prisma, notifications } = setup();
    notifications.send
      .mockResolvedValueOnce({ data: { id: 'in-app', status: 'SENT' } })
      .mockResolvedValueOnce({ data: { id: 'mail', status: 'FAILED' } });
    const result = await service.run();
    expect(result.emails).toBe(0);
    expect(prisma.notification.count.mock.calls[0][0].where.status).toEqual({ in: ['SENT', 'DELIVERED'] });
  });

  it('keeps going when one validator fails', async () => {
    const { service, notifications } = setup();
    notifications.send.mockRejectedValueOnce(new Error('smtp down'));
    await expect(service.run(5)).resolves.toMatchObject({ reminded: 2 });
  });
});

describe('backlogMessage', () => {
  it('escapes campaign names in the email', () => {
    const { html } = backlogMessage({
      userId: 'u', tenantId: 't', locale: 'en', firstName: null, total: 40, campaigns: [{ name: '<b>X</b>', count: 40 }],
    });
    expect(html).toContain('&lt;b&gt;X&lt;/b&gt;');
    expect(html).not.toContain('<b>X</b>');
  });

  it('writes Arabic right to left', () => {
    const { html } = backlogMessage({ userId: 'u', tenantId: 't', locale: 'ar', firstName: null, total: 30, campaigns: [] });
    expect(html).toContain('dir="rtl"');
  });
});
