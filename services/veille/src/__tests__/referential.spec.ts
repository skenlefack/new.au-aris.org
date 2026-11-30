import { describe, expect, it } from 'vitest';
import { buildLexicon, codeList, DISEASE_ALIASES, matchLexicon, SPECIES_ALIASES } from '../lib/referential';
import { normalize } from '../lib/text';

const diseases = buildLexicon(
  [
    { code: 'ASF', names: { en: 'African Swine Fever', fr: 'Peste Porcine Africaine' } },
    { code: 'HPAI', names: { en: 'Highly Pathogenic Avian Influenza', fr: 'Influenza Aviaire Hautement Pathogène' } },
    { code: 'RABIES', names: { en: 'Rabies', fr: 'Rage' } },
    { code: 'FMD', names: { en: 'Foot and Mouth Disease', fr: 'Fièvre Aphteuse' } },
  ],
  DISEASE_ALIASES,
);
const species = buildLexicon(
  [
    { code: 'PIG', names: { en: 'Pig', fr: 'Porc' } },
    { code: 'CHICKEN', names: { en: 'Chicken', fr: 'Poulet' } },
    { code: 'CATTLE', names: { en: 'Cattle', fr: 'Bovin' } },
    { code: 'BUFFALO', names: { en: 'Buffalo', fr: 'Buffle' } },
    { code: 'AFRICAN_BUFFALO', names: { en: 'African Buffalo', fr: "Buffle d'Afrique" } },
  ],
  SPECIES_ALIASES,
);

describe('matchLexicon', () => {
  it('links a disease by its referential name and the species by an alias', () => {
    const text = normalize('African swine fever outbreak kills 300 pigs in Nigeria');
    expect(matchLexicon(diseases, text, 'en')).toEqual(['ASF']);
    expect(matchLexicon(species, text, 'en')).toEqual(['PIG']);
  });

  it('matches accents and case insensitively, with plurals of single-word names', () => {
    expect(matchLexicon(diseases, normalize('Foyer de FIÈVRE APHTEUSE au Kenya'), 'fr')).toEqual(['FMD']);
    expect(matchLexicon(species, normalize('Des bovins abattus'), 'fr')).toEqual(['CATTLE']);
  });

  it('uses common names and abbreviations', () => {
    expect(matchLexicon(diseases, normalize('Bird flu H5N1 detected on a farm'), 'en')).toEqual(['HPAI']);
    expect(matchLexicon(diseases, normalize('Kenya confirms FMD in Nakuru'), 'en')).toEqual(['FMD']);
  });

  it('keeps a French name to French articles', () => {
    expect(matchLexicon(diseases, normalize('Farmers rage over new levy'), 'en')).toEqual([]);
    expect(matchLexicon(diseases, normalize('Un cas de rage signalé à Dakar'), 'fr')).toEqual(['RABIES']);
    // unknown language: every language's names apply
    expect(matchLexicon(diseases, normalize('cas de rage'), null)).toEqual(['RABIES']);
  });

  it('prefers the longest phrase', () => {
    expect(matchLexicon(species, normalize('An African buffalo herd near Kruger'), 'en')).toEqual(['AFRICAN_BUFFALO']);
    expect(matchLexicon(species, normalize('A buffalo and cattle'), 'en')).toEqual(['BUFFALO', 'CATTLE']);
  });

  it('links poultry to the continental CHICKEN code', () => {
    expect(matchLexicon(species, normalize("South Africa's poultry industry"), 'en')).toEqual(['CHICKEN']);
    expect(matchLexicon(species, normalize('menace la chaîne d’approvisionnement en volaille'), 'fr')).toEqual(['CHICKEN']);
  });

  it('ignores aliases of codes missing from the referential', () => {
    expect(matchLexicon(diseases, normalize('PPR vaccination campaign'), 'en')).toEqual([]);
  });

  it('lists each code once, in order of first mention', () => {
    expect(matchLexicon(diseases, normalize('Rabies and ASF; more rabies cases'), 'en')).toEqual(['RABIES', 'ASF']);
  });
});

describe('codeList', () => {
  it('keeps known codes only, upper case, without duplicates', () => {
    expect(codeList(['asf', 'ASF', 'XYZ', ' fmd '], new Set(['ASF', 'FMD']))).toEqual(['ASF', 'FMD']);
    expect(codeList('ASF', new Set(['ASF']))).toEqual([]);
  });
});
