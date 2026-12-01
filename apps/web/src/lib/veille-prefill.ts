// Pre-fill a campaign form from a validated watch signal. The agent checks and completes the
// form, then submits it through the normal collecte flow (quality gates, workflow, duplicates).

import type { FormField, FormSchema } from '@/components/form-builder/utils/form-schema';

export interface PrefillSignal {
  title: string;
  url: string;
  publishedAt: string | null;
  collectedAt: string;
  countries: string[];
  diseaseCodes: string[];
  speciesCodes: string[];
  aiSummary?: string | null;
  aiClassification?: { summary_fr?: string; summary_en?: string } | null;
  source?: { name: string } | null;
}

/** Referential code → id of the option the form's select stores, per masterDataType. */
export type RefIdLookup = (masterDataType: string, code: string) => string | undefined;

export interface PrefillResult {
  values: Record<string, unknown>;
  /** codes of the fields that were filled, so the page can tell the agent what to check */
  filled: string[];
}

const LAYOUT = new Set(['heading', 'divider', 'spacer', 'info-box']);
const DATE_HINT = /report|notif|signal|suspic|detect|onset|start|occur|event|declar|debut|début/i;
const TEXT_HINT = /desc|comment|remark|observ|note|summary|resume|résumé|detail|narrat|situation/i;
const SOURCE_HINT = /source|reference|référence|link|lien|url/i;

const words = (f: FormField) => `${f.code} ${Object.values(f.label ?? {}).join(' ')}`;

/** Fields a user can fill, in form order. */
function fillableFields(schema: FormSchema): FormField[] {
  return [...schema.sections]
    .sort((a, b) => a.order - b.order)
    .flatMap((s) => [...s.fields].sort((a, b) => a.order - b.order))
    .filter((f) => !LAYOUT.has(f.type) && !f.readOnly && !f.hidden && !!f.code);
}

/** First field of the type whose code or label matches the hint, else the only field of the type. */
function pick(fields: FormField[], types: string[], hint: RegExp, taken: Set<string>): FormField | undefined {
  const free = fields.filter((f) => types.includes(f.type) && !taken.has(f.code));
  return free.find((f) => hint.test(words(f))) ?? (free.length === 1 ? free[0] : undefined);
}

export function buildPrefill(schema: FormSchema, signal: PrefillSignal, refId: RefIdLookup): PrefillResult {
  const fields = fillableFields(schema);
  const values: Record<string, unknown> = {};
  const taken = new Set<string>();
  const set = (f: FormField | undefined, v: unknown) => {
    if (!f || v === undefined || v === '' || (Array.isArray(v) && v.length === 0)) return;
    values[f.code] = v;
    taken.add(f.code);
  };

  // Referential selects: diseases, species, countries
  const codesFor: Record<string, string[]> = {
    diseases: signal.diseaseCodes,
    species: signal.speciesCodes,
    countries: signal.countries,
  };
  for (const f of fields) {
    if (f.type !== 'master-data-select') continue;
    const type = String(f.properties?.masterDataType ?? '');
    const codes = codesFor[type];
    if (!codes?.length) continue;
    const ids = codes.map((c) => refId(type, c)).filter((id): id is string => !!id);
    if (ids.length === 0) continue;
    set(f, f.properties?.multiple ? ids : ids[0]);
  }

  // Location: the country, when the signal names exactly one
  if (signal.countries.length === 1) {
    const loc = fields.find((f) => f.type === 'admin-location' && !taken.has(f.code));
    set(loc, { level_0: signal.countries[0] });
  }

  // Date of the event: the article's publication date
  const day = (signal.publishedAt ?? signal.collectedAt).slice(0, 10);
  set(pick(fields, ['date'], DATE_HINT, taken), day);

  // Source link
  set(pick(fields, ['url'], SOURCE_HINT, taken), signal.url);

  // Description: title, summary and source, in the main free-text field
  const summary = signal.aiClassification?.summary_fr || signal.aiClassification?.summary_en || signal.aiSummary || '';
  const text = [signal.title, summary, `Source : ${signal.source?.name ?? ''} — ${signal.url}`.trim()].filter(Boolean).join('\n\n');
  set(pick(fields, ['textarea'], TEXT_HINT, taken), text);

  return { values, filled: [...taken] };
}
