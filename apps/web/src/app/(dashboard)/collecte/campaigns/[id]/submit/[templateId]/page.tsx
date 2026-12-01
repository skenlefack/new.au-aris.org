'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, CheckCircle2, AlertCircle, Eye, Radar } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useTranslations } from '@/lib/i18n/translations';
import { useLocaleStore } from '@/lib/stores/locale-store';
import { resolveTemplateName } from '@/lib/utils/template-names';
import { useSubmitCampaignForm } from '@/lib/api/hooks';
import { useCollectionCampaign } from '@/lib/api/workflow-hooks';
import { useAuthStore } from '@/lib/stores/auth-store';
import {
  useFormBuilderTemplate,
  useFormBuilderTemplates,
  type FormTemplateListItem,
} from '@/lib/api/form-builder-hooks';
import { FormRenderer } from '@/components/form-builder/renderer/FormRenderer';
import { TableSkeleton } from '@/components/ui/Skeleton';
import { DuplicateDialog, duplicateConflictOf, newClientKey, type DuplicateConflict } from '@/components/collecte/DuplicateDialog';
import type { FormSchema } from '@/components/form-builder/utils/form-schema';
import { useWatchSignal, useIntegrateSignal } from '@/lib/api/veille';
import { useRefDataForSelect, type RefDataType } from '@/lib/api/ref-data-hooks';
import { buildPrefill } from '@/lib/veille-prefill';

// Hardcoded seed IDs used in campaign creation → real template name mapping
const SEED_TEMPLATE_NAMES: Record<string, string> = {
  'a0000001-0001-4000-8000-000000000001': 'AU-IBAR Monthly Animal Health Report',
  'a0000001-0002-4000-8000-000000000002': 'Emergency Disease Reporting',
  'a0000001-0003-4000-8000-000000000003': 'Mass Vaccination',
  'a0000001-0004-4000-8000-000000000004': 'Meat Inspection',
  'a0000001-0005-4000-8000-000000000005': 'Monthly Abattoir Report',
  'a0000001-0006-4000-8000-000000000006': 'Monthly Vaccination Report',
  'b0000002-0001-4000-8000-000000000007': 'Animal Breeding and Genomics',
  'b0000002-0002-4000-8000-000000000008': 'Animal Population (Genetic Diversity)',
  'b0000002-0003-4000-8000-000000000009': 'Animal Population and Composition',
  'c0000003-0001-4000-8000-00000000000e': 'Cost of Production',
  'c0000003-0002-4000-8000-00000000000f': 'Import and Export',
};

function extractSchema(tpl: FormTemplateListItem | undefined): FormSchema | null {
  if (!tpl?.schema) return null;
  let s: unknown = tpl.schema;
  // Handle stringified JSON
  if (typeof s === 'string') { try { s = JSON.parse(s); } catch { return null; } }
  if (typeof s !== 'object' || s === null) return null;
  // Unwrap double-wrapped { schema: { sections: [...] } }
  if ('schema' in (s as any) && typeof (s as any).schema === 'object' && 'sections' in (s as any).schema) {
    return (s as any).schema as FormSchema;
  }
  // Standard format with sections array
  if ('sections' in (s as object)) return s as FormSchema;
  // Legacy/flat format — wrap in a single section so FormRenderer can display it
  if ('fields' in (s as object) || 'properties' in (s as object)) {
    return { sections: [{ id: 'default', title: '', fields: (s as any).fields ?? [] }], settings: (s as any).settings ?? {} } as unknown as FormSchema;
  }
  return null;
}

