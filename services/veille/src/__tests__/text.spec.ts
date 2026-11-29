import { describe, it, expect } from 'vitest';
import {
  classifyCategory, concernsAfrica, suggestReliability, classifySeverity, corroborationBonus, countryText, detectCountries, findClusterLead, isNearDuplicate,
  matchWatchList, normalize, priorityScore, titleKey, titleTokens, urlHash,
} from '../lib/text';

const rule = { id: 'w1', domain: 'animal-health', anyTerms: ['peste des petits ruminants', 'PPR'], allTerms: [], excludeTerms: ['football'], countries: [] };

describe('normalize and hashes', () => {
  it('removes accents, case and punctuation', () => {
    expect(normalize("Épizootie: l'Éthiopie!")).toBe(' epizootie l ethiopie ');
  });
  it('ignores tracking parameters and www in URL hashes', () => {
    expect(urlHash('https://www.site.org/a/?utm_source=x#top')).toBe(urlHash('https://site.org/a'));
  });
  it('ignores a trailing outlet name in title keys', () => {
    expect(titleKey('Can aquaculture unlock sustainable economic growth - Republikein - Jou Land')).toBe(titleKey('Can aquaculture unlock sustainable economic growth'));
    expect(titleKey('Anthrax outbreak in Kenya | The Star')).toBe(titleKey('Anthrax outbreak in Kenya'));
    expect(titleKey('Short - title')).not.toBe(titleKey('Short'));
  });
  it('gives the same title key to the same story', () => {
    expect(titleKey('PPR outbreak in Kenya')).toBe(titleKey('ppr  OUTBREAK in kenya!'));
  });
});

describe('matchWatchList', () => {
  it('matches a multi-word term without accents', () => {
    const m = matchWatchList(rule, normalize('Foyer de Peste des Petits Ruminants au Tchad'), []);
    expect(m?.matchedTerms).toEqual(['peste des petits ruminants']);
  });
  it('matches on word boundaries only', () => {
    expect(matchWatchList(rule, normalize('The PPRS index'), [])).toBeNull();
  });
  it('applies exclusions', () => {
    expect(matchWatchList(rule, normalize('PPR football club'), [])).toBeNull();
  });
  it('requires every mandatory term', () => {
    const r = { ...rule, allTerms: ['kenya'] };
    expect(matchWatchList(r, normalize('PPR in Uganda'), [])).toBeNull();
    expect(matchWatchList(r, normalize('PPR in Kenya'), [])?.matchedTerms).toEqual(['kenya', 'PPR']);
  });
  it('applies the country filter', () => {
    const r = { ...rule, countries: ['KE'] };
    expect(matchWatchList(r, normalize('PPR'), ['UG'])).toBeNull();
    expect(matchWatchList(r, normalize('PPR'), ['KE'])).not.toBeNull();
  });
});

describe('detectCountries', () => {
  it('finds countries in English and French', () => {
    expect(detectCountries(normalize('Outbreak in Côte d’Ivoire and Sénégal'))).toEqual(['CI', 'SN']);
  });
  it('does not read Guinea in Guinea-Bissau or Sudan in South Sudan', () => {
    expect(detectCountries(normalize('Guinea-Bissau and South Sudan'))).toEqual(['GW', 'SS']);
  });
  it('keeps Niger and Nigeria apart', () => {
    expect(detectCountries(normalize('Nigeria reports'))).toEqual(['NG']);
  });
});

describe('concernsAfrica', () => {
  it('keeps items about a Member State, a REC or Africa', () => {
    expect(concernsAfrica(normalize('Bird flu in poultry'), ['NG'])).toBe(true);
    expect(concernsAfrica(normalize('IGAD ministers meet on livestock'), [])).toBe(true);
    expect(concernsAfrica(normalize("Grippe aviaire en Afrique de l'Ouest"), [])).toBe(true);
  });
  it('drops items with no African link', () => {
    expect(concernsAfrica(normalize('Bird flu found in Iowa dairy herds'), [])).toBe(false);
  });
});

describe('classification', () => {
  it('detects an outbreak alert', () => {
    const t = normalize('Anthrax outbreak: 40 cattle dead, quarantine declared');
    expect(classifyCategory(t)).toBe('outbreak');
    expect(classifySeverity(t)).toBe(3);
  });
  it('detects market information', () => {
    expect(classifyCategory(normalize('Le prix du bétail grimpe sur le marché de Maradi'))).toBe('market');
  });
  it('ranks fresh reliable alerts above old unreliable news', () => {
    const now = new Date('2026-11-26T12:00:00Z');
    expect(priorityScore(80, 3, 'A', new Date('2026-11-26T08:00:00Z'), now)).toBeGreaterThan(priorityScore(80, 1, 'E', new Date('2026-09-01'), now));
  });
});

