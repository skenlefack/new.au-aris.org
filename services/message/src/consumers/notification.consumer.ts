import type { StandaloneKafkaConsumer } from '@aris/kafka-client';
import {
  NotificationChannel,
  TOPIC_AU_WORKFLOW_VALIDATION_APPROVED,
  TOPIC_AU_WORKFLOW_VALIDATION_REJECTED,
  TOPIC_AU_WORKFLOW_VALIDATION_SUBMITTED,
  TOPIC_AU_WORKFLOW_VALIDATION_ESCALATED,
  TOPIC_AU_QUALITY_RECORD_REJECTED,
  TOPIC_AU_QUALITY_CORRECTION_OVERDUE,
  TOPIC_MS_COLLECTE_FORM_SUBMITTED,
  TOPIC_SYS_CREDENTIAL_USER_CREATED,
  TOPIC_SYS_CREDENTIAL_PASSWORD_RESET,
  TOPIC_SYS_CREDENTIAL_NEW_DEVICE_LOGIN,
  TOPIC_AU_KNOWLEDGE_PUBLICATION_SUBMITTED,
  TOPIC_AU_KNOWLEDGE_PUBLICATION_APPROVED,
  TOPIC_AU_KNOWLEDGE_PUBLICATION_REJECTED,
  TOPIC_AU_KNOWLEDGE_PUBLICATION_PUBLISHED,
  TOPIC_AU_KNOWLEDGE_CATEGORY_SUBMITTED,
  TOPIC_AU_KNOWLEDGE_CATEGORY_APPROVED,
  TOPIC_AU_KNOWLEDGE_CATEGORY_REJECTED,
  TOPIC_SYS_SUPPORT_TICKET_CREATED,
  TOPIC_SYS_SUPPORT_TICKET_UPDATED,
  TOPIC_AU_VEILLE_SIGNAL_CREATED,
} from '@aris/shared-types';
import type { PrismaClient } from '@prisma/client';
import type { NotificationService } from '../services/notification.service';
import type { TemplateEngine } from '../services/template-engine';
import type { PreferencesService } from '../services/preferences.service';
import type { MessageChannel } from '../services/channel.interface';

const GROUP_ID = 'message-service-notifications';
const DEFAULT_LOCALE = 'en';

/** Veille signals at or above this priority (or with severity 3) raise an in-app alert. */
const VEILLE_ALERT_PRIORITY = Number(process.env['VEILLE_ALERT_PRIORITY'] ?? 60);
/** Roles that triage veille signals: continental users see every signal, REC and national users their countries. */
const VEILLE_TRIAGE_ROLES = ['SUPER_ADMIN', 'CONTINENTAL_ADMIN', 'VEILLE_MANAGER', 'VEILLE_ANALYST', 'REC_ADMIN', 'NATIONAL_ADMIN', 'DATA_STEWARD'];

/** metadata.kind of the in-app notification telling a validator that fiches await validation. */
const VALIDATION_PENDING = 'VALIDATION_PENDING';

function pickLocalized(names: Record<string, string> | null, locale: string): string | null {
  if (!names) return null;
  // Untranslated languages are stored as "" — fall through them.
  return names[locale] || names['en'] || names['fr'] || Object.values(names).find((v) => typeof v === 'string' && v) || null;
}

/** Subject and body of the "fiches to validate" notification, in the validator's language. */
export function validationPendingText(
  locale: string,
  count: number,
  submitters: string[],
  campaignName: string | null,
): { subject: string; body: string } {
  const who = submitters.length > 3
    ? `${submitters.slice(0, 3).join(', ')} +${submitters.length - 3}`
    : submitters.join(', ');
  const campaign = campaignName ?? '';
  switch (locale) {
    case 'fr':
      return {
        subject: `${count} fiche${count > 1 ? 's' : ''} à valider${campaign ? ` — ${campaign}` : ''}`,
        body: `${count > 1 ? `${count} fiches soumises` : '1 fiche soumise'} par ${who} ${count > 1 ? 'attendent' : 'attend'} votre validation${campaign ? ` (campagne ${campaign})` : ''}.`,
      };
    case 'pt':
      return {
        subject: `${count} ficha${count > 1 ? 's' : ''} para validar${campaign ? ` — ${campaign}` : ''}`,
        body: `${count > 1 ? `${count} fichas enviadas` : '1 ficha enviada'} por ${who} ${count > 1 ? 'aguardam' : 'aguarda'} a sua validação${campaign ? ` (campanha ${campaign})` : ''}.`,
      };
    case 'ar':
      return {
        subject: `${count} استمارة بانتظار التحقق${campaign ? ` — ${campaign}` : ''}`,
        body: `${count} استمارة أرسلها ${who} بانتظار تحققك${campaign ? ` (حملة ${campaign})` : ''}.`,
      };
    default:
      return {
        subject: `${count} fiche${count > 1 ? 's' : ''} to validate${campaign ? ` — ${campaign}` : ''}`,
        body: `${count > 1 ? `${count} fiches` : '1 fiche'} submitted by ${who} ${count > 1 ? 'await' : 'awaits'} your validation${campaign ? ` (campaign ${campaign})` : ''}.`,
      };
  }
}

/**
 * RBAC mapping: which roles should be notified at each workflow level.
 * Mirrors LEVEL_ROLES from workflow service entities.
 */
const LEVEL_ROLES: Record<string, readonly string[]> = {
  NATIONAL_TECHNICAL: ['DATA_STEWARD', 'NATIONAL_ADMIN'],
  NATIONAL_OFFICIAL: ['NATIONAL_ADMIN', 'WAHIS_FOCAL_POINT'],
  REC_HARMONIZATION: ['REC_ADMIN', 'DATA_STEWARD'],
  CONTINENTAL_PUBLICATION: ['CONTINENTAL_ADMIN', 'SUPER_ADMIN'],
};

export class NotificationConsumer {
  constructor(
    private readonly kafkaConsumer: StandaloneKafkaConsumer,
    private readonly notificationService: NotificationService,
    private readonly templateEngine: TemplateEngine,
    private readonly preferencesService: PreferencesService,
    private readonly emailChannel?: MessageChannel,
    private readonly prisma?: PrismaClient,
  ) {}

