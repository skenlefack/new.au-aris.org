import type { PrismaClient } from '@prisma/client';
import { NotificationChannel } from '@aris/shared-types';
import type { NotificationService } from './notification.service';

/** metadata.kind of the reminder sent to validators with too many fiches waiting. */
export const VALIDATION_BACKLOG = 'VALIDATION_BACKLOG';

/** A validator is reminded when more than this many fiches wait for them. */
export const BACKLOG_THRESHOLD = Number(process.env['BACKLOG_REMINDER_THRESHOLD'] ?? 25);

export interface ValidatorBacklog {
  userId: string;
  tenantId: string;
  locale: string;
  firstName: string | null;
  total: number;
  campaigns: Array<{ name: string; count: number }>;
}

function webUrl(): string {
  return process.env['NODE_ENV'] === 'staging' ? 'https://test.au-aris.org' : 'https://au-aris.org';
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

function pickLocalized(names: unknown, locale: string): string | null {
  if (typeof names === 'string') return names || null;
  if (!names || typeof names !== 'object') return null;
  const n = names as Record<string, string>;
  // Untranslated languages are stored as "" — fall through them.
  return n[locale] || n['en'] || n['fr'] || Object.values(n).find((v) => typeof v === 'string' && v) || null;
}

const TEXT: Record<string, {
  subject: (n: number) => string;
  hello: (name: string | null) => string;
  intro: (n: number) => string;
  campaign: string;
  fiches: string;
  button: string;
  footer: string;
}> = {
  en: {
    subject: (n) => `${n} fiches await your validation`,
    hello: (name) => `Hello${name ? ` ${name}` : ''},`,
    intro: (n) => `${n} fiches submitted by the collectors you validate are waiting for your validation.`,
    campaign: 'Campaign', fiches: 'Fiches',
    button: 'Validate the fiches',
    footer: `You receive this reminder each working day while more than ${BACKLOG_THRESHOLD} fiches wait for you.`,
  },
  fr: {
    subject: (n) => `${n} fiches attendent votre validation`,
    hello: (name) => `Bonjour${name ? ` ${name}` : ''},`,
    intro: (n) => `${n} fiches soumises par les collecteurs que vous validez attendent votre validation.`,
    campaign: 'Campagne', fiches: 'Fiches',
    button: 'Valider les fiches',
    footer: `Vous recevez ce rappel chaque jour ouvré tant que plus de ${BACKLOG_THRESHOLD} fiches vous attendent.`,
  },
  pt: {
    subject: (n) => `${n} fichas aguardam a sua validação`,
    hello: (name) => `Olá${name ? ` ${name}` : ''},`,
    intro: (n) => `${n} fichas enviadas pelos coletores que valida aguardam a sua validação.`,
    campaign: 'Campanha', fiches: 'Fichas',
    button: 'Validar as fichas',
    footer: `Recebe este lembrete em cada dia útil enquanto mais de ${BACKLOG_THRESHOLD} fichas aguardarem por si.`,
  },
  ar: {
    subject: (n) => `${n} استمارة بانتظار تحققك`,
    hello: (name) => `مرحباً${name ? ` ${name}` : ''}،`,
    intro: (n) => `${n} استمارة أرسلها الجامعون الذين تتحقق من بياناتهم بانتظار تحققك.`,
    campaign: 'الحملة', fiches: 'الاستمارات',
    button: 'التحقق من الاستمارات',
    footer: `تتلقى هذا التذكير كل يوم عمل طالما أن أكثر من ${BACKLOG_THRESHOLD} استمارة بانتظارك.`,
  },
};

/** In-app subject/body and email HTML of the reminder, in the validator's language. */
export function backlogMessage(b: ValidatorBacklog): { subject: string; body: string; html: string } {
  const t = TEXT[b.locale] ?? TEXT['en'];
  const rtl = b.locale === 'ar';
  const link = `${webUrl()}/workflow`;
  const lines = b.campaigns.map((c) => `${c.name}: ${c.count}`).join(' · ');
  const rows = b.campaigns
    .map((c) => `<tr><td style="padding:8px;border-bottom:1px solid #f3f4f6">${escapeHtml(c.name)}</td>`
      + `<td style="padding:8px;border-bottom:1px solid #f3f4f6;text-align:${rtl ? 'left' : 'right'};font-weight:600">${c.count}</td></tr>`)
    .join('');
  const html = `
    <div dir="${rtl ? 'rtl' : 'ltr'}" style="font-family:sans-serif;max-width:600px;margin:0 auto">
      <div style="background:#1e40af;padding:24px;border-radius:8px 8px 0 0">
        <h2 style="color:#fff;margin:0">${escapeHtml(t.subject(b.total))}</h2>
      </div>
      <div style="padding:24px;border:1px solid #e5e7eb;border-top:none;border-radius:0 0 8px 8px">
        <p>${escapeHtml(t.hello(b.firstName))}</p>
        <p>${escapeHtml(t.intro(b.total))}</p>
        <table style="width:100%;border-collapse:collapse;margin:16px 0">
          <tr><th style="padding:8px;text-align:${rtl ? 'right' : 'left'};color:#6b7280">${t.campaign}</th>`
      + `<th style="padding:8px;text-align:${rtl ? 'left' : 'right'};color:#6b7280">${t.fiches}</th></tr>
          ${rows}
        </table>
        <p><a href="${link}" style="display:inline-block;background:#1e40af;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none">${t.button}</a></p>
        <p style="color:#9ca3af;font-size:12px;margin-top:24px">${t.footer}<br>ARIS — Animal Resources Information System (AU-IBAR)</p>
      </div>
    </div>`;
  return { subject: t.subject(b.total), body: `${t.intro(b.total)} ${lines}`, html };
}

/**
 * Reminds validators who have more than BACKLOG_THRESHOLD fiches waiting (fiches SUBMITTED by the
 * collectors of their validation chain), in-app and by email. Run each working day: the in-app
 * reminder is kept up to date rather than repeated, and nobody gets more than one email a day.
 */
export class BacklogReminderService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly notificationService: NotificationService,
  ) {}

  async findBacklogs(threshold = BACKLOG_THRESHOLD): Promise<ValidatorBacklog[]> {
    const rows: Array<{
      id: string; tenant_id: string; locale: string | null; first_name: string | null; campaign: unknown; pending: number;
    }> = await (this.prisma as any).$queryRawUnsafe(
      `SELECT v.id, v.tenant_id, v.locale, v.first_name,
              COALESCE(cc.name, to_jsonb(lc.name)) AS campaign, count(DISTINCT s.id)::int AS pending
         FROM public.submissions s
         JOIN public.collecte_validation_chains c ON c.user_id = s.submitted_by AND c.is_active
         JOIN public.users v ON v.id = c.validator_id AND v.is_active AND v.id <> s.submitted_by
         LEFT JOIN public.collection_campaigns cc ON cc.id = s.campaign_id
         LEFT JOIN public.campaigns lc ON lc.id = s.campaign_id
        WHERE s.status = 'SUBMITTED'
        GROUP BY v.id, v.tenant_id, v.locale, v.first_name, s.campaign_id, cc.name, lc.name`,
    );

    const byUser = new Map<string, ValidatorBacklog>();
    for (const r of rows) {
      const locale = r.locale ?? 'en';
      const entry = byUser.get(r.id) ?? {
        userId: r.id, tenantId: r.tenant_id, locale, firstName: r.first_name, total: 0, campaigns: [],
      };
      entry.total += r.pending;
      entry.campaigns.push({ name: pickLocalized(r.campaign, locale) ?? '—', count: r.pending });
      byUser.set(r.id, entry);
    }
    return [...byUser.values()]
      .filter((b) => b.total > threshold)
      .map((b) => ({ ...b, campaigns: b.campaigns.sort((x, y) => y.count - x.count) }));
  }

  async run(threshold = BACKLOG_THRESHOLD): Promise<{ reminded: number; emails: number }> {
    const db = this.prisma as any;
    const backlogs = await this.findBacklogs(threshold);
    let emails = 0;

    for (const b of backlogs) {
      try {
        const msg = backlogMessage(b);
        const metadata = { kind: VALIDATION_BACKLOG, total: b.total, link: '/workflow' };

        const existing = await db.notification.findFirst({
          where: { userId: b.userId, channel: NotificationChannel.IN_APP, readAt: null, metadata: { path: ['kind'], equals: VALIDATION_BACKLOG } },
          orderBy: { createdAt: 'desc' },
        });
        if (existing) {
          await db.notification.update({
            where: { id: existing.id },
            data: { subject: msg.subject, body: msg.body, metadata, createdAt: new Date() },
          });
        } else {
          await this.notificationService.send(
            { userId: b.userId, channel: NotificationChannel.IN_APP, subject: msg.subject, body: msg.body, metadata },
            b.tenantId,
          );
        }

        const startOfDay = new Date();
        startOfDay.setUTCHours(0, 0, 0, 0);
        // Only emails that went out count: a failed one is retried on the next run.
        const emailedToday = await db.notification.count({
          where: {
            userId: b.userId, channel: NotificationChannel.EMAIL, createdAt: { gte: startOfDay },
            status: { in: ['SENT', 'DELIVERED'] },
            metadata: { path: ['kind'], equals: VALIDATION_BACKLOG },
          },
        });
        if (emailedToday === 0) {
          const sent = await this.notificationService.send(
            { userId: b.userId, channel: NotificationChannel.EMAIL, subject: `[ARIS] ${msg.subject}`, body: msg.html, metadata },
            b.tenantId,
          );
          if (sent?.data?.status === 'SENT' || sent?.data?.status === 'DELIVERED') emails++;
        }
      } catch (err) {
        console.error(`[BacklogReminder] Reminder failed for user ${b.userId}:`, err);
      }
    }

    console.log(`[BacklogReminder] ${backlogs.length} validators over ${threshold} pending fiches, ${emails} emails sent`);
    return { reminded: backlogs.length, emails };
  }
}