describe('story groups', () => {
  const entry = (id: string, title: string, leadId = id) => ({ id, leadId, titleKey: titleKey(title), tokens: titleTokens(title) });
  const pool = [
    entry('a', 'Oyetola seeks Polish investment in Nigeria’s fisheries, aquaculture sectors - OnePage Africa'),
    entry('b', 'Fièvre aphteuse : Maurice attend les résultats des analyses, le Botswana en renfort - lexpress.mu'),
  ];

  it('groups a reworded title from another outlet with its lead', () => {
    const t = 'Oyetola woos polish investors to Nigeria’s fisheries, aquaculture sectors - Eye Witness News';
    expect(findClusterLead(pool, titleKey(t), titleTokens(t))).toBe('a');
    const long = 'Oyetola Woos Polish Investors to Nigeria’s Fisheries Sector: Opportunities for Aquaculture and Fish Businesses - MSME Africa';
    expect(findClusterLead([...pool, entry('c', 'Oyetola woos polish investors to Nigeria’s fisheries, aquaculture sectors', 'a')], titleKey(long), titleTokens(long))).toBe('a');
  });
  it('keeps different stories on the same topic apart', () => {
    const t = 'Fièvre aphteuse : Maurice reprend les importations de Namibie, 6 281 animaux sous surveillance - Le Mauricien';
    expect(findClusterLead(pool, titleKey(t), titleTokens(t))).toBeNull();
    expect(isNearDuplicate(titleTokens('Anthrax outbreak in Kenya'), titleTokens('Anthrax outbreak in Uganda'))).toBe(false);
  });
  it('caps the corroboration bonus', () => {
    expect([1, 2, 5, 9].map(corroborationBonus)).toEqual([0, 5, 20, 20]);
  });
});

describe('countryText', () => {
  it('ignores the AllAfrica byline and the DRC does not tag the Republic of the Congo', () => {
    const text = countryText("Congo-Kinshasa: Anthrax Outbreak Kills Hippos in DR Congo's Virunga National Park",
      '[Ghanaian Times] WHILE the Democratic Republic of the Congo (DRC) continues to grapple with Ebola');
    expect(detectCountries(text)).toEqual(['CD']);
  });
  it('does not read the Niger Delta or the Gulf of Guinea as countries', () => {
    expect(detectCountries(normalize('Oil spill in the Niger Delta reaches the Gulf of Guinea, Nigeria says'))).toEqual(['NG']);
  });
});

describe('category rules', () => {
  it('reads domain words in EN, FR and PT', () => {
    expect(classifyCategory(normalize('Lion and tiger cubs rescued in South Africa trafficking investigation'))).toBe('wildlife');
    expect(classifyCategory(normalize('Huit pays adoptent à Tunis un protocole contre le braconnage des oiseaux'), 'wildlife')).toBe('wildlife');
    expect(classifyCategory(normalize('Huit pays adoptent à Tunis un protocole contre le braconnage des oiseaux'))).toBe('policy');
    expect(classifyCategory(normalize('Misuse of pesticides threatens Kenya honey production'))).toBe('production');
    expect(classifyCategory(normalize('Oyetola woos Polish investors to Nigeria fisheries sector'))).toBe('market');
  });
  it('falls back on the domain when no term decides', () => {
    expect(classifyCategory(normalize('Somalia marks World Fisheries Day'), 'fisheries')).toBe('production');
    expect(classifyCategory(normalize('Somalia marks World Fisheries Day'))).toBe('other');
  });
});

describe('concernsAfrica and disease names', () => {
  it('does not take African swine fever in the Americas for an African story', () => {
    expect(concernsAfrica(normalize('Travelers: help stop the spread of African swine fever'), [])).toBe(false);
    expect(concernsAfrica(normalize('African swine fever outbreak spreads across Africa'), [])).toBe(true);
    expect(concernsAfrica(normalize('Peste porcine africaine au Nigeria'), ['NG'])).toBe(true);
  });
});

describe('suggestReliability', () => {
  it('waits for enough triaged signals', () => {
    expect(suggestReliability('C', 5, 2)).toBeNull();
  });
  it('moves a grade up or down with the validation rate', () => {
    expect(suggestReliability('C', 9, 1)).toBe('B');
    expect(suggestReliability('C', 2, 10)).toBe('D');
    expect(suggestReliability('C', 5, 5)).toBe('C');
  });
  it('stays within A–F', () => {
    expect(suggestReliability('A', 10, 0)).toBe('A');
    expect(suggestReliability('F', 0, 10)).toBe('F');
  });
});