  async start(): Promise<void> {
    await Promise.all([
      this.subscribeWorkflowApproved(),
      this.subscribeWorkflowRejected(),
      this.subscribeWorkflowSubmitted(),
      this.subscribeWorkflowEscalated(),
      this.subscribeQualityRejected(),
      this.subscribeCorrectionOverdue(),
      this.subscribeFormSubmitted(),
      this.subscribeUserCreated(),
      this.subscribePasswordReset(),
      this.subscribeNewDeviceLogin(),
      this.subscribeKnowledgeSubmitted(),
      this.subscribeKnowledgeApproved(),
      this.subscribeKnowledgeRejected(),
      this.subscribeKnowledgePublished(),
      this.subscribeKnowledgeCategorySubmitted(),
      this.subscribeKnowledgeCategoryApproved(),
      this.subscribeKnowledgeCategoryRejected(),
      this.subscribeSupportTicketCreated(),
      this.subscribeSupportTicketUpdated(),
      this.subscribeVeilleSignalCreated(),
    ]);
    console.log('All notification consumers subscribed');
  }

  async stop(): Promise<void> {
    await this.kafkaConsumer.disconnectAll();
  }

  /**
   * Look up the user's preferred locale from the DB.
   * Falls back to 'en' if not found or on error.
   */
  private async getUserLocale(userId: string): Promise<string> {
    if (!this.prisma) return DEFAULT_LOCALE;
    try {
      const user = await (this.prisma as any).user.findUnique({
        where: { id: userId },
        select: { locale: true },
      });
      return user?.locale ?? DEFAULT_LOCALE;
    } catch {
      return DEFAULT_LOCALE;
    }
  }

  private async sendToPreferredChannels(
    userId: string,
    tenantId: string,
    eventType: string,
    data: Record<string, unknown>,
    inAppFallbackBody: string,
  ): Promise<void> {
    // Resolve user locale if not already present in data
    if (!data['locale']) {
      data['locale'] = await this.getUserLocale(userId);
    }

    const channels = await this.preferencesService.getChannelsForEvent(userId, tenantId, eventType);

    if (channels.email) {
      const rendered = this.templateEngine.renderEmail(eventType as any, data);
      await this.notificationService.send(
        { userId, channel: NotificationChannel.EMAIL, subject: rendered.subject, body: rendered.html },
        tenantId,
      );
    }

    if (channels.sms) {
      const smsBody = this.templateEngine.renderSms(eventType as any, data);
      await this.notificationService.send(
        { userId, channel: NotificationChannel.SMS, subject: (data['subject'] as string) ?? eventType, body: smsBody },
        tenantId,
      );
    }

    if (channels.inApp) {
      const subject = this.templateEngine.renderSubject(eventType as any, data);
      await this.notificationService.send(
        { userId, channel: NotificationChannel.IN_APP, subject, body: inAppFallbackBody },
        tenantId,
      );
    }

    if (channels.whatsapp) {
      const msgBody = this.templateEngine.renderSms(eventType as any, data);
      await this.notificationService.send(
        { userId, channel: NotificationChannel.WHATSAPP, subject: (data['subject'] as string) ?? eventType, body: msgBody },
        tenantId,
      );
    }

    if (channels.telegram) {
      const msgBody = this.templateEngine.renderSms(eventType as any, data);
      await this.notificationService.send(
        { userId, channel: NotificationChannel.TELEGRAM, subject: (data['subject'] as string) ?? eventType, body: msgBody },
        tenantId,
      );
    }
  }

  private async subscribeWorkflowApproved(): Promise<void> {
    await this.kafkaConsumer.subscribe({ topic: TOPIC_AU_WORKFLOW_VALIDATION_APPROVED, groupId: GROUP_ID }, async (payload) => {
      const data = payload as any;
      const templateData = {
        entityType: data.entityType, entityId: data.recordId, recordId: data.recordId,
        level: data.level, dashboardUrl: process.env['DASHBOARD_URL'] ?? 'https://au-aris.org/dashboard',
      };
      await this.sendToPreferredChannels(data.submittedBy, data.tenantId, 'WORKFLOW_APPROVED', templateData,
        `Your ${data.entityType} submission (${data.recordId}) has been approved at validation level ${data.level}.`);
    });
  }

  private async subscribeWorkflowRejected(): Promise<void> {
    await this.kafkaConsumer.subscribe({ topic: TOPIC_AU_WORKFLOW_VALIDATION_REJECTED, groupId: GROUP_ID }, async (payload) => {
      const data = payload as any;
      const templateData = {
        entityType: data.entityType, entityId: data.recordId, recordId: data.recordId, level: data.level, reason: data.reason,
        correctionUrl: `${process.env['DASHBOARD_URL'] ?? 'https://au-aris.org/dashboard'}/corrections/${data.recordId}`,
      };
      await this.sendToPreferredChannels(data.submittedBy, data.tenantId, 'WORKFLOW_REJECTED', templateData,
        `Your ${data.entityType} submission (${data.recordId}) was rejected at level ${data.level}. Reason: ${data.reason}`);
    });
  }