export default function CampaignSubmitPage() {
  const params = useParams();
  const router = useRouter();
  const searchParams = useSearchParams();
  const t = useTranslations('collecte');
  const campaignId = params.id as string;
  const templateId = params.templateId as string;
  const isPreview = searchParams.get('preview') === '1';

  const { data: campaignRes, isLoading: campaignLoading } = useCollectionCampaign(campaignId);
  const submitMutation = useSubmitCampaignForm();

  // Try direct lookup by ID first (works when campaign uses real DB IDs)
  const { data: directRes, isFetching: directFetching, error: directError } = useFormBuilderTemplate(templateId);

  // Also load all templates to match by name (fallback for hardcoded seed IDs)
  const seedName = SEED_TEMPLATE_NAMES[templateId];
  const { data: allTemplatesRes, isFetching: allFetching } = useFormBuilderTemplates({
    page: 1,
    limit: 100,
  });

  const [banner, setBanner] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  // One key per filled form: a double click or a resend after a network error never creates a second fiche.
  const [clientKey] = useState(newClientKey);
  // Locks the form once saved, until the page leaves (no second send in the meantime).
  const [sent, setSent] = useState(false);
  const [duplicate, setDuplicate] = useState<{ conflict: DuplicateConflict; data: Record<string, unknown> } | null>(null);

  // Opened from a watch signal (?fromSignal=<id>): pre-fill what the signal tells, the agent checks the rest
  const fromSignal = searchParams.get('fromSignal');
  const signalQuery = useWatchSignal(fromSignal);
  const integrateSignal = useIntegrateSignal();
  const diseasesRef = useRefDataForSelect('diseases' as RefDataType, undefined, !!fromSignal);
  const speciesRef = useRefDataForSelect('species' as RefDataType, undefined, !!fromSignal);
  const countriesRef = useRefDataForSelect('countries' as RefDataType, undefined, !!fromSignal);
  const signal = signalQuery.data?.data;
  const refsSettled = [diseasesRef, speciesRef, countriesRef].every((q) => !q.isLoading);

  const rawCampaign = (campaignRes as any)?.data as any | undefined;
  const campaign = rawCampaign ? {
    name: (() => {
      const n = rawCampaign.name;
      if (!n) return '';
      if (typeof n === 'string') return n;
      if (typeof n === 'object') return n.en ?? n.fr ?? Object.values(n)[0] ?? '';
      return String(n);
    })(),
    status: rawCampaign.status as string,
    targetCountries: (rawCampaign.targetCountries || []) as string[],
  } : undefined;

  // Resolve the template: direct ID match → name-based fallback
  const resolvedTemplate = useMemo((): FormTemplateListItem | undefined => {
    // 1. Direct lookup succeeded (use it regardless of schema — it bypasses domain filtering)
    const direct = (directRes as any)?.data as FormTemplateListItem | undefined;
    if (direct) return direct;

    // 2. Fallback: find by name among all templates (for seed IDs)
    const all = allTemplatesRes?.data ?? [];
    if (seedName && all.length > 0) {
      return all.find((t) => t.name === seedName);
    }

    return undefined;
  }, [directRes, allTemplatesRes, seedName]);

  const locale = useLocaleStore((s) => s.locale);
  const templateName = resolveTemplateName(resolvedTemplate?.name ?? seedName ?? templateId.slice(0, 8) + '...', locale);
  const schema = extractSchema(resolvedTemplate);

  const prefill = useMemo(() => {
    if (!fromSignal || !schema || !signal || !refsSettled) return null;
    const lists: Record<string, Array<{ id: string; code: string }>> = {
      diseases: (diseasesRef.data as any)?.data ?? [],
      species: (speciesRef.data as any)?.data ?? [],
      countries: (countriesRef.data as any)?.data ?? [],
    };
    return buildPrefill(schema, signal, (type, code) => lists[type]?.find((o) => o.code === code)?.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromSignal, !!schema, signal, refsSettled]);
  // the form reads its initial values once: wait for the pre-fill when the page comes from a signal
  const prefillPending = !!fromSignal && !!schema && !signalQuery.isError && !prefill;

  // Show loading until we either resolved a template or both fetches settled
  const templateResolved = !!resolvedTemplate || (!directFetching && !allFetching);
  const isLoading = campaignLoading || !templateResolved;

  const handleSubmit = async (formData: Record<string, unknown>, overrideReason?: string) => {
    if (sent) return;
    setBanner(null);
    try {
      await submitMutation.mutateAsync({
        campaignId,
        data: formData,
        clientKey,
        ...(overrideReason ? { duplicateOverride: { reason: overrideReason } } : {}),
      });
      setSent(true);
      setDuplicate(null);
      setBanner({ type: 'success', message: t('submissionCreated') });
      if (fromSignal && signal?.status === 'VALIDATED') {
        // the fiche is saved: the signal is integrated into this campaign (a failure here does not undo the fiche)
        await integrateSignal.mutateAsync({ id: fromSignal, target: 'campaign', campaignId, note: `Fiche ${templateName}` }).catch(() => undefined);
      }
      setTimeout(() => {
        router.push(fromSignal ? `/veille?signal=${fromSignal}` : `/collecte/campaigns/${campaignId}`);
      }, 1200);
    } catch (err: any) {
      const conflict = duplicateConflictOf(err);
      if (conflict) {
        setDuplicate({ conflict, data: formData });
        return;
      }
      // Parse nested JSON error messages from backend
      let msg = err?.message || t('submissionFailedRetry');
      try {
        const parsed = JSON.parse(msg);
        if (parsed?.message) msg = parsed.message;
        if (parsed?.errors?.length) {
          msg += ': ' + parsed.errors.map((e: any) => `${e.field}: ${e.message}`).join(', ');
        }
      } catch {
        // msg is already a plain string — use as-is
      }
      setBanner({ type: 'error', message: msg });
    }
  };

  if (isLoading) {
    return (
      <div className="space-y-6 pb-12">
        <div>
          <Link
            href={`/collecte/campaigns/${campaignId}`}
            className="inline-flex items-center gap-1 text-sm text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200"
          >
            <ArrowLeft className="h-4 w-4" />
            {t('backToCampaign')}
          </Link>
          <div className="mt-2 h-8 w-64 rounded bg-gray-200 dark:bg-gray-800 animate-pulse" />
        </div>
        <TableSkeleton rows={6} cols={3} />
      </div>
    );
  }

  if (!campaign) {
    return (
      <div className="space-y-4 pb-12">
        <Link
          href="/collecte"
          className="inline-flex items-center gap-1 text-sm text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200"
        >
          <ArrowLeft className="h-4 w-4" />
          {t('backToCampaigns')}
        </Link>
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{t('campaignNotFound')}</h1>
      </div>
    );
  }

  // DECISION_MAKER and ANALYST cannot submit forms — redirect to campaign detail
  const userRole = useAuthStore((s) => s.user?.role);
  const isReadOnlyRole = userRole === 'DECISION_MAKER' || userRole === 'ANALYST';
  if (isReadOnlyRole && !isPreview) {
    return (
      <div className="space-y-4 pb-12">
        <Link
          href={`/collecte/campaigns/${campaignId}`}
          className="inline-flex items-center gap-1 text-sm text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200"
        >
          <ArrowLeft className="h-4 w-4" />
          {t('backToCampaign')}
        </Link>
        <div className="rounded-card border border-amber-200 bg-amber-50 p-6 text-center dark:border-amber-800 dark:bg-amber-900/20">
          <AlertCircle className="mx-auto h-8 w-8 text-amber-500 mb-2" />
          <p className="text-sm text-amber-700 dark:text-amber-400">{t('readOnlyAccess') || 'Your role does not allow form submission.'}</p>
        </div>
      </div>
    );
  }

  // Allow ACTIVE for submission, PLANNED for preview only
  const allowAccess = campaign.status === 'ACTIVE' || (campaign.status === 'PLANNED' && isPreview);
  if (!allowAccess) {
    return (
      <div className="space-y-4 pb-12">
        <Link
          href={`/collecte/campaigns/${campaignId}`}
          className="inline-flex items-center gap-1 text-sm text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200"
        >
          <ArrowLeft className="h-4 w-4" />
          {t('backToCampaign')}
        </Link>
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{t('campaignNotActive')}</h1>
        <p className="text-sm text-gray-500 dark:text-gray-400">
          {t('campaignNotActiveDesc').replace('{status}', campaign.status)}
        </p>
      </div>
    );
  }

  // Force preview mode for PLANNED campaigns (cannot submit data)
  const previewMode = isPreview || campaign.status === 'PLANNED';

  return (
    <div className="space-y-6 pb-12">
      {/* Header */}
      <div>
        <Link
          href={`/collecte/campaigns/${campaignId}`}
          className="inline-flex items-center gap-1 text-sm text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200"
        >
          <ArrowLeft className="h-4 w-4" />
          {t('backToCampaign')}
        </Link>
        <div className="mt-2 flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <h1 className="text-2xl font-bold text-gray-900 dark:text-white truncate">
              {templateName}
            </h1>
            <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
              {t('campaignLabel').replace('{name}', campaign.name)}
            </p>
          </div>
          {previewMode ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-medium text-amber-700 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-400">
              <Eye className="h-3.5 w-3.5" />
              {t('preview')}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full border border-green-200 bg-green-50 px-3 py-1 text-xs font-medium text-green-700 dark:border-green-800 dark:bg-green-900/20 dark:text-green-400">
              <CheckCircle2 className="h-3.5 w-3.5" />
              {t('active')}
            </span>
          )}
        </div>
      </div>

      {/* Banner */}
      {banner && (
        <div
          className={cn(
            'flex items-center gap-2 rounded-lg border px-4 py-3 text-sm',
            banner.type === 'success'
              ? 'border-green-200 bg-green-50 text-green-800 dark:border-green-800 dark:bg-green-900/20 dark:text-green-300'
              : 'border-red-200 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-900/20 dark:text-red-300',
          )}
        >
          {banner.type === 'success' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0" />
          )}
          {banner.message}
        </div>
      )}

      {fromSignal && signal && (
        <div className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-gradient-to-br from-emerald-50 to-white px-4 py-3 text-sm dark:border-emerald-800 dark:from-emerald-900/20 dark:to-transparent">
          <Radar className="mt-0.5 h-4 w-4 shrink-0 text-[#0B4D2C] dark:text-emerald-300" />
          <div className="min-w-0 flex-1">
            <p className="font-medium text-[#0B4D2C] dark:text-emerald-200">{t('prefilledFromSignal')}</p>
            <p className="truncate text-gray-600 dark:text-gray-400">{signal.title}</p>
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{t('prefilledCheck').replace('{count}', String(prefill?.filled.length ?? 0))}</p>
          </div>
          <a href={signal.url} target="_blank" rel="noopener noreferrer" className="shrink-0 text-xs font-medium text-[#8B041D] hover:underline dark:text-red-300">{t('prefilledSource')}</a>
        </div>
      )}

      {/* Form */}
      {prefillPending ? (
        <TableSkeleton rows={6} cols={2} />
      ) : schema ? (
        <FormRenderer
          key={prefill ? 'prefilled' : 'blank'}
          initialValues={prefill?.values}
          schema={schema}
          formName={templateName}
          preview={previewMode}
          isSubmitting={submitMutation.isPending || sent}
          onSubmit={previewMode ? undefined : (values) => handleSubmit(values)}
          campaignTargetCountries={campaign?.targetCountries}
        />
      ) : (
        <div className="rounded-xl border border-gray-200 bg-white p-8 text-center dark:border-gray-700 dark:bg-gray-900">
          <AlertCircle className="mx-auto h-10 w-10 text-gray-300 dark:text-gray-600" />
          <h3 className="mt-3 text-sm font-medium text-gray-900 dark:text-white">
            {t('formSchemaNotAvailable')}
          </h3>
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
            {directError
              ? `Error loading template: ${(directError as any)?.message ?? 'Access denied or not found'}`
              : t('formSchemaNotAvailableDesc').replace('{name}', templateName)}
          </p>
          <Link
            href={`/collecte/campaigns/${campaignId}`}
            className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-blue-600 hover:text-blue-700 dark:text-blue-400"
          >
            <ArrowLeft className="h-4 w-4" />
            {t('returnToCampaign')}
          </Link>
        </div>
      )}
      {duplicate && (
        <DuplicateDialog
          conflict={duplicate.conflict}
          busy={submitMutation.isPending}
          onCancel={() => setDuplicate(null)}
          onConfirm={(reason) => handleSubmit(duplicate.data, reason)}
        />
      )}
    </div>
  );
}
