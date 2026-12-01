import { describe, expect, it } from 'vitest';
import { buildPrefill, type PrefillSignal } from './veille-prefill';
import type { FormField, FormSchema } from '@/components/form-builder/utils/form-schema';

let order = 0;
const field = (code: string, type: string, label = code, properties: Record<string, unknown> = {}, extra: Partial<FormField> = {}): FormField => ({
  id: code, code, type, label: { en: label }, column: 1, columnSpan: 1, order: order++, required: false, readOnly: false, hidden: false,
  validation: {}, conditions: [], properties, ...extra,
});
const schema = (fields: FormField[]): FormSchema => ({
  sections: [{ id: 's', name: { en: 'S' }, columns: 1, order: 0, isCollapsible: false, isCollapsed: false, isRepeatable: false, fields }],
  settings: {},
} as unknown as FormSchema);

const signal: PrefillSignal = {
  title: 'ASF outbreak kills 300 pigs in Nigeria',
  url: 'https://example.org/asf',
  publishedAt: '2026-11-28T09:00:00Z',
  collectedAt: '2026-11-29T10:00:00Z',
  countries: ['NG'],
  diseaseCodes: ['ASF'],
  speciesCodes: ['PIG', 'XYZ'],
  aiSummary: null,
  aiClassification: { summary_fr: 'Foyer de PPA au Nigeria.' },
  source: { name: 'AllAfrica' },
};
const ids: Record<string, string> = { 'diseases:ASF': 'd-asf', 'species:PIG': 's-pig', 'countries:NG': 'c-ng' };
const refId = (type: string, code: string) => ids[`${type}:${code}`];

describe('buildPrefill', () => {
  it('fills referential selects, location, date, link and description', () => {
    const r = buildPrefill(schema([
      field('disease', 'master-data-select', 'Disease', { masterDataType: 'diseases' }),
      field('species', 'master-data-select', 'Species', { masterDataType: 'species', multiple: true }),
      field('location', 'admin-location'),
      field('vaccination_date', 'date', 'Vaccination date'),
      field('report_date', 'date', 'Date of report'),
      field('source_url', 'url', 'Source'),
      field('description', 'textarea', 'Description'),
    ]), signal, refId);
    expect(r.values).toEqual({
      disease: 'd-asf',
      species: ['s-pig'],
      location: { level_0: 'NG' },
      report_date: '2026-11-28',
      source_url: 'https://example.org/asf',
      description: 'ASF outbreak kills 300 pigs in Nigeria\n\nFoyer de PPA au Nigeria.\n\nSource : AllAfrica — https://example.org/asf',
    });
    expect(r.filled).toHaveLength(6);
  });

  it('leaves read-only, hidden and ambiguous fields alone', () => {
    const r = buildPrefill(schema([
      field('disease', 'master-data-select', 'Disease', { masterDataType: 'diseases' }, { readOnly: true }),
      field('d1', 'date', 'Vaccination date'),
      field('d2', 'date', 'Next visit'),
      field('notes', 'textarea', 'Notes', {}, { hidden: true }),
    ]), signal, refId);
    expect(r.values).toEqual({});
  });

  it('uses the only field of a type even without a matching label', () => {
    const r = buildPrefill(schema([field('when', 'date', 'When'), field('free', 'textarea', 'Free text')]), signal, refId);
    expect(r.values.when).toBe('2026-11-28');
    expect(String(r.values.free)).toContain('AllAfrica');
  });

  it('does not set the location when several countries are named', () => {
    const r = buildPrefill(schema([field('location', 'admin-location')]), { ...signal, countries: ['NG', 'GH'] }, refId);
    expect(r.values).toEqual({});
  });

  it('skips codes the form referential does not know', () => {
    const r = buildPrefill(schema([field('disease', 'master-data-select', 'Disease', { masterDataType: 'diseases' })]), { ...signal, diseaseCodes: ['NOPE'] }, refId);
    expect(r.values).toEqual({});
  });
});