  /**
   * Workflow SUBMITTED — notify Level 1 validators (DATA_STEWARD + NATIONAL_ADMIN)
   * in the same tenant so they know a new submission is awaiting validation.
   */
  private async subscribeWorkflowSubmitted(): Promise<void> {
    await this.kafkaConsumer.subscribe(
      { topic: TOPIC_AU_WORKFLOW_VALIDATION_SUBMITTED, groupId: GROUP_ID },
      async (payload) => {
        const data = payload as any;
        const tenantId = data.tenant_id ?? data.tenantId;
        const entityType = data.entity_type ?? data.entityType ?? 'record';
        const entityId = data.entity_id ?? data.entityId ?? data.id;
        const domain = data.domain ?? '';
        const currentLevel = data.current_level ?? data.currentLevel ?? 'NATIONAL_TECHNICAL';
        const campaignId = data.campaign_id ?? data.campaignId ?? null;

        if (!tenantId || !this.prisma) {
          console.warn('[NotificationConsumer] Missing tenantId or prisma — cannot notify validators for SUBMITTED');
          return;
        }

        // Resolve roles for the current level (Level 1 on initial submission)
        const targetRoles = LEVEL_ROLES[currentLevel] ?? LEVEL_ROLES['NATIONAL_TECHNICAL'];

        const dashboardUrl = process.env['DASHBOARD_URL'] ?? 'https://au-aris.org';
        const reviewUrl = `${dashboardUrl}/workflow`;
        const body = `A new ${entityType} submission${domain ? ` (${domain})` : ''} is awaiting validation at level ${currentLevel}.${campaignId ? ` Campaign: ${campaignId}` : ''}\n\n${reviewUrl}`;

        try {
          const validators = await (this.prisma as any).user.findMany({
            where: {
              tenantId,
              role: { in: [...targetRoles] },
              isActive: true,
            },
            select: { id: true, tenantId: true },
          });

          for (const v of validators) {
            await this.notificationService.send(
              {
                userId: v.id,
                channel: NotificationChannel.IN_APP,
                subject: `New submission awaiting validation: ${entityType}`,
                body,
              },
              v.tenantId,
            );
          }

          if (validators.length > 0) {
            console.log(`[WORKFLOW_SUBMITTED] Notified ${validators.length} validators in tenant ${tenantId}`);
          }
        } catch (err) {
          console.error('[NotificationConsumer] Failed to notify validators for SUBMITTED:', err);
        }
      },
    );
  }

  /**
   * Workflow ESCALATED — SLA breached, notify validators at the escalated-to level.
   * The event payload includes `toLevel` indicating which level now owns the instance.
   */
  private async subscribeWorkflowEscalated(): Promise<void> {
    await this.kafkaConsumer.subscribe(
      { topic: TOPIC_AU_WORKFLOW_VALIDATION_ESCALATED, groupId: GROUP_ID },
      async (payload) => {
        const data = payload as any;
        const tenantId = data.tenant_id ?? data.tenantId;
        const entityType = data.entity_type ?? data.entityType ?? 'record';
        const entityId = data.entity_id ?? data.entityId ?? data.instanceId;
        const fromLevel = data.fromLevel ?? data.from_level ?? 'NATIONAL_TECHNICAL';
        const toLevel = data.toLevel ?? data.to_level ?? 'NATIONAL_OFFICIAL';
        const reason = data.reason ?? 'SLA deadline breached';

        if (!tenantId || !this.prisma) {
          console.warn('[NotificationConsumer] Missing tenantId or prisma — cannot notify validators for ESCALATED');
          return;
        }

        const targetRoles = LEVEL_ROLES[toLevel] ?? LEVEL_ROLES['NATIONAL_OFFICIAL'];

        const dashboardUrl = process.env['DASHBOARD_URL'] ?? 'https://au-aris.org';
        const reviewUrl = `${dashboardUrl}/workflow`;
        const body = `A ${entityType} submission has been escalated from ${fromLevel} to ${toLevel}. Reason: ${reason}\n\n${reviewUrl}`;

        try {
          const validators = await (this.prisma as any).user.findMany({
            where: {
              tenantId,
              role: { in: [...targetRoles] },
              isActive: true,
            },
            select: { id: true, tenantId: true },
          });

          for (const v of validators) {
            await this.notificationService.send(
              {
                userId: v.id,
                channel: NotificationChannel.IN_APP,
                subject: `Escalated submission requires attention: ${entityType}`,
                body,
              },
              v.tenantId,
            );
          }

          if (validators.length > 0) {
            console.log(`[WORKFLOW_ESCALATED] Notified ${validators.length} validators at level ${toLevel} in tenant ${tenantId}`);
          }
        } catch (err) {
          console.error('[NotificationConsumer] Failed to notify validators for ESCALATED:', err);
        }
      },
    );
  }

  private async subscribeQualityRejected(): Promise<void> {
    await this.kafkaConsumer.subscribe({ topic: TOPIC_AU_QUALITY_RECORD_REJECTED, groupId: GROUP_ID }, async (payload) => {
      const data = payload as any;
      const templateData = {
        entityType: data.entityType, recordId: data.recordId, violations: data.violations,
        violationCount: data.violations.length,
        correctionUrl: `${process.env['DASHBOARD_URL'] ?? 'https://au-aris.org/dashboard'}/corrections/${data.recordId}`,
      };
      await this.sendToPreferredChannels(data.dataStewardId, data.tenantId, 'QUALITY_FAILED', templateData,
        `Record ${data.recordId} (${data.entityType}) failed quality gates: ${data.violations.join(', ')}. Please review and correct.`);
    });
  }

  private async subscribeCorrectionOverdue(): Promise<void> {
    await this.kafkaConsumer.subscribe({ topic: TOPIC_AU_QUALITY_CORRECTION_OVERDUE, groupId: GROUP_ID }, async (payload) => {
      const data = payload as any;
      const templateData = {
        entityType: data.entityType, recordId: data.recordId, daysOverdue: data.daysOverdue,
        deadline: new Date().toISOString(),
        correctionUrl: `${process.env['DASHBOARD_URL'] ?? 'https://au-aris.org/dashboard'}/corrections/${data.recordId}`,
      };
      await this.sendToPreferredChannels(data.dataStewardId, data.tenantId, 'CORRECTION_OVERDUE', templateData,
        `Record ${data.recordId} (${data.entityType}) correction is ${data.daysOverdue} days overdue. Please take action.`);
      if (data.supervisorId) {
        await this.sendToPreferredChannels(data.supervisorId, data.tenantId, 'CORRECTION_OVERDUE',
          { ...templateData, isSupervisorEscalation: true },
          `ESCALATION: Record ${data.recordId} (${data.entityType}) correction is ${data.daysOverdue} days overdue.`);
      }
    });
  }

