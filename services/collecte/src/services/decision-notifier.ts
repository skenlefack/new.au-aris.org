import type { PrismaClient } from '@prisma/client';

/** metadata.kind of the in-app notification telling a collector what became of their fiches. */
export const SUBMISSION_DECISION = 'SUBMISSION_DECISION';

export type Decision = 'VALIDATED' | 'REJECTED' | 'RETURNED';

/** A return is stored either as RETURNED or as REJECTED with a "[RETURN] …" reason (bulk and single actions differ). */
export function decisionOf(status: string, reason?: string | null): Decision | null {
  if (status === 'VALIDATED') return 'VALIDATED';
  if (status === 'RETURNED') return 'RETURNED';
  if (status === 'REJECTED') return reason?.startsWith('[RETURN]') ? 'RETURNED' : 'REJECTED';
  return null;
}

function pickLocalized(names: Record<string, string> | null, locale: string): string | null {
  if (!names) return null;
  // Untranslated languages are stored as "" — fall through them.
  return names[locale] || names['en'] || names['fr'] || Object.values(names).find((v) => typeof v === 'string' && v) || null;
}

/** Subject and body in the collector's language. `reason` is the latest one given, shown as is. */
export function decisionText(
  locale: string,
  decision: Decision,
  count: number,
  campaignName: string | null,
  reason: string | null,
): { subject: string; body: string } {
  const many = count > 1;
  const campaign = campaignName ?? '';
  const why = reason ? reason.replace(/^\[RETURN\]\s*/, '').trim() : '';
  switch (locale) {
    case 'fr': {
      const verb = many
        ? { VALIDATED: 'validées', REJECTED: 'rejetées', RETURNED: 'renvoyées pour correction' }[decision]
        : { VALIDATED: 'validée', REJECTED: 'rejetée', RETURNED: 'renvoyée pour correction' }[decision];
      return {
        subject: `${many ? `${count} fiches ${verb}` : `Fiche ${verb}`}${campaign ? ` — ${campaign}` : ''}`,
        body: `${many ? `${count} de vos fiches ont été ${verb}` : `Votre fiche a été ${verb}`}${campaign ? ` (campagne ${campaign})` : ''}.${why ? ` Motif : ${why}` : ''}`,
      };
    }
    case 'pt': {
      const verb = many
        ? { VALIDATED: 'validadas', REJECTED: 'rejeitadas', RETURNED: 'devolvidas para correção' }[decision]
        : { VALIDATED: 'validada', REJECTED: 'rejeitada', RETURNED: 'devolvida para correção' }[decision];
      return {
        subject: `${many ? `${count} fichas ${verb}` : `Ficha ${verb}`}${campaign ? ` — ${campaign}` : ''}`,
        body: `${many ? `${count} das suas fichas foram ${verb}` : `A sua ficha foi ${verb}`}${campaign ? ` (campanha ${campaign})` : ''}.${why ? ` Motivo: ${why}` : ''}`,
      };
    }
    case 'ar': {
      const verb = { VALIDATED: 'تم التحقق من', REJECTED: 'تم رفض', RETURNED: 'تمت إعادة' }[decision];
      return {
        subject: `${verb} ${count} استمارة${campaign ? ` — ${campaign}` : ''}`,
        body: `${verb} ${count} من استماراتك${campaign ? ` (حملة ${campaign})` : ''}.${why ? ` السبب: ${why}` : ''}`,
      };
    }
    default: {
      const verb = { VALIDATED: 'validated', REJECTED: 'rejected', RETURNED: 'returned for correction' }[decision];
      return {
        subject: `${many ? `${count} fiches ${verb}` : `Fiche ${verb}`}${campaign ? ` — ${campaign}` : ''}`,
        body: `${many ? `${count} of your fiches were ${verb}` : `Your fiche was ${verb}`}${campaign ? ` (campaign ${campaign})` : ''}.${why ? ` Reason: ${why}` : ''}`,
      };
    }
  }
}

/**
 * Tell the collector their fiche was validated, rejected or returned. One unread notification per
 * collector, campaign and decision is kept up to date, so a bulk validation of 300 fiches raises one
 * alert. Never notifies people deciding on their own fiche. Errors are logged, never thrown.
 */
export async function notifySubmitterOfDecision(
  prisma: PrismaClient,
  submission: { id: string; campaignId: string; submittedBy: string; tenantId: string },
  decision: Decision,
  reason: string | null,
  actorId: string,
): Promise<void> {
  if (submission.submittedBy === actorId) return;
  const db = prisma as any;
  try {
    const [collector]: Array<{ tenant_id: string; locale: string | null; is_active: boolean }> = await db.$queryRawUnsafe(
      `SELECT tenant_id, locale, is_active FROM public.users WHERE id = $1::uuid`,
      submission.submittedBy,
    );
    if (!collector?.is_active) return;
    const locale = collector.locale ?? 'en';

    const nameRows: Array<{ name: unknown }> = await db.$queryRawUnsafe(
      `SELECT name FROM public.collection_campaigns WHERE id = $1::uuid
       UNION ALL SELECT to_jsonb(name) FROM public.campaigns WHERE id = $1::uuid LIMIT 1`,
      submission.campaignId,
    );
    const rawName = nameRows[0]?.name;
    const campaignName = typeof rawName === 'string'
      ? rawName
      : pickLocalized((rawName ?? null) as Record<string, string> | null, locale);

    const [existing]: Array<{ id: string; metadata: any }> = await db.$queryRawUnsafe(
      `SELECT id, metadata FROM public.notifications
        WHERE user_id = $1::uuid AND channel = 'IN_APP' AND read_at IS NULL
          AND metadata->>'kind' = $2 AND metadata->>'campaignId' = $3 AND metadata->>'decision' = $4
        ORDER BY created_at DESC LIMIT 1`,
      submission.submittedBy, SUBMISSION_DECISION, submission.campaignId, decision,
    );

    const ids: string[] = existing?.metadata?.submissionIds ?? [];
    if (ids.includes(submission.id)) return; // same decision recorded twice
    const allIds = [...ids, submission.id];
    // Only the last 200 ids are kept, so the running count is the reference.
    const count = (existing?.metadata?.count ?? ids.length) + 1;
    const text = decisionText(locale, decision, count, campaignName, reason);
    const metadata = JSON.stringify({
      kind: SUBMISSION_DECISION,
      decision,
      campaignId: submission.campaignId,
      submissionIds: allIds.slice(-200),
      count,
      reason,
      // A single returned or rejected fiche opens straight on it; several open the list.
      link: count === 1 ? `/collecte/submissions/${submission.id}/review` : '/workflow',
    });

    if (existing) {
      // Bring it back to the top of the list with the new count.
      await db.$executeRawUnsafe(
        `UPDATE public.notifications SET subject = $2, body = $3, metadata = $4::jsonb, created_at = NOW(), updated_at = NOW()
          WHERE id = $1::uuid`,
        existing.id, text.subject, text.body, metadata,
      );
    } else {
      await db.$executeRawUnsafe(
        `INSERT INTO public.notifications (id, tenant_id, user_id, channel, subject, body, status, metadata, sent_at, created_at, updated_at)
         VALUES (gen_random_uuid(), $1::uuid, $2::uuid, 'IN_APP', $3, $4, 'SENT', $5::jsonb, NOW(), NOW(), NOW())`,
        collector.tenant_id ?? submission.tenantId, submission.submittedBy, text.subject, text.body, metadata,
      );
    }
  } catch (error) {
    console.warn(
      `[SubmissionService] Decision notification not sent for ${submission.id}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
