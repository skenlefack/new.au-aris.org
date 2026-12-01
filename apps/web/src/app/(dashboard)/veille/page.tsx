'use client';

// Veille — information watch: triage queue of classified signals, sources and watchlists.
// Lists and forms take the full content area (forms open as a page with a back button);
// details open in a right-hand offcanvas. No modal dialogs.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Radar, Rss, ListFilter, AlertTriangle, Search, ExternalLink, Play, Plus, Trash2, Pencil, X, Download,
  CheckCircle2, Sparkles, Loader2, Layers, Unlink, ArrowLeft, Inbox, Siren, CalendarDays, ShieldCheck, Activity,
  ChevronRight, ChevronLeft, ChevronsLeft, ChevronsRight, Globe2, Clock, Save, Bug, PawPrint, ClipboardEdit,
} from 'lucide-react';
import {
  useVeilleStats, useWatchSignals, useWatchSignal, useWatchSources, useWatchLists, useReviewSignal, useIntegrateSignal,
  useDetachSignal, useVeilleReferentials, useSaveSource, useDeleteSource, useRunSource, useSaveWatchList, useDeleteWatchList, downloadVeilleDataset,
  SIGNAL_STATUSES, SIGNAL_CATEGORIES, RELIABILITY_LEVELS, CONFIDENCE_LEVELS, NEXT_STATUSES,
  type RefOption, type SignalFilters, type SignalStatus, type WatchList, type WatchSource,
} from '@/lib/api/veille';
import { DATA_DOMAINS, DATA_CLASSIFICATIONS } from '@/lib/api/data-sharing';
import { useCollectionCampaigns } from '@/lib/api/workflow-hooks';
import { useFormBuilderTemplatesByIds } from '@/lib/api/form-builder-hooks';
import { resolveTemplateName } from '@/lib/utils/template-names';
import Link from 'next/link';
import { useAuthStore } from '@/lib/stores/auth-store';
import { useLocaleStore } from '@/lib/stores/locale-store';
import { useTranslations, useFormattedDate } from '@/lib/i18n/translations';

type Tab = 'signals' | 'sources' | 'watchlists';
type T = (key: string, params?: Record<string, string | number>) => string;

const MANAGE_ROLES = new Set(['SUPER_ADMIN', 'CONTINENTAL_ADMIN', 'VEILLE_MANAGER']);

const STATUS_STYLE: Record<SignalStatus, string> = {
  NEW: 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-200',
  IN_REVIEW: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200',
  TO_VERIFY: 'bg-purple-100 text-purple-800 dark:bg-purple-900/40 dark:text-purple-200',
  VALIDATED: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200',
  REJECTED: 'bg-gray-200 text-gray-700 dark:bg-gray-700 dark:text-gray-200',
  INTEGRATED: 'bg-teal-100 text-teal-800 dark:bg-teal-900/40 dark:text-teal-200',
};
const SEVERITY_STYLE = ['', 'bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-200', 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200', 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200'];
/** left edge of a signal row, by severity */
const SEVERITY_EDGE = ['', 'border-l-gray-300 dark:border-l-gray-600', 'border-l-amber-400', 'border-l-red-500'];
const priorityStyle = (p: number) =>
  p >= 60 ? 'bg-red-600 text-white' : p >= 35 ? 'bg-amber-500 text-white' : 'bg-[#0B4D2C] text-white';

const input = 'w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm transition focus:border-[#0B4D2C] focus:outline-none focus:ring-2 focus:ring-[#0B4D2C]/20 dark:border-gray-600 dark:bg-gray-800';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-medium transition active:scale-[0.98] disabled:opacity-50';
const btnPrimary = `${btn} bg-[#0B4D2C] text-white shadow-sm hover:bg-[#0a3f25] hover:shadow`;
const btnGhost = `${btn} border border-gray-300 bg-white hover:bg-gray-50 dark:border-gray-600 dark:bg-gray-800 dark:hover:bg-gray-700`;
const btnDanger = `${btn} bg-red-600 text-white hover:bg-red-700`;
const iconBtn = 'rounded-lg p-1.5 text-muted-foreground transition hover:bg-gray-100 hover:text-foreground dark:hover:bg-gray-700';
const card = 'rounded-2xl border border-gray-200 bg-white shadow-sm dark:border-gray-700 dark:bg-gray-800';
/** staggered entrance for list items */
const enter = (i: number) => ({ className: 'opacity-0 animate-fade-in-up', style: { animationDelay: `${Math.min(i, 12) * 35}ms` } });

const splitTerms = (s: string) => s.split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean);
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** Name of a referential code in the user's language, the code itself when unknown. */
const refLabel = (options: RefOption[] | undefined, code: string, locale: string) => {
  const o = options?.find((x) => x.code === code);
  return (o && (o.name[locale] || o.name.en || o.name.fr)) || code;
};

const campaignLabel = (c: any) => (typeof c.name === 'object' ? c.name.fr ?? c.name.en : c.name) ?? c.code;

export default function VeillePage() {
  const t = useTranslations('veille');
  const role = useAuthStore((s) => s.user?.role);
  const canManage = !!role && MANAGE_ROLES.has(role);
  const [tab, setTab] = useState<Tab>('signals');
  // a form takes the whole content area: hide the indicators and tabs meanwhile
  const [formOpen, setFormOpen] = useState(false);
  const [downloadError, setDownloadError] = useState('');
  const stats = useVeilleStats().data?.data;

  const cards = [
    { label: t('statNew'), value: stats?.byStatus?.NEW ?? 0, icon: Inbox, tone: 'text-blue-600 bg-blue-50 dark:bg-blue-900/30 dark:text-blue-300' },
    { label: t('statAlerts'), value: stats?.openAlerts ?? 0, icon: Siren, tone: 'text-red-600 bg-red-50 dark:bg-red-900/30 dark:text-red-300', alert: (stats?.openAlerts ?? 0) > 0 },
    { label: t('statWeek'), value: stats?.last7Days ?? 0, icon: CalendarDays, tone: 'text-amber-600 bg-amber-50 dark:bg-amber-900/30 dark:text-amber-300' },
    { label: t('statValidated'), value: (stats?.byStatus?.VALIDATED ?? 0) + (stats?.byStatus?.INTEGRATED ?? 0), icon: ShieldCheck, tone: 'text-emerald-600 bg-emerald-50 dark:bg-emerald-900/30 dark:text-emerald-300' },
    { label: t('statSources'), value: `${stats?.sources.active ?? 0}/${stats?.sources.total ?? 0}`, icon: Activity, tone: 'text-sky-600 bg-sky-50 dark:bg-sky-900/30 dark:text-sky-300', alert: (stats?.sources.failing ?? 0) > 0 },
  ];
  const tabs = [
    { key: 'signals' as const, label: t('tabSignals'), icon: AlertTriangle, count: stats?.byStatus?.NEW },
    { key: 'sources' as const, label: t('tabSources'), icon: Rss, count: stats?.sources.total },
    { key: 'watchlists' as const, label: t('tabWatchlists'), icon: ListFilter },
  ];

  return (
    <div className="space-y-6 p-4 md:p-6">
      <div className="relative overflow-hidden rounded-2xl border border-emerald-100 bg-gradient-to-br from-emerald-50 via-white to-lime-50/60 p-6 shadow-sm dark:border-emerald-900/50 dark:from-emerald-950/40 dark:via-gray-900 dark:to-gray-900">
        <div className="pointer-events-none absolute -right-10 -top-16 h-56 w-56 rounded-full bg-emerald-200/30 blur-3xl dark:bg-emerald-500/10" />
        <div className="pointer-events-none absolute -bottom-20 right-32 h-40 w-40 rounded-full bg-lime-200/30 blur-3xl dark:bg-lime-500/5" />
        <div className="relative flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="flex items-center gap-4">
            <div className="relative rounded-2xl bg-[#0B4D2C]/10 p-3 text-[#0B4D2C] ring-1 ring-[#0B4D2C]/15 dark:bg-emerald-400/10 dark:text-emerald-300 dark:ring-emerald-400/20">
              <Radar className="h-7 w-7" />
              <span className="absolute right-1.5 top-1.5 h-2 w-2 animate-ping rounded-full bg-emerald-500" />
            </div>
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-[#0B4D2C] dark:text-emerald-200">{t('title')}</h1>
              <p className="max-w-2xl text-sm text-gray-600 dark:text-gray-400">{t('subtitle')}</p>
            </div>
          </div>
          <button
            className={btnPrimary}
            onClick={() => { setDownloadError(''); downloadVeilleDataset().catch((e) => setDownloadError(errMsg(e))); }}
          >
            <Download className="h-4 w-4" /> {t('downloadDataset')}
          </button>
        </div>
        {downloadError && <p className="relative mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-900/30 dark:text-red-300">{downloadError}</p>}
      </div>

      {!formOpen && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            {cards.map((c, i) => (
              <div key={c.label} {...enter(i)} className={`${card} ${enter(i).className} group p-4 transition hover:-translate-y-0.5 hover:shadow-md`}>
                <div className="flex items-start justify-between">
                  <p className="text-xs font-medium text-muted-foreground">{c.label}</p>
                  <span className={`rounded-lg p-1.5 transition group-hover:scale-110 ${c.tone}`}><c.icon className="h-4 w-4" /></span>
                </div>
                <p className={`mt-2 text-2xl font-bold tabular-nums ${c.alert ? 'text-red-600' : ''}`}>{c.value}</p>
              </div>
            ))}
          </div>

          <div className="inline-flex flex-wrap gap-1 rounded-xl bg-gray-100 p-1 dark:bg-gray-800">
            {tabs.map(({ key, label, icon: Icon, count }) => (
              <button
                key={key}
                onClick={() => setTab(key)}
                className={`flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition ${tab === key ? 'bg-white text-[#0B4D2C] shadow-sm dark:bg-gray-700 dark:text-emerald-300' : 'text-muted-foreground hover:text-foreground'}`}
              >
                <Icon className="h-4 w-4" /> {label}
                {count !== undefined && count > 0 && (
                  <span className={`rounded-full px-1.5 text-[11px] tabular-nums ${tab === key ? 'bg-[#0B4D2C]/10' : 'bg-gray-200 dark:bg-gray-700'}`}>{count}</span>
                )}
              </button>
            ))}
          </div>
        </>
      )}

      {tab === 'signals' && <SignalsTab t={t} />}
      {tab === 'sources' && <SourcesTab t={t} canManage={canManage} onFormOpen={setFormOpen} />}
      {tab === 'watchlists' && <WatchListsTab t={t} canManage={canManage} onFormOpen={setFormOpen} />}
    </div>
  );
}