  /**
   * Fiche submitted (web, import, mobile sync or resubmission after correction) — tell the
   * collector's validators. They are the active validators of the collector's validation chain,
   * the same people who see the fiche under "To review" on /workflow. One unread notification per
   * validator and campaign is kept up to date, so a sync of 50 fiches does not raise 50 alerts.
   */
  private async subscribeFormSubmitted(): Promise<void> {
    await this.kafkaConsumer.subscribe({ topic: TOPIC_MS_COLLECTE_FORM_SUBMITTED, groupId: GROUP_ID }, async (payload) => {
      const data = payload as any;
      const submissionId: string | undefined = data?.submissionId;
      const submittedBy: string | undefined = data?.submittedBy;
      const campaignId: string | null = data?.campaignId ?? null;
      if (!submissionId || !submittedBy || !this.prisma) return;
      try {
        await this.notifyValidators(submissionId, submittedBy, campaignId);
      } catch (err) {
        console.error(`[NotificationConsumer] Failed to notify validators of submission ${submissionId}:`, err);
      }
    });
  }

  private async notifyValidators(submissionId: string, submittedBy: string, campaignId: string | null): Promise<void> {
    const db = this.prisma as any;
    const validators: Array<{ id: string; tenant_id: string; locale: string | null }> = await db.$queryRawUnsafe(
      `SELECT DISTINCT u.id, u.tenant_id, u.locale
         FROM public.collecte_validation_chains c
         JOIN public.users u ON u.id = c.validator_id
        WHERE c.user_id = $1::uuid AND c.is_active AND u.is_active AND u.id <> $1::uuid`,
      submittedBy,
    );
    if (validators.length === 0) return;

    const [submitter]: Array<{ name: string | null }> = await db.$queryRawUnsafe(
      `SELECT NULLIF(trim(coalesce(first_name, '') || ' ' || coalesce(last_name, '')), '') AS name
         FROM public.users WHERE id = $1::uuid`,
      submittedBy,
    );
    const submitterName = submitter?.name ?? 'A collector';
    const campaignNames = campaignId ? await this.campaignNames(campaignId) : null;

    for (const v of validators) {
      const locale = v.locale ?? DEFAULT_LOCALE;
      const campaignName = pickLocalized(campaignNames, locale);
      const existing = await db.notification.findFirst({
        where: {
          userId: v.id,
          channel: NotificationChannel.IN_APP,
          readAt: null,
          AND: [
            { metadata: { path: ['kind'], equals: VALIDATION_PENDING } },
            { metadata: { path: ['campaignId'], equals: campaignId ?? '' } },
          ],
        },
        orderBy: { createdAt: 'desc' },
      });

      const previous = (existing?.metadata ?? {}) as { submissionIds?: string[]; submitters?: string[]; count?: number };
      const submissionIds = previous.submissionIds ?? [];
      if (submissionIds.includes(submissionId)) continue; // event redelivered
      const allIds = [...submissionIds, submissionId];
      // Only the last 200 ids are kept, so the running count is the reference.
      const count = (previous.count ?? submissionIds.length) + 1;
      const submitters = [...new Set([...(previous.submitters ?? []), submitterName])];
      const text = validationPendingText(locale, count, submitters, campaignName);
      const metadata = {
        kind: VALIDATION_PENDING,
        campaignId: campaignId ?? '',
        submissionIds: allIds.slice(-200),
        count,
        submitters: submitters.slice(0, 20),
        link: '/workflow',
      };

      if (existing) {
        // Bring it back to the top of the list with the new count.
        await db.notification.update({
          where: { id: existing.id },
          data: { subject: text.subject, body: text.body, metadata, createdAt: new Date() },
        });
      } else {
        await this.notificationService.send(
          { userId: v.id, channel: NotificationChannel.IN_APP, subject: text.subject, body: text.body, metadata },
          v.tenant_id,
        );
      }
    }
  }

  /** Campaign name per language: collection campaigns store {en, fr, ...}, legacy campaigns a plain string. */
  private async campaignNames(campaignId: string): Promise<Record<string, string> | null> {
    const db = this.prisma as any;
    try {
      const rows: Array<{ name: unknown }> = await db.$queryRawUnsafe(
        `SELECT name FROM public.collection_campaigns WHERE id = $1::uuid
         UNION ALL SELECT to_jsonb(name) FROM public.campaigns WHERE id = $1::uuid LIMIT 1`,
        campaignId,
      );
      const name = rows[0]?.name;
      if (typeof name === 'string') return { en: name };
      if (name && typeof name === 'object') return name as Record<string, string>;
    } catch {
      // The name is only a convenience in the message.
    }
    return null;
  }

  /**
   * Welcome email on user creation. Triggered by TOPIC_SYS_CREDENTIAL_USER_CREATED
   * (published by services/credential AuthService.register). Renders the
   * WELCOME template with the temp password, role, tenant, and login URL so
   * the new user can perform their first sign-in. The ForcePasswordChangeModal
   * then forces them to rotate the password.
   *
   * Uses a dedicated transactional group so this is processed independently
   * of the preference-driven notification flow — password/welcome emails
   * must always be sent regardless of user opt-out preferences.
   */
  private async subscribeUserCreated(): Promise<void> {
    if (!this.emailChannel) {
      console.warn('[NotificationConsumer] No email channel — welcome emails will not be sent');
      return;
    }
    const channel = this.emailChannel;
    await this.kafkaConsumer.subscribe(
      { topic: TOPIC_SYS_CREDENTIAL_USER_CREATED, groupId: 'message-service-welcome' },
      async (payload) => {
        const data = payload as any;
        if (!data.email || !data.temporaryPassword) {
          return;
        }
        const userName = [data.firstName, data.lastName].filter(Boolean).join(' ') || data.email;
        const roleName = String(data.role ?? '').replace(/_/g, ' ').replace(/\b\w/g, (c: string) => c.toUpperCase());
        // Use the locale from the Kafka event (set during user creation) or fall back to 'en'
        const locale = data.locale ?? DEFAULT_LOCALE;
        const functionNames: string[] = Array.isArray(data.functionNames) ? data.functionNames : [];
        const templateData = {
          userName,
          firstName: data.firstName ?? '',
          lastName: data.lastName ?? '',
          email: data.email,
          roleName,
          functionName: functionNames.length > 0 ? functionNames.join(', ') : null,
          tenantName: data.tenantName ?? 'ARIS',
          temporaryPassword: data.temporaryPassword,
          loginUrl: data.loginUrl ?? process.env['PUBLIC_WEB_URL']
            ?? (process.env['NODE_ENV'] === 'staging' ? 'https://test.au-aris.org/login' : 'https://au-aris.org/login'),
          locale,
        };
        const rendered = this.templateEngine.renderEmail('WELCOME', templateData);
        const result = await channel.send({
          to: data.email,
          subject: rendered.subject,
          body: rendered.html,
        });
        if (result.success) {
          console.log(`[WELCOME] Email sent to ${data.email} (locale: ${locale})`);
        } else {
          console.error(`[WELCOME] Failed to send email to ${data.email}: ${result.error}`);
        }
      },
    );
  }

