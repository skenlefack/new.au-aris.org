import type { PrismaClient } from '@prisma/client';
import { buildLexicon, DISEASE_ALIASES, matchLexicon, SPECIES_ALIASES, type Lexicon, type RefEntry } from '../lib/referential';

const CACHE_MS = 60 * 60_000;

export interface RefOption {
  code: string;
  name: Record<string, string>;
}

/**
 * Diseases and species of the animal_health referential (the one collecte forms use), as lexicons
 * for linking signals. FAO aquatic species imports are left out: thousands of fish names
 * ("sole", "bass") would tag ordinary words; the curated aquatic rows carry a French name.
 */
export class ReferentialService {
  private cache: { at: number; diseases: Lexicon; species: Lexicon; options: { diseases: RefOption[]; species: RefOption[] } } | null = null;
  private loading: Promise<NonNullable<ReferentialService['cache']>> | null = null;

  constructor(private readonly prisma: PrismaClient) {}

  private async load() {
    if (this.cache && Date.now() - this.cache.at < CACHE_MS) return this.cache;
    this.loading ??= (async () => {
      try {
        const [diseases, species] = await Promise.all([
          this.prisma.$queryRawUnsafe<Array<{ code: string; name: Record<string, string> }>>(
            `SELECT code, name FROM animal_health.ref_diseases
             WHERE is_active AND scope = 'continental' ORDER BY sort_order, code`,
          ),
          this.prisma.$queryRawUnsafe<Array<{ code: string; name: Record<string, string> }>>(
            `SELECT DISTINCT ON (s.code) s.code, s.name FROM animal_health.ref_species s
             JOIN animal_health.ref_species_groups g ON g.id = s.group_id
             WHERE s.is_active AND s.scope = 'continental'
               AND (g.code <> 'AQUATIC' OR coalesce(s.name->>'fr', '') <> '')
             ORDER BY s.code, s.sort_order`,
          ),
        ]);
        const entries = (rows: Array<{ code: string; name: Record<string, string> }>): RefEntry[] => rows.map((r) => ({ code: r.code, names: r.name ?? {} }));
        const options = (rows: Array<{ code: string; name: Record<string, string> }>): RefOption[] => rows.map((r) => ({ code: r.code, name: r.name ?? {} }));
        this.cache = {
          at: Date.now(),
          diseases: buildLexicon(entries(diseases), DISEASE_ALIASES),
          species: buildLexicon(entries(species), SPECIES_ALIASES),
          options: { diseases: options(diseases), species: options(species).sort((a, b) => (a.name.en ?? a.code).localeCompare(b.name.en ?? b.code)) },
        };
        return this.cache;
      } finally {
        this.loading = null;
      }
    })();
    return this.loading;
  }

  /** Disease and species codes named in a normalised text. Empty lists when the referential cannot be read. */
  async link(normText: string, language: string | null): Promise<{ diseaseCodes: string[]; speciesCodes: string[] }> {
    try {
      const c = await this.load();
      return { diseaseCodes: matchLexicon(c.diseases, normText, language), speciesCodes: matchLexicon(c.species, normText, language) };
    } catch {
      return { diseaseCodes: [], speciesCodes: [] };
    }
  }

  /** Code lists for the review form. */
  async options(): Promise<{ diseases: RefOption[]; species: RefOption[] }> {
    return (await this.load()).options;
  }

  async knownCodes(): Promise<{ diseases: Set<string>; species: Set<string> }> {
    const o = await this.options();
    return { diseases: new Set(o.diseases.map((d) => d.code)), species: new Set(o.species.map((s) => s.code)) };
  }
}