/* ───────────── Signals ───────────── */

function SignalsTab({ t }: { t: T }) {
  const formatDate = useFormattedDate();
  const [filters, setFilters] = useState<SignalFilters>({ status: 'NEW', page: 1, limit: 25 });
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  // alert notifications link to /veille?signal=<id>
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('signal');
    if (id) setSelected(id);
  }, []);
  const { data, isLoading, isError, isFetching } = useWatchSignals(filters);
  const signals = data?.data ?? [];
  const total = data?.meta.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / (filters.limit ?? 25)));
  const set = (patch: Partial<SignalFilters>) => setFilters((f) => ({ ...f, ...patch, page: patch.page ?? 1 }));
  const close = useCallback(() => setSelected(null), []);
  const listTop = useRef<HTMLDivElement>(null);
  const refs = useVeilleReferentials().data?.data;
  const locale = useLocaleStore((st) => st.locale);

  return (
    <div className="space-y-4 animate-fade-in">
      {/* one row on wide screens: search, then the six filters sharing the rest */}
      <div className={`${card} grid grid-cols-2 items-center gap-2 p-3 md:grid-cols-4 xl:grid-cols-[minmax(12rem,2fr)_repeat(6,minmax(0,1fr))]`}>
        <form className="relative col-span-2 md:col-span-4 xl:col-span-1" onSubmit={(e) => { e.preventDefault(); set({ search }); }}>
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-gray-400" />
          <input className={`${input} pl-9 pr-9`} placeholder={t('searchPlaceholder')} value={search} onChange={(e) => setSearch(e.target.value)} />
          {isFetching && !isLoading && <Loader2 className="absolute right-3 top-2.5 h-4 w-4 animate-spin text-muted-foreground" />}
        </form>
        <select className={`${input} min-w-0 truncate`} title={t('allStatuses')} value={filters.status ?? ''} onChange={(e) => set({ status: e.target.value })}>
          <option value="">{t('allStatuses')}</option>
          {SIGNAL_STATUSES.map((s) => <option key={s} value={s}>{t(`status.${s}`)}</option>)}
        </select>
        <select className={`${input} min-w-0 truncate`} title={t('allDomains')} value={filters.domain ?? ''} onChange={(e) => set({ domain: e.target.value })}>
          <option value="">{t('allDomains')}</option>
          {DATA_DOMAINS.map((d) => <option key={d} value={d}>{t(`domain.${d}`)}</option>)}
        </select>
        <select className={`${input} min-w-0 truncate`} title={t('allCategories')} value={filters.category ?? ''} onChange={(e) => set({ category: e.target.value })}>
          <option value="">{t('allCategories')}</option>
          {SIGNAL_CATEGORIES.map((c) => <option key={c} value={c}>{t(`category.${c}`)}</option>)}
        </select>
        <select className={`${input} min-w-0 truncate`} title={t('allSeverities')} value={filters.severity ?? ''} onChange={(e) => set({ severity: e.target.value })}>
          <option value="">{t('allSeverities')}</option>
          {[3, 2, 1].map((s) => <option key={s} value={s}>{t(`severity.${s}`)}</option>)}
        </select>
        <select className={`${input} min-w-0 truncate`} title={t('allDiseases')} value={filters.disease ?? ''} onChange={(e) => set({ disease: e.target.value })}>
          <option value="">{t('allDiseases')}</option>
          {refs?.diseases.map((d) => <option key={d.code} value={d.code}>{refLabel(refs.diseases, d.code, locale)}</option>)}
        </select>
        <select className={`${input} min-w-0 truncate`} title={t('allSpecies')} value={filters.species ?? ''} onChange={(e) => set({ species: e.target.value })}>
          <option value="">{t('allSpecies')}</option>
          {refs?.species.map((d) => <option key={d.code} value={d.code}>{refLabel(refs.species, d.code, locale)}</option>)}
        </select>
      </div>

      <div ref={listTop} className={`${card} scroll-mt-4 overflow-hidden`}>
        {isLoading && <ListSkeleton />}
        {isError && <p className="p-6 text-sm text-red-600">{t('loadError')}</p>}
        {!isLoading && !isError && signals.length === 0 && <EmptyState icon={Inbox} text={t('noSignals')} />}
        <ul className="divide-y divide-gray-100 dark:divide-gray-700">
          {signals.map((s, i) => (
            <li key={s.id} {...enter(i)}>
              <button
                onClick={() => setSelected(s.id)}
                className={`group flex w-full items-start gap-4 border-l-4 p-4 text-left transition hover:bg-gray-50 dark:hover:bg-gray-700/40 ${SEVERITY_EDGE[s.severity]} ${selected === s.id ? 'bg-emerald-50/70 dark:bg-emerald-900/20' : ''}`}
              >
                <span className={`mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-sm font-bold shadow-sm ${priorityStyle(s.priority)}`} title={t('priority')}>{s.priority}</span>
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2 font-medium group-hover:text-[#0B4D2C] dark:group-hover:text-emerald-300">{s.title}</span>
                  <span className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                    <span className="font-medium">{s.source?.name}</span>
                    <span>·</span>
                    <span>{formatDate(s.publishedAt ?? s.collectedAt)}</span>
                    {s.countries.length > 0 && <><span>·</span><Globe2 className="h-3 w-3" /><span>{s.countries.join(', ')}</span></>}
                  </span>
                  <span className="mt-2 flex flex-wrap gap-1.5">
                    <Badge className={STATUS_STYLE[s.status]}>{t(`status.${s.status}`)}</Badge>
                    {s.clusterSize > 1 && (
                      <Badge className="inline-flex items-center gap-1 bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-200">
                        <Layers className="h-3 w-3" /> {t('groupSources', { count: s.clusterSize })}
                      </Badge>
                    )}
                    <Badge className={SEVERITY_STYLE[s.severity]}>{t(`severity.${s.severity}`)}</Badge>
                    <Badge className="bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-200">{t(`category.${s.category}`)}</Badge>
                    <Badge className="bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-200">{t(`domain.${s.domain}`)}</Badge>
                    {(s.diseaseCodes ?? []).map((c) => (
                      <Badge key={`d-${c}`} className="inline-flex items-center gap-1 bg-rose-50 text-rose-700 dark:bg-rose-900/30 dark:text-rose-300"><Bug className="h-3 w-3" /> {refLabel(refs?.diseases, c, locale)}</Badge>
                    ))}
                    {(s.speciesCodes ?? []).slice(0, 3).map((c) => (
                      <Badge key={`s-${c}`} className="inline-flex items-center gap-1 bg-amber-50 text-amber-800 dark:bg-amber-900/30 dark:text-amber-200"><PawPrint className="h-3 w-3" /> {refLabel(refs?.species, c, locale)}</Badge>
                    ))}
                    {(s.aiSummary || s.aiClassification) && <Badge className="inline-flex items-center gap-1 bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300"><Sparkles className="h-3 w-3" /> {t('aiBadge')}</Badge>}
                  </span>
                </span>
                <ChevronRight className="mt-3 h-4 w-4 shrink-0 text-gray-300 transition group-hover:translate-x-0.5 group-hover:text-[#0B4D2C]" />
              </button>
            </li>
          ))}
        </ul>
      </div>

      {total > 0 && (
        <Pagination
          t={t}
          page={Math.min(filters.page ?? 1, pages)}
          pages={pages}
          total={total}
          limit={filters.limit ?? 25}
          busy={isFetching}
          onPage={(page) => { set({ page }); listTop.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}
          onLimit={(limit) => set({ limit })}
        />
      )}

      <Offcanvas open={!!selected} title={t('signalDetail')} onClose={close} t={t}>
        {selected && <SignalDetail id={selected} t={t} />}
      </Offcanvas>
    </div>
  );
}

function SignalDetail({ id, t }: { id: string; t: T }) {
  const formatDate = useFormattedDate();
  const { data, isLoading } = useWatchSignal(id);
  const review = useReviewSignal();
  const integrate = useIntegrateSignal();
  const detach = useDetachSignal();
  const campaigns = useCollectionCampaigns({ limit: 100, status: 'ACTIVE' }).data?.data ?? [];
  const [note, setNote] = useState('');
  const [target, setTarget] = useState<'dataset' | 'campaign'>('dataset');
  const [campaignId, setCampaignId] = useState('');
  const [classification, setClassification] = useState('RESTRICTED');
  const [error, setError] = useState('');
  const refs = useVeilleReferentials().data?.data;
  const locale = useLocaleStore((st) => st.locale);
  const s = data?.data;

  if (isLoading || !s) return <ListSkeleton rows={4} />;

  const run = async (fn: () => Promise<unknown>) => {
    setError('');
    try {
      await fn();
      setNote('');
    } catch (e) {
      setError(errMsg(e));
    }
  };
  const summary = s.aiClassification?.summary_fr || s.aiSummary;
  const locked = s.status === 'INTEGRATED';

  return (
    <div className="space-y-5">
      <div className="space-y-3">
        <div className="flex flex-wrap gap-1.5">
          <Badge className={STATUS_STYLE[s.status]}>{t(`status.${s.status}`)}</Badge>
          <Badge className={SEVERITY_STYLE[s.severity]}>{t(`severity.${s.severity}`)}</Badge>
          {s.clusterSize > 1 && <Badge className="bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-200">{t('groupSources', { count: s.clusterSize })}</Badge>}
        </div>
        <h2 className="text-lg font-semibold leading-snug">{s.title}</h2>
        <a href={s.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 rounded-lg bg-[#8B041D]/5 px-3 py-1.5 text-sm font-medium text-[#8B041D] transition hover:bg-[#8B041D]/10 dark:text-red-300">
          {t('openArticle')} · {s.source?.name} <ExternalLink className="h-3.5 w-3.5" />
        </a>
      </div>

      <div className="grid grid-cols-3 gap-2">
        <Metric label={t('priority')} value={s.priority} className={priorityStyle(s.priority)} />
        <Metric label={t('relevance')} value={`${s.relevance}`} />
        <Metric label={t('reliability')} value={s.reliability} />
      </div>

      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 rounded-xl bg-gray-50 p-4 text-sm dark:bg-gray-900/40">
        <dt className="text-muted-foreground">{t('published')}</dt><dd>{s.publishedAt ? formatDate(s.publishedAt) : '—'}</dd>
        <dt className="text-muted-foreground">{t('countries')}</dt><dd>{s.countries.join(', ') || t('continental')}</dd>
        <dt className="text-muted-foreground">{t('reliability')}</dt><dd>{s.reliability} · {t(`reliabilityLevel.${s.reliability}`)}</dd>
        <dt className="text-muted-foreground">{t('keywords')}</dt><dd>{s.matchedTerms.join(', ') || '—'}</dd>
        <dt className="text-muted-foreground">{t('diseases')}</dt><dd>{(s.diseaseCodes ?? []).map((c) => refLabel(refs?.diseases, c, locale)).join(', ') || '—'}</dd>
        <dt className="text-muted-foreground">{t('species')}</dt><dd>{(s.speciesCodes ?? []).map((c) => refLabel(refs?.species, c, locale)).join(', ') || '—'}</dd>
      </dl>

      {summary && (
        <div className="rounded-xl border border-emerald-200 bg-gradient-to-br from-emerald-50 to-white p-4 text-sm dark:border-emerald-800 dark:from-emerald-900/20 dark:to-transparent">
          <p className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-emerald-800 dark:text-emerald-300"><Sparkles className="h-3.5 w-3.5" /> {t('aiSummary')}</p>
          {summary}
        </div>
      )}
      {s.excerpt && <p className="whitespace-pre-line text-sm leading-relaxed text-gray-700 dark:text-gray-300">{s.excerpt.slice(0, 1200)}</p>}

      <Section title={t('classificationSection')}>
        <div className="grid grid-cols-3 gap-2">
          <label className="text-xs text-muted-foreground">{t('categoryLabel')}
            <select className={input} value={s.category} disabled={locked} onChange={(e) => run(() => review.mutateAsync({ id, category: e.target.value }))}>
              {SIGNAL_CATEGORIES.map((c) => <option key={c} value={c}>{t(`category.${c}`)}</option>)}
            </select>
          </label>
          <label className="text-xs text-muted-foreground">{t('severityLabel')}
            <select className={input} value={s.severity} disabled={locked} onChange={(e) => run(() => review.mutateAsync({ id, severity: Number(e.target.value) }))}>
              {[1, 2, 3].map((v) => <option key={v} value={v}>{t(`severity.${v}`)}</option>)}
            </select>
          </label>
          <label className="text-xs text-muted-foreground">{t('confidence')}
            <select className={input} value={s.confidence} disabled={locked} onChange={(e) => run(() => review.mutateAsync({ id, confidence: e.target.value }))}>
              {CONFIDENCE_LEVELS.map((c) => <option key={c} value={c}>{t(`confidenceLevel.${c}`)}</option>)}
            </select>
          </label>
        </div>
        <CodePicker
          t={t} icon={Bug} label={t('diseases')} options={refs?.diseases} locale={locale} value={s.diseaseCodes ?? []} disabled={locked || review.isPending}
          chip="bg-rose-50 text-rose-700 dark:bg-rose-900/30 dark:text-rose-300"
          onChange={(codes) => run(() => review.mutateAsync({ id, diseaseCodes: codes }))}
        />
        <CodePicker
          t={t} icon={PawPrint} label={t('species')} options={refs?.species} locale={locale} value={s.speciesCodes ?? []} disabled={locked || review.isPending}
          chip="bg-amber-50 text-amber-800 dark:bg-amber-900/30 dark:text-amber-200"
          onChange={(codes) => run(() => review.mutateAsync({ id, speciesCodes: codes }))}
        />
      </Section>

      {!locked && (
        <Section title={t('decision')}>
          <textarea className={input} rows={2} placeholder={t('notePlaceholder')} value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="flex flex-wrap gap-2">
            {NEXT_STATUSES[s.status].map((next) => (
              <button
                key={next}
                disabled={review.isPending}
                className={next === 'VALIDATED' ? btnPrimary : btnGhost}
                onClick={() => run(() => review.mutateAsync({ id, status: next, note: note || undefined }))}
              >
                {review.isPending && review.variables?.status === next && <Loader2 className="h-4 w-4 animate-spin" />}
                {t(`action.${next}`)}
              </button>
            ))}
          </div>
        </Section>
      )}

      {s.status === 'VALIDATED' && (
        <Section title={t('integrate')}>
          <div className="grid grid-cols-2 gap-2">
            {(['dataset', 'campaign'] as const).map((k) => (
              <button
                key={k}
                onClick={() => setTarget(k)}
                className={`rounded-xl border p-3 text-left text-sm transition ${target === k ? 'border-[#0B4D2C] bg-emerald-50 ring-2 ring-[#0B4D2C]/15 dark:bg-emerald-900/20' : 'border-gray-200 hover:border-gray-300 dark:border-gray-700'}`}
              >
                {t(k === 'dataset' ? 'targetDataset' : 'targetCampaign')}
              </button>
            ))}
          </div>
          {target === 'campaign' ? (
            <>
              <select className={input} value={campaignId || s.campaignId || ''} onChange={(e) => setCampaignId(e.target.value)}>
                <option value="">{t('chooseCampaign')}</option>
                {campaigns.map((c: any) => <option key={c.id} value={c.id}>{campaignLabel(c)}</option>)}
              </select>
              <CampaignForms t={t} signalId={id} campaign={campaigns.find((c: any) => c.id === (campaignId || s.campaignId))} />
            </>
          ) : (
            <select className={input} value={classification} onChange={(e) => setClassification(e.target.value)}>
              {DATA_CLASSIFICATIONS.map((c) => <option key={c} value={c}>{t(`classification.${c}`)}</option>)}
            </select>
          )}
          <button
            className={btnPrimary}
            disabled={integrate.isPending || (target === 'campaign' && !(campaignId || s.campaignId))}
            onClick={() => run(() => integrate.mutateAsync({ id, target, campaignId: target === 'campaign' ? campaignId || s.campaignId || undefined : undefined, dataClassification: target === 'dataset' ? classification : undefined, note: note || undefined }))}
          >
            <CheckCircle2 className="h-4 w-4" /> {t('integrateButton')}
          </button>
        </Section>
      )}

      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-900/30 dark:text-red-300">{error}</p>}

      {(s.members?.length ?? 0) > 0 && (
        <Section title={t('sameStory', { count: s.members!.length })} icon={Layers}>
          <p className="text-xs text-muted-foreground">{t('sameStoryHint')}</p>
          <ul className="space-y-2 text-sm">
            {s.members!.map((m) => (
              <li key={m.id} className="flex items-start gap-2 rounded-lg border border-gray-100 p-2.5 transition hover:border-gray-200 dark:border-gray-700">
                <a href={m.url} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1 hover:underline">
                  <span className="line-clamp-2">{m.title}</span>
                  <span className="text-xs text-muted-foreground">{m.source?.name} · {m.reliability}{m.publishedAt ? ` · ${formatDate(m.publishedAt)}` : ''}</span>
                </a>
                {!locked && (
                  <button className={iconBtn} title={t('detach')} aria-label={t('detach')} disabled={detach.isPending} onClick={() => run(() => detach.mutateAsync(m.id))}>
                    <Unlink className="h-3.5 w-3.5" />
                  </button>
                )}
              </li>
            ))}
          </ul>
        </Section>
      )}

      {(s.actions?.length ?? 0) > 0 && (
        <Section title={t('history')} icon={Clock}>
          <ol className="relative space-y-3 border-l border-gray-200 pl-4 text-xs dark:border-gray-700">
            {s.actions!.map((a) => (
              <li key={a.id} className="relative text-muted-foreground">
                <span className="absolute -left-[21px] top-1 h-2.5 w-2.5 rounded-full border-2 border-white bg-[#0B4D2C] dark:border-gray-900" />
                <span className="font-medium text-foreground">{formatDate(a.createdAt, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
                {' · '}{a.toStatus ? t(`status.${a.toStatus}`) : t('edited')} · {a.actorRole}
                {a.note && <span className="block italic">« {a.note} »</span>}
              </li>
            ))}
          </ol>
        </Section>
      )}
    </div>
  );
}

/* ───────────── Sources ───────────── */

const EMPTY_SOURCE: Partial<WatchSource> = { name: '', type: 'RSS', url: '', reliability: 'C', intervalMinutes: 60, isActive: true, countryCode: '', language: '' };

function SourcesTab({ t, canManage, onFormOpen }: { t: T; canManage: boolean; onFormOpen: (open: boolean) => void }) {
  const formatDate = useFormattedDate();
  const { data, isLoading } = useWatchSources();
  const sources = data?.data ?? [];
  const runNow = useRunSource();
  const remove = useDeleteSource();
  const [editing, setEditing] = useState<Partial<WatchSource> | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const detail = sources.find((s) => s.id === detailId) ?? null;
  const closeDetail = useCallback(() => setDetailId(null), []);

  useEffect(() => { onFormOpen(!!editing); return () => onFormOpen(false); }, [editing, onFormOpen]);

  const runSource = async (src: WatchSource) => {
    setMessage(t('scanRunning', { name: src.name }));
    try {
      const r = (await runNow.mutateAsync(src.id)).data;
      setMessage(r.error ? t('scanError', { error: r.error }) : t('scanResult', { fetched: r.fetched, created: r.created, duplicates: r.duplicates }));
    } catch (e) {
      setMessage(errMsg(e));
    }
  };
  const edit = (src: Partial<WatchSource>) => { setDetailId(null); setEditing(src); };

  if (editing) return <SourceForm t={t} initial={editing} onDone={() => setEditing(null)} />;

  return (
    <div className="space-y-4 animate-fade-in">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">{t('sourcesIntro')}</p>
        {canManage && <button className={btnPrimary} onClick={() => edit({ ...EMPTY_SOURCE })}><Plus className="h-4 w-4" /> {t('addSource')}</button>}
      </div>
      {message && (
        <p className="flex items-center gap-2 rounded-xl border border-gray-200 bg-white px-4 py-2.5 text-sm shadow-sm animate-fade-in dark:border-gray-700 dark:bg-gray-800">
          {runNow.isPending ? <Loader2 className="h-4 w-4 animate-spin text-[#0B4D2C]" /> : <CheckCircle2 className="h-4 w-4 text-emerald-600" />}
          <span className="flex-1">{message}</span>
          <button className={iconBtn} aria-label={t('close')} onClick={() => setMessage('')}><X className="h-3.5 w-3.5" /></button>
        </p>
      )}
      <div className={`${card} overflow-x-auto`}>
        {isLoading ? <ListSkeleton /> : (
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-left text-xs uppercase tracking-wide text-muted-foreground dark:bg-gray-900/40">
              <tr><th className="p-3">{t('sourceName')}</th><th className="p-3">{t('type')}</th><th className="p-3">{t('reliability')}</th><th className="p-3">{t('frequency')}</th><th className="p-3">{t('lastRun')}</th><th className="p-3">{t('signals')}</th><th className="p-3" /></tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
              {sources.length === 0 && <tr><td colSpan={7}><EmptyState icon={Rss} text={t('noSources')} /></td></tr>}
              {sources.map((src, i) => (
                <tr key={src.id} {...enter(i)} onClick={() => setDetailId(src.id)} className={`${enter(i).className} cursor-pointer transition hover:bg-gray-50 dark:hover:bg-gray-700/40 ${src.isActive ? '' : 'text-muted-foreground'} ${detailId === src.id ? 'bg-emerald-50/70 dark:bg-emerald-900/20' : ''}`}>
                  <td className="p-3">
                    <p className="flex items-center gap-2 font-medium">
                      <span className={`h-2 w-2 shrink-0 rounded-full ${!src.isActive ? 'bg-gray-300' : src.lastStatus === 'error' ? 'bg-red-500' : 'bg-emerald-500'}`} />
                      {src.name}
                    </p>
                    <p className="max-w-xs truncate pl-4 text-xs text-muted-foreground">{src.url}</p>
                  </td>
                  <td className="p-3">{src.type}{src.countryCode ? ` · ${src.countryCode}` : ''}</td>
                  <td className="p-3">
                    <span className="rounded-md bg-gray-100 px-2 py-0.5 font-semibold dark:bg-gray-700">{src.reliability}</span>
                    {src.suggestedReliability && src.suggestedReliability !== src.reliability && (
                      <p className="mt-1 text-xs text-amber-600 dark:text-amber-400">{t('suggestedReliability', { grade: src.suggestedReliability })}</p>
                    )}
                  </td>
                  <td className="p-3">{t('everyMinutes', { n: src.intervalMinutes })}</td>
                  <td className="p-3">
                    {src.lastRunAt ? formatDate(src.lastRunAt, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—'}
                    {src.lastStatus === 'error' && <p className="max-w-[14rem] truncate text-xs text-red-600" title={src.lastError ?? ''}>{src.lastError}</p>}
                  </td>
                  <td className="p-3">
                    <span className="font-semibold tabular-nums">{src.signalCount ?? 0}</span>
                    <ValidationRate src={src} t={t} />
                  </td>
                  <td className="p-3" onClick={(e) => e.stopPropagation()}>
                    {canManage && (
                      <div className="flex justify-end gap-1">
                        <button title={t('runNow')} className={iconBtn} disabled={runNow.isPending} onClick={() => runSource(src)}><Play className="h-4 w-4" /></button>
                        <button title={t('edit')} className={iconBtn} onClick={() => edit(src)}><Pencil className="h-4 w-4" /></button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <Offcanvas open={!!detail} title={t('sourceDetail')} onClose={closeDetail} t={t}
        footer={detail && canManage ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <ConfirmDelete t={t} label={t('delete')} question={t('confirmDeleteSource')} pending={remove.isPending}
              onConfirm={() => remove.mutateAsync(detail.id).then(closeDetail)} />
            <div className="flex gap-2">
              <button className={btnGhost} disabled={runNow.isPending} onClick={() => runSource(detail)}><Play className="h-4 w-4" /> {t('runNow')}</button>
              <button className={btnPrimary} onClick={() => edit(detail)}><Pencil className="h-4 w-4" /> {t('edit')}</button>
            </div>
          </div>
        ) : undefined}
      >
        {detail && (
          <div className="space-y-5">
            <div>
              <div className="flex flex-wrap gap-1.5">
                <Badge className={detail.isActive ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200' : 'bg-gray-200 text-gray-700'}>{detail.isActive ? t('active') : t('inactive')}</Badge>
                <Badge className="bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-200">{detail.type === 'GDELT' ? t('typeGdelt') : t('typeRss')}</Badge>
              </div>
              <h2 className="mt-2 text-lg font-semibold">{detail.name}</h2>
              <a href={detail.url} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex max-w-full items-center gap-1 break-all text-sm text-[#8B041D] hover:underline dark:text-red-300">
                {detail.url} <ExternalLink className="h-3.5 w-3.5 shrink-0" />
              </a>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <Metric label={t('signals')} value={detail.signalCount ?? 0} />
              <Metric label={t('statValidated')} value={detail.validatedCount ?? 0} />
              <Metric label={t('rejectedLabel')} value={detail.rejectedCount ?? 0} />
            </div>
            <Section title={t('triageRecord')}>
              <ValidationRate src={detail} t={t} bar />
              <p className="text-sm">
                {t('reliability')} : <strong>{detail.reliability}</strong> · {t(`reliabilityLevel.${detail.reliability}`)}
                {detail.suggestedReliability && detail.suggestedReliability !== detail.reliability && (
                  <span className="ml-2 text-amber-600 dark:text-amber-400">{t('suggestedReliability', { grade: detail.suggestedReliability })}</span>
                )}
              </p>
              {!detail.suggestedReliability && <p className="text-xs text-muted-foreground">{t('reliabilityPending')}</p>}
            </Section>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 rounded-xl bg-gray-50 p-4 text-sm dark:bg-gray-900/40">
              <dt className="text-muted-foreground">{t('frequency')}</dt><dd>{t('everyMinutes', { n: detail.intervalMinutes })}</dd>
              <dt className="text-muted-foreground">{t('countryCode')}</dt><dd>{detail.countryCode || '—'}</dd>
              <dt className="text-muted-foreground">{t('language')}</dt><dd>{detail.language || '—'}</dd>
              <dt className="text-muted-foreground">{t('lastRun')}</dt><dd>{detail.lastRunAt ? formatDate(detail.lastRunAt, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : t('never')}{detail.lastRunAt ? ` · ${detail.lastItemCount}` : ''}</dd>
            </dl>
            {detail.lastStatus === 'error' && detail.lastError && (
              <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-800 dark:bg-red-900/20 dark:text-red-300">
                <p className="text-xs font-semibold">{t('lastError')}</p>{detail.lastError}
              </div>
            )}
          </div>
        )}
      </Offcanvas>
    </div>
  );
}

function ValidationRate({ src, t, bar }: { src: WatchSource; t: T; bar?: boolean }) {
  const triaged = (src.validatedCount ?? 0) + (src.rejectedCount ?? 0);
  if (triaged === 0) return bar ? <p className="text-sm text-muted-foreground">{t('noTriageYet')}</p> : null;
  const rate = Math.round((100 * (src.validatedCount ?? 0)) / triaged);
  return (
    <div className={bar ? 'space-y-1.5' : ''}>
      {bar && (
        <div className="h-2 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700">
          <div className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-[#0B4D2C] transition-all duration-700" style={{ width: `${rate}%` }} />
        </div>
      )}
      <p className="text-xs text-muted-foreground">{t('validationRate', { rate, n: triaged })}</p>
    </div>
  );
}

function SourceForm({ t, initial, onDone }: { t: T; initial: Partial<WatchSource>; onDone: () => void }) {
  const save = useSaveSource();
  const [form, setForm] = useState<Partial<WatchSource>>(initial);
  const [error, setError] = useState('');
  const set = (patch: Partial<WatchSource>) => setForm((f) => ({ ...f, ...patch }));

  const submit = async () => {
    setError('');
    try {
      await save.mutateAsync({ ...form, countryCode: form.countryCode || null, language: form.language || null });
      onDone();
    } catch (e) {
      setError(errMsg(e));
    }
  };

  return (
    <FormPage
      t={t} back={t('backToSources')} title={form.id ? t('editSource') : t('addSource')} hint={t('sourceFormHint')}
      onBack={onDone} onSave={submit} saving={save.isPending} error={error}
    >
      <FormSection title={t('sectionIdentity')} icon={Rss}>
        <Field label={t('sourceName')}><input className={input} autoFocus value={form.name ?? ''} onChange={(e) => set({ name: e.target.value })} /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('type')}>
            <select className={input} value={form.type} onChange={(e) => set({ type: e.target.value as WatchSource['type'], url: e.target.value === 'GDELT' && !form.url ? 'https://api.gdeltproject.org/api/v2/doc/doc' : form.url })}>
              <option value="RSS">{t('typeRss')}</option>
              <option value="GDELT">{t('typeGdelt')}</option>
            </select>
          </Field>
          <Field label={t('reliability')}>
            <select className={input} value={form.reliability} onChange={(e) => set({ reliability: e.target.value })}>
              {RELIABILITY_LEVELS.map((r) => <option key={r} value={r}>{r} · {t(`reliabilityLevel.${r}`)}</option>)}
            </select>
          </Field>
        </div>
        <Field label={t('url')} hint={form.type === 'GDELT' ? t('gdeltHint') : t('rssHint')}><input className={input} value={form.url ?? ''} onChange={(e) => set({ url: e.target.value })} /></Field>
      </FormSection>
      <FormSection title={t('sectionCollection')} icon={Clock}>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label={t('countryCode')}><input className={input} maxLength={2} value={form.countryCode ?? ''} onChange={(e) => set({ countryCode: e.target.value.toUpperCase() })} /></Field>
          <Field label={t('language')}><input className={input} maxLength={5} value={form.language ?? ''} onChange={(e) => set({ language: e.target.value.toLowerCase() })} /></Field>
          <Field label={t('frequencyMinutes')}><input className={input} type="number" min={15} value={form.intervalMinutes ?? 60} onChange={(e) => set({ intervalMinutes: Number(e.target.value) })} /></Field>
        </div>
        <Toggle label={t('active')} checked={!!form.isActive} onChange={(v) => set({ isActive: v })} />
      </FormSection>
    </FormPage>
  );
}

/* ───────────── Watchlists ───────────── */

interface WatchListForm { id?: string; name: string; description: string; domain: string; campaignId: string; anyTerms: string; allTerms: string; excludeTerms: string; countries: string; isActive: boolean }

const toForm = (w?: WatchList): WatchListForm => ({
  id: w?.id, name: w?.name ?? '', description: w?.description ?? '', domain: w?.domain ?? 'animal-health', campaignId: w?.campaignId ?? '',
  anyTerms: (w?.anyTerms ?? []).join('\n'), allTerms: (w?.allTerms ?? []).join(', '), excludeTerms: (w?.excludeTerms ?? []).join(', '),
  countries: (w?.countries ?? []).join(', '), isActive: w?.isActive ?? true,
});

function WatchListsTab({ t, canManage, onFormOpen }: { t: T; canManage: boolean; onFormOpen: (open: boolean) => void }) {
  const { data, isLoading } = useWatchLists();
  const lists = data?.data ?? [];
  const campaigns = useCollectionCampaigns({ limit: 100 }).data?.data ?? [];
  const remove = useDeleteWatchList();
  const [form, setForm] = useState<WatchListForm | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const detail = lists.find((w) => w.id === detailId) ?? null;
  const closeDetail = useCallback(() => setDetailId(null), []);
  const campaignName = useMemo(() => {
    const m = new Map<string, string>();
    for (const c of campaigns as any[]) m.set(c.id, campaignLabel(c));
    return m;
  }, [campaigns]);

  useEffect(() => { onFormOpen(!!form); return () => onFormOpen(false); }, [form, onFormOpen]);
  const edit = (w?: WatchList) => { setDetailId(null); setForm(toForm(w)); };

  if (form) return <WatchListFormPage t={t} initial={form} campaigns={campaigns as any[]} campaignName={campaignName} onDone={() => setForm(null)} />;

  return (
    <div className="space-y-4 animate-fade-in">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">{t('watchlistsIntro')}</p>
        {canManage && <button className={btnPrimary} onClick={() => edit()}><Plus className="h-4 w-4" /> {t('addWatchlist')}</button>}
      </div>
      {isLoading && <ListSkeleton />}
      {!isLoading && lists.length === 0 && <div className={card}><EmptyState icon={ListFilter} text={t('noWatchlists')} /></div>}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {lists.map((w, i) => (
          <button
            key={w.id} {...enter(i)} onClick={() => setDetailId(w.id)}
            className={`${card} ${enter(i).className} group relative overflow-hidden p-5 text-left transition hover:-translate-y-0.5 hover:shadow-md ${w.isActive ? '' : 'opacity-60'} ${detailId === w.id ? 'ring-2 ring-[#0B4D2C]/30' : ''}`}
          >
            <span className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-[#0B4D2C] to-emerald-400 opacity-0 transition group-hover:opacity-100" />
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-semibold group-hover:text-[#0B4D2C] dark:group-hover:text-emerald-300">{w.name}</p>
                <p className="text-xs text-muted-foreground">{t(`domain.${w.domain}`)}{w.campaignId ? ` · ${campaignName.get(w.campaignId) ?? t('linkedCampaign')}` : ''}</p>
              </div>
              <span className="shrink-0 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300">{t('termsCount', { count: w.anyTerms.length })}</span>
            </div>
            <div className="mt-3 flex flex-wrap gap-1">
              {w.anyTerms.slice(0, 8).map((term) => <Badge key={term} className="bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-200">{term}</Badge>)}
              {w.anyTerms.length > 8 && <Badge className="bg-gray-100 text-gray-500 dark:bg-gray-700">+{w.anyTerms.length - 8}</Badge>}
            </div>
            {w.countries.length > 0 && <p className="mt-3 flex items-center gap-1 text-xs text-muted-foreground"><Globe2 className="h-3 w-3" /> {w.countries.join(', ')}</p>}
          </button>
        ))}
      </div>

      <Offcanvas open={!!detail} title={t('watchlistDetail')} onClose={closeDetail} t={t}
        footer={detail && canManage ? (
          <div className="flex items-center justify-between gap-2">
            <ConfirmDelete t={t} label={t('delete')} question={t('confirmDeleteWatchlist')} pending={remove.isPending}
              onConfirm={() => remove.mutateAsync(detail.id).then(closeDetail)} />
            <button className={btnPrimary} onClick={() => edit(detail)}><Pencil className="h-4 w-4" /> {t('edit')}</button>
          </div>
        ) : undefined}
      >
        {detail && (
          <div className="space-y-5">
            <div>
              <Badge className={detail.isActive ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200' : 'bg-gray-200 text-gray-700'}>{detail.isActive ? t('active') : t('inactive')}</Badge>
              <h2 className="mt-2 text-lg font-semibold">{detail.name}</h2>
              <p className="text-sm text-muted-foreground">{t(`domain.${detail.domain}`)}{detail.campaignId ? ` · ${campaignName.get(detail.campaignId) ?? t('linkedCampaign')}` : ''}</p>
              {detail.description && <p className="mt-2 text-sm">{detail.description}</p>}
            </div>
            <Section title={`${t('anyTerms')} (${detail.anyTerms.length})`}>
              <div className="flex flex-wrap gap-1.5">
                {detail.anyTerms.map((term) => <Badge key={term} className="bg-emerald-50 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-200">{term}</Badge>)}
              </div>
            </Section>
            {detail.allTerms.length > 0 && (
              <Section title={t('allTerms')}>
                <div className="flex flex-wrap gap-1.5">{detail.allTerms.map((term) => <Badge key={term} className="bg-sky-50 text-sky-800 dark:bg-sky-900/30 dark:text-sky-200">{term}</Badge>)}</div>
              </Section>
            )}
            {detail.excludeTerms.length > 0 && (
              <Section title={t('excludeTerms')}>
                <div className="flex flex-wrap gap-1.5">{detail.excludeTerms.map((term) => <Badge key={term} className="bg-red-50 text-red-700 line-through decoration-red-300 dark:bg-red-900/30 dark:text-red-300">{term}</Badge>)}</div>
              </Section>
            )}
            <Section title={t('countries')}>
              <p className="text-sm">{detail.countries.length ? detail.countries.join(', ') : t('continental')}</p>
            </Section>
          </div>
        )}
      </Offcanvas>
    </div>
  );
}

function WatchListFormPage({ t, initial, campaigns, campaignName, onDone }: {
  t: T; initial: WatchListForm; campaigns: any[]; campaignName: Map<string, string>; onDone: () => void;
}) {
  const save = useSaveWatchList();
  const [form, setForm] = useState<WatchListForm>(initial);
  const [error, setError] = useState('');
  const set = (patch: Partial<WatchListForm>) => setForm((f) => ({ ...f, ...patch }));
  const termCount = splitTerms(form.anyTerms).length;

  const submit = async () => {
    setError('');
    try {
      await save.mutateAsync({
        id: form.id, name: form.name, description: form.description, domain: form.domain, campaignId: form.campaignId || null,
        anyTerms: splitTerms(form.anyTerms), allTerms: splitTerms(form.allTerms), excludeTerms: splitTerms(form.excludeTerms),
        countries: splitTerms(form.countries).map((c) => c.toUpperCase()), isActive: form.isActive,
      });
      onDone();
    } catch (e) {
      setError(errMsg(e));
    }
  };

  return (
    <FormPage
      t={t} back={t('backToWatchlists')} title={form.id ? t('editWatchlist') : t('addWatchlist')} hint={t('watchlistFormHint')}
      onBack={onDone} onSave={submit} saving={save.isPending} error={error}
    >
      <FormSection title={t('sectionIdentity')} icon={ListFilter}>
        <Field label={t('watchlistName')}><input className={input} autoFocus value={form.name} onChange={(e) => set({ name: e.target.value })} /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('domainLabel')}>
            <select className={input} value={form.domain} onChange={(e) => set({ domain: e.target.value })}>
              {DATA_DOMAINS.map((d) => <option key={d} value={d}>{t(`domain.${d}`)}</option>)}
            </select>
          </Field>
          <Field label={t('linkedCampaign')}>
            <select className={input} value={form.campaignId} onChange={(e) => set({ campaignId: e.target.value })}>
              <option value="">{t('noCampaign')}</option>
              {campaigns.map((c) => <option key={c.id} value={c.id}>{campaignName.get(c.id)}</option>)}
            </select>
          </Field>
        </div>
      </FormSection>
      <FormSection title={t('sectionTerms')} icon={Search}>
        <Field label={`${t('anyTerms')} · ${t('termsCount', { count: termCount })}`} hint={t('anyTermsHint')}>
          <textarea className={`${input} font-mono text-[13px]`} rows={8} value={form.anyTerms} onChange={(e) => set({ anyTerms: e.target.value })} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('allTerms')} hint={t('allTermsHint')}><input className={input} value={form.allTerms} onChange={(e) => set({ allTerms: e.target.value })} /></Field>
          <Field label={t('excludeTerms')} hint={t('excludeTermsHint')}><input className={input} value={form.excludeTerms} onChange={(e) => set({ excludeTerms: e.target.value })} /></Field>
        </div>
      </FormSection>
      <FormSection title={t('sectionScope')} icon={Globe2}>
        <Field label={t('countries')} hint={t('countriesHint')}><input className={input} value={form.countries} onChange={(e) => set({ countries: e.target.value })} /></Field>
        <Toggle label={t('active')} checked={form.isActive} onChange={(v) => set({ isActive: v })} />
      </FormSection>
    </FormPage>
  );
}

/* ───────────── UI helpers ───────────── */

/** Master Data codes as removable chips, plus a list to add one. */
/** Forms of the chosen campaign, opened pre-filled from the signal; the signal is integrated when the fiche is sent. */
function CampaignForms({ t, signalId, campaign }: { t: T; signalId: string; campaign?: any }) {
  const locale = useLocaleStore((st) => st.locale);
  const ids: string[] = campaign
    ? (Array.isArray(campaign.formTemplateIds) && campaign.formTemplateIds.length > 0
      ? campaign.formTemplateIds
      : [campaign.formTemplateId ?? campaign.templateId].filter(Boolean))
    : [];
  const templates = useFormBuilderTemplatesByIds(ids);
  if (!campaign || ids.length === 0) return null;
  return (
    <div className="space-y-2 rounded-xl border border-dashed border-emerald-300 bg-emerald-50/50 p-3 animate-fade-in dark:border-emerald-800 dark:bg-emerald-900/10">
      <p className="text-xs text-muted-foreground">{t('prefillHint')}</p>
      <div className="flex flex-col gap-1.5">
        {ids.map((tplId, i) => {
          const tpl = (templates[i]?.data as any)?.data;
          return (
            <Link
              key={tplId}
              href={`/collecte/campaigns/${campaign.id}/submit/${tplId}?fromSignal=${signalId}`}
              className="group flex items-center gap-2 rounded-lg bg-white px-3 py-2 text-sm font-medium text-[#0B4D2C] shadow-sm ring-1 ring-emerald-200 transition hover:bg-emerald-50 hover:shadow dark:bg-gray-800 dark:text-emerald-300 dark:ring-emerald-800"
            >
              <ClipboardEdit className="h-4 w-4 shrink-0" />
              <span className="min-w-0 flex-1 truncate">{tpl ? resolveTemplateName(tpl.name, locale) : t('openPrefilledForm')}</span>
              <ChevronRight className="h-4 w-4 shrink-0 transition group-hover:translate-x-0.5" />
            </Link>
          );
        })}
      </div>
    </div>
  );
}

function CodePicker({ t, icon: Icon, label, options, locale, value, chip, disabled, onChange }: {
  t: T; icon: React.ComponentType<{ className?: string }>; label: string; options?: RefOption[]; locale: string;
  value: string[]; chip: string; disabled: boolean; onChange: (codes: string[]) => void;
}) {
  const free = (options ?? []).filter((o) => !value.includes(o.code));
  return (
    <div className="space-y-1.5">
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Icon className="h-3.5 w-3.5" /> {label}</p>
      <div className="flex flex-wrap items-center gap-1.5">
        {value.length === 0 && <span className="text-xs italic text-muted-foreground">{t('noCode')}</span>}
        {value.map((c) => (
          <span key={c} className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium animate-fade-in ${chip}`}>
            {refLabel(options, c, locale)}
            {!disabled && (
              <button type="button" aria-label={t('removeCode')} className="rounded-full p-0.5 transition hover:bg-black/10" onClick={() => onChange(value.filter((x) => x !== c))}>
                <X className="h-3 w-3" />
              </button>
            )}
          </span>
        ))}
        {!disabled && free.length > 0 && (
          <select
            className="rounded-full border border-dashed border-gray-300 bg-transparent px-2.5 py-0.5 text-xs text-muted-foreground transition hover:border-[#0B4D2C] focus:outline-none dark:border-gray-600"
            value=""
            onChange={(e) => e.target.value && onChange([...value, e.target.value])}
          >
            <option value="">+ {t('addCode')}</option>
            {free.map((o) => <option key={o.code} value={o.code}>{refLabel(options, o.code, locale)}</option>)}
          </select>
        )}
      </div>
    </div>
  );
}

const PAGE_SIZES = [10, 25, 50, 100];

/** Page numbers to show: always the first and last, the current one and its neighbours, '…' for the gaps. */
function pageWindow(page: number, pages: number): Array<number | '…'> {
  const keep = new Set([1, pages, page - 1, page, page + 1].filter((n) => n >= 1 && n <= pages));
  // no lone '…' standing for a single page
  if (keep.has(3) || page <= 3) keep.add(2);
  if (keep.has(pages - 2) || page >= pages - 2) keep.add(pages - 1);
  const sorted = [...keep].filter((n) => n >= 1 && n <= pages).sort((a, b) => a - b);
  const out: Array<number | '…'> = [];
  sorted.forEach((n, i) => {
    if (i > 0 && n - sorted[i - 1] > 1) out.push('…');
    out.push(n);
  });
  return out;
}

function Pagination({ t, page, pages, total, limit, busy, onPage, onLimit }: {
  t: T; page: number; pages: number; total: number; limit: number; busy: boolean;
  onPage: (page: number) => void; onLimit: (limit: number) => void;
}) {
  const from = (page - 1) * limit + 1;
  const to = Math.min(total, page * limit);
  const nav = 'inline-flex h-9 min-w-9 items-center justify-center rounded-lg px-2 text-sm font-medium transition disabled:pointer-events-none disabled:opacity-40';
  const idle = `${nav} text-gray-700 hover:bg-gray-100 dark:text-gray-200 dark:hover:bg-gray-700`;
  return (
    <div className={`${card} flex flex-col gap-3 px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between`}>
      <div className="flex flex-wrap items-center gap-3 text-muted-foreground">
        <span>
          {t('rangeOf', { from, to, total })}
          {busy && <Loader2 className="ml-2 inline h-3.5 w-3.5 animate-spin" />}
        </span>
        <label className="flex items-center gap-2">
          <span className="hidden sm:inline">{t('perPage')}</span>
          <select
            className="rounded-lg border border-gray-300 bg-white px-2 py-1 text-sm text-foreground focus:border-[#0B4D2C] focus:outline-none focus:ring-2 focus:ring-[#0B4D2C]/20 dark:border-gray-600 dark:bg-gray-800"
            value={limit}
            onChange={(e) => onLimit(Number(e.target.value))}
            aria-label={t('perPage')}
          >
            {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
      </div>
      {pages > 1 && (
        <nav className="flex items-center justify-center gap-1" aria-label={t('pagination')}>
          <button className={`${idle} hidden sm:inline-flex`} disabled={page <= 1} onClick={() => onPage(1)} title={t('firstPage')} aria-label={t('firstPage')}>
            <ChevronsLeft className="h-4 w-4" />
          </button>
          <button className={idle} disabled={page <= 1} onClick={() => onPage(page - 1)} title={t('previous')} aria-label={t('previous')}>
            <ChevronLeft className="h-4 w-4" />
          </button>
          {pageWindow(page, pages).map((n, i) =>
            n === '…' ? (
              <span key={`gap-${i}`} className="px-1 text-muted-foreground">…</span>
            ) : (
              <button
                key={n}
                onClick={() => n !== page && onPage(n)}
                aria-current={n === page ? 'page' : undefined}
                className={n === page ? `${nav} bg-[#0B4D2C] text-white shadow-sm` : `${idle} tabular-nums`}
              >
                {n}
              </button>
            ),
          )}
          <button className={idle} disabled={page >= pages} onClick={() => onPage(page + 1)} title={t('next')} aria-label={t('next')}>
            <ChevronRight className="h-4 w-4" />
          </button>
          <button className={`${idle} hidden sm:inline-flex`} disabled={page >= pages} onClick={() => onPage(pages)} title={t('lastPage')} aria-label={t('lastPage')}>
            <ChevronsRight className="h-4 w-4" />
          </button>
        </nav>
      )}
    </div>
  );
}

function Badge({ className, children }: { className: string; children: React.ReactNode }) {
  return <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${className}`}>{children}</span>;
}

function Metric({ label, value, className }: { label: string; value: React.ReactNode; className?: string }) {
  return (
    <div className={`rounded-xl p-3 text-center ${className ?? 'bg-gray-50 dark:bg-gray-900/40'}`}>
      <p className="text-xl font-bold tabular-nums">{value}</p>
      <p className={`text-[11px] ${className ? 'text-white/80' : 'text-muted-foreground'}`}>{label}</p>
    </div>
  );
}

function Section({ title, icon: Icon, children }: { title: string; icon?: React.ComponentType<{ className?: string }>; children: React.ReactNode }) {
  return (
    <section className="space-y-2.5 border-t border-gray-100 pt-4 dark:border-gray-700">
      <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{Icon && <Icon className="h-3.5 w-3.5" />}{title}</h3>
      {children}
    </section>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1.5 text-sm">
      <span className="font-medium">{label}</span>
      {children}
      {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
    </label>
  );
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={checked} onClick={() => onChange(!checked)} className="flex items-center gap-3 text-sm font-medium">
      <span className={`relative h-6 w-11 rounded-full transition ${checked ? 'bg-[#0B4D2C]' : 'bg-gray-300 dark:bg-gray-600'}`}>
        <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${checked ? 'left-[22px]' : 'left-0.5'}`} />
      </span>
      {label}
    </button>
  );
}

function EmptyState({ icon: Icon, text }: { icon: React.ComponentType<{ className?: string }>; text: string }) {
  return (
    <div className="flex flex-col items-center gap-3 p-10 text-center text-sm text-muted-foreground">
      <span className="rounded-2xl bg-gray-100 p-4 dark:bg-gray-700"><Icon className="h-6 w-6" /></span>
      {text}
    </div>
  );
}

function ListSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="space-y-3 p-4">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex animate-pulse gap-4">
          <div className="h-10 w-10 rounded-xl bg-gray-200 dark:bg-gray-700" />
          <div className="flex-1 space-y-2"><div className="h-4 w-3/4 rounded bg-gray-200 dark:bg-gray-700" /><div className="h-3 w-1/3 rounded bg-gray-100 dark:bg-gray-700/60" /></div>
        </div>
      ))}
    </div>
  );
}

/** Two-step delete inside the page: no browser confirm dialog. */
function ConfirmDelete({ t, label, question, pending, onConfirm }: { t: T; label: string; question: string; pending: boolean; onConfirm: () => Promise<unknown> }) {
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!asking) return;
    const timer = setTimeout(() => setAsking(false), 6000);
    return () => clearTimeout(timer);
  }, [asking]);
  if (!asking) {
    return <button className={`${btn} text-red-600 hover:bg-red-50 dark:hover:bg-red-900/30`} onClick={() => setAsking(true)}><Trash2 className="h-4 w-4" /> {label}</button>;
  }
  return (
    <div className="flex flex-wrap items-center gap-2 animate-fade-in">
      <span className="text-xs text-red-700 dark:text-red-300">{error || question}</span>
      <button className={btnDanger} disabled={pending} onClick={() => onConfirm().catch((e) => setError(errMsg(e)))}>
        {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />} {t('confirmDelete')}
      </button>
      <button className={btnGhost} onClick={() => setAsking(false)}>{t('cancel')}</button>
    </div>
  );
}

/** A form shown as a page of the content area, with a back button and a sticky action bar. */
function FormPage({ t, back, title, hint, onBack, onSave, saving, error, children }: {
  t: T; back: string; title: string; hint: string; onBack: () => void; onSave: () => void; saving: boolean; error: string; children: React.ReactNode;
}) {
  return (
    <div className="animate-fade-in-up opacity-0">
      <button onClick={onBack} className="group mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground transition hover:text-[#0B4D2C] dark:hover:text-emerald-300">
        <ArrowLeft className="h-4 w-4 transition group-hover:-translate-x-0.5" /> {back}
      </button>
      <div className="mb-6">
        <h2 className="text-xl font-bold tracking-tight">{title}</h2>
        <p className="text-sm text-muted-foreground">{hint}</p>
      </div>
      <form onSubmit={(e) => { e.preventDefault(); onSave(); }} className="space-y-5">
        {children}
        <div className="sticky bottom-0 z-10 -mx-4 flex items-center justify-between gap-3 border-t border-gray-200 bg-white/90 px-4 py-3 backdrop-blur md:-mx-6 md:px-6 dark:border-gray-700 dark:bg-gray-900/90">
          <span className="text-sm text-red-600">{error}</span>
          <div className="flex gap-2">
            <button type="button" className={btnGhost} onClick={onBack}>{t('cancel')}</button>
            <button type="submit" className={btnPrimary} disabled={saving}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} {t('save')}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}

function FormSection({ title, icon: Icon, children }: { title: string; icon: React.ComponentType<{ className?: string }>; children: React.ReactNode }) {
  return (
    <section className={`${card} grid gap-6 p-6 lg:grid-cols-[14rem_minmax(0,1fr)]`}>
      <div className="flex items-start gap-3">
        <span className="rounded-xl bg-[#0B4D2C]/10 p-2 text-[#0B4D2C] dark:text-emerald-300"><Icon className="h-4 w-4" /></span>
        <h3 className="pt-1 font-semibold">{title}</h3>
      </div>
      <div className="space-y-4">{children}</div>
    </section>
  );
}

/** Right-hand panel for details; slides in and out, closes on Escape or backdrop click. */
function Offcanvas({ open, title, onClose, footer, children, t }: {
  open: boolean; title: string; onClose: () => void; footer?: React.ReactNode; children: React.ReactNode; t: T;
}) {
  const [mounted, setMounted] = useState(open);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    if (open) {
      setMounted(true);
      const frame = requestAnimationFrame(() => requestAnimationFrame(() => setShown(true)));
      return () => cancelAnimationFrame(frame);
    }
    setShown(false);
    const timer = setTimeout(() => setMounted(false), 300);
    return () => clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!mounted) return null;
  return (
    <div className="fixed inset-0 z-50" aria-labelledby="veille-offcanvas-title" role="dialog">
      <div className={`absolute inset-0 bg-gray-900/30 backdrop-blur-[2px] transition-opacity duration-300 ${shown ? 'opacity-100' : 'opacity-0'}`} onClick={onClose} />
      <aside className={`absolute inset-y-0 right-0 flex w-full max-w-xl flex-col bg-white shadow-2xl transition-transform duration-300 ease-out dark:bg-gray-900 ${shown ? 'translate-x-0' : 'translate-x-full'}`}>
        <div className="h-1 bg-gradient-to-r from-[#0B4D2C] via-emerald-500 to-[#8B041D]" />
        <header className="flex items-center justify-between border-b border-gray-200 px-5 py-3.5 dark:border-gray-700">
          <h2 id="veille-offcanvas-title" className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">{title}</h2>
          <button onClick={onClose} aria-label={t('close')} className={iconBtn}><X className="h-5 w-5" /></button>
        </header>
        <div className="flex-1 overflow-y-auto px-5 py-5">{children}</div>
        {footer && <footer className="border-t border-gray-200 bg-gray-50/80 px-5 py-3 dark:border-gray-700 dark:bg-gray-800/60">{footer}</footer>}
      </aside>
    </div>
  );
}