  private async subscribePasswordReset(): Promise<void> {
    if (!this.emailChannel) {
      console.warn('[NotificationConsumer] No email channel provided — password reset emails will not be sent');
      return;
    }
    const channel = this.emailChannel;
    await this.kafkaConsumer.subscribe({ topic: TOPIC_SYS_CREDENTIAL_PASSWORD_RESET, groupId: 'message-service-transactional' }, async (payload) => {
      const data = payload as any;
      const locale = data.locale ?? DEFAULT_LOCALE;
      const templateData = { resetUrl: data.resetUrl, expiresIn: data.expiresIn, locale };
      const rendered = this.templateEngine.renderEmail('PASSWORD_RESET', templateData);
      const result = await channel.send({
        to: data.email,
        subject: rendered.subject,
        body: rendered.html,
      });
      if (result.success) {
        console.log(`[PASSWORD_RESET] Email sent to ${data.email}`);
      } else {
        console.error(`[PASSWORD_RESET] Failed to send email to ${data.email}: ${result.error}`);
      }
    });
  }

  // ─── Knowledge Hub publication workflow ─────────────────────────────────
  //
  // Bidirectional notifications:
  //   - SUBMITTED → notify all KNOWLEDGE_MANAGER + CONTINENTAL_ADMIN reviewers
  //   - APPROVED  → notify the author (publication.authorId)
  //   - REJECTED  → notify the author with reviewer comment
  //   - PUBLISHED → notify the author so they know it's live

  /** Alert the watch team about a high-priority veille signal (the lead of a story; grouped articles are not published). */
  private async subscribeVeilleSignalCreated(): Promise<void> {
    await this.kafkaConsumer.subscribe(
      { topic: TOPIC_AU_VEILLE_SIGNAL_CREATED, groupId: GROUP_ID },
      async (payload) => {
        const data = payload as any;
        if (data.severity !== 3 && !(Number(data.priority) >= VEILLE_ALERT_PRIORITY)) return;
        if (!this.prisma) {
          console.warn('[NotificationConsumer] No prisma client — cannot resolve veille recipients');
          return;
        }
        try {
          const countries: string[] = (data.countries ?? []).map((c: string) => String(c).toUpperCase());
          const db = this.prisma as any;
          // Member State tenants of the countries named, and the RECs above them
          const memberStates = countries.length
            ? await db.tenant.findMany({ where: { level: 'MEMBER_STATE', countryCode: { in: countries } }, select: { id: true, parentId: true } })
            : [];
          const tenantIds = [...new Set(memberStates.flatMap((t: any) => [t.id, t.parentId].filter(Boolean)))];
          const recipients = await db.user.findMany({
            where: {
              isActive: true,
              role: { in: VEILLE_TRIAGE_ROLES },
              OR: [{ tenant: { level: 'CONTINENTAL' } }, ...(tenantIds.length ? [{ tenantId: { in: tenantIds } }] : [])],
            },
            select: { id: true, tenantId: true },
          });
          const portalUrl = `${process.env['DASHBOARD_URL'] ?? 'https://au-aris.org'}/veille?signal=${data.id}`;
          const where = countries.length ? ` (${countries.join(', ')})` : '';
          const body = `New ${data.severity === 3 ? 'alert' : 'high-priority'} watch signal${where}, priority ${data.priority}, domain ${data.domain}:

${data.title}

Source: ${data.url}
Triage: ${portalUrl}`;
          for (const r of recipients) {
            await this.notificationService.send(
              { userId: r.id, channel: NotificationChannel.IN_APP, subject: `Watch signal${where}: ${String(data.title ?? '').slice(0, 120)}`, body },
              r.tenantId,
            );
          }
        } catch (err) {
          console.error('[NotificationConsumer] Failed to notify the watch team:', err);
        }
      },
    );
  }

  private extractTitle(data: any): string {
    const t = data?.title ?? {};
    return t.en ?? t.fr ?? t.pt ?? t.ar ?? data?.slug ?? '(untitled)';
  }

  private async subscribeKnowledgeSubmitted(): Promise<void> {
    await this.kafkaConsumer.subscribe(
      { topic: TOPIC_AU_KNOWLEDGE_PUBLICATION_SUBMITTED, groupId: GROUP_ID },
      async (payload) => {
        const data = payload as any;
        const title = this.extractTitle(data);
        const portalUrl = `${process.env['DASHBOARD_URL'] ?? 'https://au-aris.org/dashboard'}/knowledge/admin/review/${data.id}`;
        const body = `A new publication "${title}" is awaiting your review on the Knowledge Hub.\n\n${portalUrl}`;

        if (!this.prisma) {
          console.warn('[NotificationConsumer] No prisma client — cannot resolve KH reviewers');
          return;
        }
        try {
          const reviewers = await (this.prisma as any).user.findMany({
            where: {
              role: { in: ['KNOWLEDGE_MANAGER', 'CONTINENTAL_ADMIN', 'SUPER_ADMIN'] },
              isActive: true,
            },
            select: { id: true, tenantId: true },
          });
          for (const r of reviewers) {
            await this.notificationService.send(
              { userId: r.id, channel: NotificationChannel.IN_APP, subject: `Knowledge Hub review needed: ${title}`, body },
              r.tenantId,
            );
          }
        } catch (err) {
          console.error('[NotificationConsumer] Failed to notify reviewers:', err);
        }
      },
    );
  }

  private async subscribeKnowledgeApproved(): Promise<void> {
    await this.kafkaConsumer.subscribe(
      { topic: TOPIC_AU_KNOWLEDGE_PUBLICATION_APPROVED, groupId: GROUP_ID },
      async (payload) => {
        const data = payload as any;
        const title = this.extractTitle(data);
        const authorId = data.authorId ?? data.createdBy;
        if (!authorId) return;
        await this.notificationService.send(
          {
            userId: authorId,
            channel: NotificationChannel.IN_APP,
            subject: `Publication approved: ${title}`,
            body: `Your publication "${title}" has been approved by the continental knowledge manager.${data.reviewerComment ? `\n\nComment: ${data.reviewerComment}` : ''}`,
          },
          data.tenantId,
        );
      },
    );
  }

  private async subscribeKnowledgeRejected(): Promise<void> {
    await this.kafkaConsumer.subscribe(
      { topic: TOPIC_AU_KNOWLEDGE_PUBLICATION_REJECTED, groupId: GROUP_ID },
      async (payload) => {
        const data = payload as any;
        const title = this.extractTitle(data);
        const authorId = data.authorId ?? data.createdBy;
        if (!authorId) return;
        await this.notificationService.send(
          {
            userId: authorId,
            channel: NotificationChannel.IN_APP,
            subject: `Publication needs revision: ${title}`,
            body: `Your publication "${title}" was not approved. ${data.reviewerComment || data.rejectionReason || 'See details on the Knowledge Hub.'}`,
          },
          data.tenantId,
        );
      },
    );
  }

  private async subscribeKnowledgePublished(): Promise<void> {
    await this.kafkaConsumer.subscribe(
      { topic: TOPIC_AU_KNOWLEDGE_PUBLICATION_PUBLISHED, groupId: GROUP_ID },
      async (payload) => {
        const data = payload as any;
        const title = this.extractTitle(data);
        const authorId = data.authorId ?? data.createdBy;
        if (!authorId) return;
        const url = `${process.env['DASHBOARD_URL'] ?? 'https://au-aris.org'}/knowledge/p/${data.slug}`;
        await this.notificationService.send(
          {
            userId: authorId,
            channel: NotificationChannel.IN_APP,
            subject: `Publication is live: ${title}`,
            body: `Your publication "${title}" is now visible on the public Knowledge Hub portal.\n\n${url}`,
          },
          data.tenantId,
        );
      },
    );
  }

  // ── Knowledge Hub category proposal workflow ─────────���────────────────

  private async subscribeKnowledgeCategorySubmitted(): Promise<void> {
    await this.kafkaConsumer.subscribe(
      { topic: TOPIC_AU_KNOWLEDGE_CATEGORY_SUBMITTED, groupId: GROUP_ID },
      async (payload) => {
        const data = payload as any;
        const name = data.nameEn ?? data.slug ?? '(category)';
        const portalUrl = `${process.env['DASHBOARD_URL'] ?? 'https://au-aris.org/dashboard'}/knowledge/admin/categories/review`;
        const body = `A new ${data.scope} category "${name}" was proposed and is awaiting your approval.\n\n${portalUrl}`;
        if (!this.prisma) return;
        try {
          const reviewers = await (this.prisma as any).user.findMany({
            where: {
              role: { in: ['KNOWLEDGE_MANAGER', 'CONTINENTAL_ADMIN', 'SUPER_ADMIN'] },
              isActive: true,
            },
            select: { id: true, tenantId: true },
          });
          for (const r of reviewers) {
            await this.notificationService.send(
              { userId: r.id, channel: NotificationChannel.IN_APP, subject: `Knowledge Hub category review: ${name}`, body },
              r.tenantId,
            );
          }
        } catch (err) {
          console.error('[NotificationConsumer] Failed to notify category reviewers:', err);
        }
      },
    );
  }

  private async subscribeKnowledgeCategoryApproved(): Promise<void> {
    await this.kafkaConsumer.subscribe(
      { topic: TOPIC_AU_KNOWLEDGE_CATEGORY_APPROVED, groupId: GROUP_ID },
      async (payload) => {
        const data = payload as any;
        const submitterId = data.submitterId ?? data.submittedBy;
        if (!submitterId) return;
        await this.notificationService.send(
          {
            userId: submitterId,
            channel: NotificationChannel.IN_APP,
            subject: `Category approved: ${data.nameEn ?? data.slug}`,
            body: `Your proposed category "${data.nameEn ?? data.slug}" has been approved and is now available for publishing.`,
          },
          data.tenantId ?? data.scopeTenantId,
        );
      },
    );
  }

  private async subscribeKnowledgeCategoryRejected(): Promise<void> {
    await this.kafkaConsumer.subscribe(
      { topic: TOPIC_AU_KNOWLEDGE_CATEGORY_REJECTED, groupId: GROUP_ID },
      async (payload) => {
        const data = payload as any;
        const submitterId = data.submitterId ?? data.submittedBy;
        if (!submitterId) return;
        await this.notificationService.send(
          {
            userId: submitterId,
            channel: NotificationChannel.IN_APP,
            subject: `Category not approved: ${data.nameEn ?? data.slug}`,
            body: `Your proposed category "${data.nameEn ?? data.slug}" was not approved. ${data.reviewerComment || data.rejectionReason || ''}`,
          },
          data.tenantId ?? data.scopeTenantId,
        );
      },
    );
  }

  private async subscribeNewDeviceLogin(): Promise<void> {
    if (!this.emailChannel) {
      console.warn('[NotificationConsumer] No email channel provided — new device login emails will not be sent');
      return;
    }
    const channel = this.emailChannel;
    await this.kafkaConsumer.subscribe(
      { topic: TOPIC_SYS_CREDENTIAL_NEW_DEVICE_LOGIN, groupId: 'message-service-transactional' },
      async (payload) => {
        const data = payload as any;
        const locale = data.locale ?? DEFAULT_LOCALE;
        const templateData = {
          firstName: data.firstName,
          lastName: data.lastName,
          deviceName: data.deviceName,
          deviceType: data.deviceType,
          ipAddress: data.ipAddress,
          loginAt: data.loginAt,
          isNewDevice: data.isNewDevice,
          allowMultipleConnections: data.allowMultipleConnections,
          dashboardUrl: process.env['DASHBOARD_URL'] ?? 'https://au-aris.org/dashboard',
          locale,
        };
        const rendered = this.templateEngine.renderEmail('NEW_DEVICE_LOGIN', templateData);
        const result = await channel.send({
          to: data.email,
          subject: rendered.subject,
          body: rendered.html,
        });
        const tag = data.isNewDevice ? '[NEW_DEVICE_LOGIN]' : '[LOGIN_ALERT]';
        if (result.success) {
          console.log(`${tag} Security email sent to ${data.email} (device: ${data.deviceName})`);
        } else {
          console.error(`${tag} Failed to send security email to ${data.email}: ${result.error}`);
        }
      },
    );
  }

  // ── Support ticket created — email to admins ──
  private async subscribeSupportTicketCreated(): Promise<void> {
    await this.kafkaConsumer.subscribe(
      { topic: TOPIC_SYS_SUPPORT_TICKET_CREATED, groupId: 'message-service-support' },
      async (payload) => {
        const data = payload as any;
        if (!data || !data.reference) return;

        const dashboardUrl = process.env['DASHBOARD_URL'] ?? 'https://au-aris.org';
        const ticketUrl = `${dashboardUrl}/support/${data.id}`;

        // Calculate SLA info for the confirmation email
        const slaInfo = data.sla;
        const responseHours = slaInfo?.response_target
          ? Math.round((new Date(slaInfo.response_target).getTime() - Date.now()) / 3600000)
          : null;
        const resolutionHours = slaInfo?.deadline
          ? Math.round((new Date(slaInfo.deadline).getTime() - Date.now()) / 3600000)
          : null;
        const slaText = responseHours
          ? `<p>Based on the ticket priority (<strong>${data.priority}</strong>) and category (<strong>${data.category}</strong>), our expected response times are:</p>
             <ul>
               <li><strong>First response:</strong> within ${responseHours} hour${responseHours > 1 ? 's' : ''}</li>
               ${resolutionHours ? `<li><strong>Resolution target:</strong> within ${resolutionHours} hours</li>` : ''}
             </ul>`
          : '<p>Our team will review your ticket as soon as possible.</p>';

        const confirmationBody = `
          <div style="font-family:sans-serif;max-width:600px;margin:0 auto">
            <div style="background:#1e40af;padding:24px;border-radius:8px 8px 0 0">
              <h2 style="color:#fff;margin:0">ARIS Support — Ticket Received</h2>
            </div>
            <div style="padding:24px;border:1px solid #e5e7eb;border-top:none;border-radius:0 0 8px 8px">
              <p>Dear user,</p>
              <p>Your support ticket has been successfully registered. Here are the details:</p>
              <table style="width:100%;border-collapse:collapse;margin:16px 0">
                <tr><td style="padding:8px;border-bottom:1px solid #f3f4f6;color:#6b7280;width:140px">Reference</td><td style="padding:8px;border-bottom:1px solid #f3f4f6;font-weight:600">${data.reference}</td></tr>
                <tr><td style="padding:8px;border-bottom:1px solid #f3f4f6;color:#6b7280">Title</td><td style="padding:8px;border-bottom:1px solid #f3f4f6">${data.title}</td></tr>
                <tr><td style="padding:8px;border-bottom:1px solid #f3f4f6;color:#6b7280">Category</td><td style="padding:8px;border-bottom:1px solid #f3f4f6">${data.category}</td></tr>
                <tr><td style="padding:8px;border-bottom:1px solid #f3f4f6;color:#6b7280">Priority</td><td style="padding:8px;border-bottom:1px solid #f3f4f6">${data.priority}</td></tr>
              </table>
              ${slaText}
              <p>You can track the progress of your ticket here:</p>
              <p><a href="${ticketUrl}" style="display:inline-block;background:#1e40af;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none">View Ticket</a></p>
              <p style="color:#9ca3af;font-size:12px;margin-top:24px">This is an automated message from ARIS — Animal Resources Information System (AU-IBAR).</p>
            </div>
          </div>
        `;

        // 1. Send confirmation email to ticket creator
        if (data.creatorEmail || data.created_by) {
          try {
            await this.notificationService.send(
              {
                userId: data.created_by,
                channel: NotificationChannel.EMAIL,
                subject: `[ARIS Support] Ticket ${data.reference} received — ${data.title}`,
                body: confirmationBody,
              },
              data.tenant_id,
            );
            console.log(`[SUPPORT] Confirmation email sent to creator for ticket ${data.reference}`);
          } catch (err) {
            console.error(`[SUPPORT] Failed to send confirmation email for ${data.reference}:`, err);
          }
        }

        // 2. Send notification to support team (support@au-aris.org)
        try {
          const supportEmail = process.env['SUPPORT_EMAIL'] ?? 'support@au-aris.org';
          const adminBody = `
            <div style="font-family:sans-serif;max-width:600px;margin:0 auto">
              <div style="background:#dc2626;padding:24px;border-radius:8px 8px 0 0">
                <h2 style="color:#fff;margin:0">New Support Ticket — ${data.priority}</h2>
              </div>
              <div style="padding:24px;border:1px solid #e5e7eb;border-top:none;border-radius:0 0 8px 8px">
                <table style="width:100%;border-collapse:collapse;margin:16px 0">
                  <tr><td style="padding:8px;border-bottom:1px solid #f3f4f6;color:#6b7280;width:140px">Reference</td><td style="padding:8px;border-bottom:1px solid #f3f4f6;font-weight:600">${data.reference}</td></tr>
                  <tr><td style="padding:8px;border-bottom:1px solid #f3f4f6;color:#6b7280">Title</td><td style="padding:8px;border-bottom:1px solid #f3f4f6">${data.title}</td></tr>
                  <tr><td style="padding:8px;border-bottom:1px solid #f3f4f6;color:#6b7280">Category</td><td style="padding:8px;border-bottom:1px solid #f3f4f6">${data.category}</td></tr>
                  <tr><td style="padding:8px;border-bottom:1px solid #f3f4f6;color:#6b7280">Priority</td><td style="padding:8px;border-bottom:1px solid #f3f4f6">${data.priority}</td></tr>
                  <tr><td style="padding:8px;border-bottom:1px solid #f3f4f6;color:#6b7280">Created by</td><td style="padding:8px;border-bottom:1px solid #f3f4f6">${data.creatorEmail ?? data.created_by}</td></tr>
                </table>
                <p><strong>Description:</strong></p>
                <p style="background:#f9fafb;padding:12px;border-radius:6px">${(data.description ?? '').replace(/\n/g, '<br>')}</p>
                <p><a href="${ticketUrl}" style="display:inline-block;background:#dc2626;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none">Review Ticket</a></p>
              </div>
            </div>
          `;
          // Send directly via email channel (bypass userId resolution — this is a direct email address)
          const emailChannel = this.notificationService.resolveChannel(NotificationChannel.EMAIL);
          await emailChannel.send({
            to: supportEmail,
            subject: `[ARIS] New ticket ${data.reference} — ${data.priority} — ${data.title}`,
            body: adminBody,
          });
          console.log(`[SUPPORT] Admin notification sent to ${supportEmail} for ticket ${data.reference}`);
        } catch (err) {
          console.error(`[SUPPORT] Failed to notify support team for ${data.reference}:`, err);
        }

        // In-app notification
        try {
          await this.notificationService.send(
            {
              userId: data.created_by,
              channel: NotificationChannel.IN_APP,
              subject: `Support ticket ${data.reference} created`,
              body: `Your ticket "${data.title}" has been registered. Reference: ${data.reference}`,
            },
            data.tenant_id,
          );
        } catch {}
      },
    );
  }

  // ── Support ticket updated / comment added — email to ticket creator ──
  private async subscribeSupportTicketUpdated(): Promise<void> {
    await this.kafkaConsumer.subscribe(
      { topic: TOPIC_SYS_SUPPORT_TICKET_UPDATED, groupId: 'message-service-support' },
      async (payload) => {
        const data = payload as any;
        if (!data || !data.reference) return;

        const creatorUserId = data.createdByUserId ?? data.created_by;
        if (!creatorUserId) return;

        const dashboardUrl = process.env['DASHBOARD_URL'] ?? 'https://au-aris.org';
        const ticketUrl = `${dashboardUrl}/support/${data.id}`;

        let subject: string;
        let body: string;

        if (data.commentAdded) {
          subject = `[ARIS Support] New response on ticket ${data.reference}`;
          body = `
            <div style="font-family:sans-serif;max-width:600px;margin:0 auto">
              <div style="background:#059669;padding:24px;border-radius:8px 8px 0 0">
                <h2 style="color:#fff;margin:0">New Response — ${data.reference}</h2>
              </div>
              <div style="padding:24px;border:1px solid #e5e7eb;border-top:none;border-radius:0 0 8px 8px">
                <p>A member of our support team has responded to your ticket <strong>${data.title}</strong>:</p>
                <blockquote style="border-left:4px solid #059669;padding:12px 16px;margin:16px 0;background:#f0fdf4;border-radius:0 6px 6px 0">
                  ${(data.commentContent ?? '').replace(/\n/g, '<br>')}
                </blockquote>
                <p><a href="${ticketUrl}" style="display:inline-block;background:#059669;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none">View Ticket</a></p>
                <p style="color:#9ca3af;font-size:12px;margin-top:24px">This is an automated message from ARIS — Animal Resources Information System (AU-IBAR).</p>
              </div>
            </div>
          `;
        } else {
          const statusColors: Record<string, string> = { OPEN: '#f59e0b', IN_PROGRESS: '#3b82f6', RESOLVED: '#059669', CLOSED: '#6b7280', ESCALATED: '#7c3aed' };
          const color = statusColors[data.status] ?? '#1e40af';
          subject = `[ARIS Support] Ticket ${data.reference} — Status: ${data.status}`;
          body = `
            <div style="font-family:sans-serif;max-width:600px;margin:0 auto">
              <div style="background:${color};padding:24px;border-radius:8px 8px 0 0">
                <h2 style="color:#fff;margin:0">Ticket Updated — ${data.reference}</h2>
              </div>
              <div style="padding:24px;border:1px solid #e5e7eb;border-top:none;border-radius:0 0 8px 8px">
                <p>Your support ticket <strong>${data.title}</strong> has been updated:</p>
                <table style="width:100%;border-collapse:collapse;margin:16px 0">
                  <tr><td style="padding:8px;border-bottom:1px solid #f3f4f6;color:#6b7280;width:140px">Previous status</td><td style="padding:8px;border-bottom:1px solid #f3f4f6">${data.previousStatus ?? 'N/A'}</td></tr>
                  <tr><td style="padding:8px;border-bottom:1px solid #f3f4f6;color:#6b7280">New status</td><td style="padding:8px;border-bottom:1px solid #f3f4f6;font-weight:600">${data.status}</td></tr>
                </table>
                <p><a href="${ticketUrl}" style="display:inline-block;background:${color};color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none">View Ticket</a></p>
                <p style="color:#9ca3af;font-size:12px;margin-top:24px">This is an automated message from ARIS — Animal Resources Information System (AU-IBAR).</p>
              </div>
            </div>
          `;
        }

        // Send email to ticket creator
        try {
          await this.notificationService.send(
            { userId: creatorUserId, channel: NotificationChannel.EMAIL, subject, body },
            data.tenant_id,
          );
          console.log(`[SUPPORT] Update email sent for ticket ${data.reference}`);
        } catch (err) {
          console.error(`[SUPPORT] Failed to send update email for ${data.reference}:`, err);
        }

        // In-app notification
        try {
          const inAppSubject = data.commentAdded
            ? `New response on ticket ${data.reference}`
            : `Ticket ${data.reference} updated to ${data.status}`;
          await this.notificationService.send(
            { userId: creatorUserId, channel: NotificationChannel.IN_APP, subject: inAppSubject, body: inAppSubject },
            data.tenant_id,
          );
        } catch {}
      },
    );
  }
}
