'use client';

import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/utils';
import { useAuthStore, type UserRole } from '@/lib/stores/auth-store';
import { useDomainStore, ROUTE_TO_DOMAIN } from '@/lib/stores/domain-store';
import { useLocaleStore } from '@/lib/stores/locale-store';
import { useOffline } from '@/hooks/use-offline';
import { useTranslations } from '@/lib/i18n/translations';
import { usePublicDomains } from '@/lib/api/settings-hooks';
import { useOpenTicketCount } from '@/lib/api/support-hooks';
import { useWorkflowPendingCount } from '@/lib/api/hooks';
import { usePlatformConfig } from '@/hooks/usePlatformConfig';
import { resolveIcon } from '@/lib/lucide-icon-map';
import type { LucideIcon } from 'lucide-react';
import {
  LayoutDashboard,
  HeartPulse,
  Wheat,
  Fish,
  TrendingUp,
  BookOpen,
  ClipboardList,
  GitPullRequestArrow,
  Database,
  ShieldCheck,
  BarChart3,
  FileBarChart,
  HardDrive,
  PieChart,
  Layers,
  Settings,
  X,
  PawPrint,
  Bug,
  Landmark,
  CloudSun,
  Share2,
  ClipboardCheck,
  NotebookPen,
  LifeBuoy,
  Presentation,
  FileUp,
  Briefcase,
  Network,
  WifiOff,
  Radar,
} from 'lucide-react';

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */

interface NavItem {
  tKey: string;
  /** Direct label (used for dynamic domain items instead of tKey) */
  label?: string;
  href: string;
  icon: LucideIcon;
  matchPrefix: string;
  badge?: string;
  disabled?: boolean;
  /** Whether this item is a dynamic domain */
  isDomain?: boolean;
  /** Domain code (e.g. 'animal-health') for domain items */
  domainCode?: string;
  /** Hex color from domain config */
  domainColor?: string;
}

interface NavGroup {
  tKey: string;
  items: NavItem[];
}

/* ------------------------------------------------------------------ */
/*  Static navigation groups (non-domain sections)                     */
/* ------------------------------------------------------------------ */

const STATIC_GROUPS: NavGroup[] = [
  {
    tKey: 'sectionOverview',
    items: [
      { tKey: 'home', href: '/home', icon: LayoutDashboard, matchPrefix: '/home' },
      { tKey: 'myDashboards', href: '/my-dashboards', icon: LayoutDashboard, matchPrefix: '/my-dashboards' },
    ],
  },
  // sectionDomain is built dynamically — see buildDomainGroup()
  {
    tKey: 'sectionPaid',
    items: [
      { tKey: 'paidDashboard', href: '/paid', icon: BarChart3, matchPrefix: '/paid' },
      { tKey: 'paidCollecte', href: '/paid-collecte', icon: NotebookPen, matchPrefix: '/paid-collecte' },
    ],
  },
  {
    tKey: 'sectionOperations',
    items: [
      { tKey: 'collecte', href: '/collecte', icon: ClipboardList, matchPrefix: '/collecte' },
      { tKey: 'dataImport', href: '/ingest', icon: FileUp, matchPrefix: '/ingest' },
      { tKey: 'workflow', href: '/workflow', icon: GitPullRequestArrow, matchPrefix: '/workflow' },
      { tKey: 'masterData', href: '/master-data', icon: Database, matchPrefix: '/master-data' },
    ],
  },
  {
    tKey: 'sectionMonitoring',
    items: [
      { tKey: 'quality', href: '/quality', icon: ShieldCheck, matchPrefix: '/quality' },
      { tKey: 'interopHub', href: '/interop-hub', icon: Network, matchPrefix: '/interop-hub' },
      { tKey: 'veille', href: '/veille', icon: Radar, matchPrefix: '/veille' },
      { tKey: 'analytics', href: '/analytics', icon: BarChart3, matchPrefix: '/analytics' },
      { tKey: 'historicalData', href: '/historical', icon: HardDrive, matchPrefix: '/historical' },
      { tKey: 'reports', href: '/reports', icon: FileBarChart, matchPrefix: '/reports' },
      { tKey: 'slideshows', href: '/slideshows', icon: Presentation, matchPrefix: '/slideshows' },
      { tKey: 'programmeMonitoring', href: '/programme-monitoring', icon: Briefcase, matchPrefix: '/programme-monitoring' },
    ],
  },
  {
    tKey: 'sectionCollaboration',
    items: [
      { tKey: 'dataSharing', href: '/data-sharing', icon: Share2, matchPrefix: '/data-sharing' },
    ],
  },
  {
    tKey: 'sectionBiTools',
    items: [
      { tKey: 'superset', href: '/bi-tools/superset', icon: Layers, matchPrefix: '/bi-tools/superset' },
      { tKey: 'metabase', href: '/bi-tools/metabase', icon: PieChart, matchPrefix: '/bi-tools/metabase' },
    ],
  },
  {
    tKey: 'sectionAdmin',
    items: [
      { tKey: 'flashConsole', href: '/reports/flash-console', icon: ClipboardCheck, matchPrefix: '/reports/flash-console' },
      { tKey: 'settings', href: '/settings', icon: Settings, matchPrefix: '/settings' },
      { tKey: 'support', href: '/support', icon: LifeBuoy, matchPrefix: '/support' },
    ],
  },
];

/* ------------------------------------------------------------------ */
/*  Fallback domain items (when API is unavailable)                    */
/* ------------------------------------------------------------------ */

const FALLBACK_DOMAIN_ITEMS: NavItem[] = [
  { tKey: 'animalHealth', href: '/animal-health', icon: HeartPulse, matchPrefix: '/animal-health', isDomain: true },
  { tKey: 'livestock', href: '/livestock', icon: Wheat, matchPrefix: '/livestock', isDomain: true },
  { tKey: 'fisheries', href: '/fisheries', icon: Fish, matchPrefix: '/fisheries', isDomain: true },
  { tKey: 'tradeSps', href: '/trade', icon: TrendingUp, matchPrefix: '/trade', isDomain: true },
  { tKey: 'wildlife', href: '/wildlife', icon: PawPrint, matchPrefix: '/wildlife', isDomain: true },
  { tKey: 'apiculture', href: '/apiculture', icon: Bug, matchPrefix: '/apiculture', isDomain: true },
  { tKey: 'governance', href: '/governance', icon: Landmark, matchPrefix: '/governance', isDomain: true },
  { tKey: 'climateEnv', href: '/climate-env', icon: CloudSun, matchPrefix: '/climate-env', isDomain: true },
  { tKey: 'knowledge', href: '/knowledge/admin', icon: BookOpen, matchPrefix: '/knowledge/admin', isDomain: true },
];

/* ------------------------------------------------------------------ */
/*  Domain code → route path mapping (for known mismatches)            */
/* ------------------------------------------------------------------ */

const CODE_TO_ROUTE: Record<string, string> = {
  'livestock-prod': '/livestock',
  'trade-sps': '/trade',
  'knowledge-hub': '/knowledge/admin',
};

/**
 * Routes that work offline (data prefetched to IndexedDB).
 * Everything else is disabled when the browser is offline.
 */
const OFFLINE_AVAILABLE_ROUTES = new Set([
  '/home',
  '/my-dashboards',
  '/collecte',
  '/settings',
]);

function domainHref(domain: { code: string; metadata?: Record<string, unknown> | null }): string {
  // 1. Explicit href in metadata takes priority
  if (domain.metadata && typeof domain.metadata === 'object' && typeof (domain.metadata as any).href === 'string') {
    return (domain.metadata as any).href;
  }
  // 2. Known code → route mapping
  if (CODE_TO_ROUTE[domain.code]) return CODE_TO_ROUTE[domain.code];
  // 3. Default: /<code>
  return `/${domain.code}`;
}

/* ------------------------------------------------------------------ */
/*  Build domain NavGroup from API data                                */
/* ------------------------------------------------------------------ */

function buildDomainGroup(
  apiDomains: any[] | undefined,
  locale: string,
): NavGroup {
  // If API data is available, build dynamic items
  if (apiDomains && apiDomains.length > 0) {
    const activeDomains = apiDomains.filter((d: any) => d.isActive !== false);
    const items: NavItem[] = activeDomains.map((d: any) => {
      const href = domainHref(d);
      const name: Record<string, string> = d.name ?? {};
      const displayLabel = name[locale] || name.en || d.code;
      return {
        tKey: d.code, // used as fallback key
        label: displayLabel,
        href,
        icon: resolveIcon(d.icon),
        matchPrefix: href,
        isDomain: true,
        domainCode: d.code,
        domainColor: d.color ?? undefined,
      };
    });
    return { tKey: 'sectionDomain', items };
  }

  // Fallback: use static domain items (add domainCode from ROUTE_TO_DOMAIN)
  const fallbackWithCodes = FALLBACK_DOMAIN_ITEMS.map((item) => ({
    ...item,
    domainCode: ROUTE_TO_DOMAIN[item.href] ?? item.href.slice(1),
  }));
  return { tKey: 'sectionDomain', items: fallbackWithCodes };
}

/* ------------------------------------------------------------------ */
/*  Role-based access                                                  */
/* ------------------------------------------------------------------ */

/** Non-domain routes that each role can access */
const ROLE_STATIC_ACCESS: Record<UserRole, Set<string>> = {
  FIELD_AGENT: new Set(['/home', '/collecte', '/ingest', '/workflow', '/data-sharing', '/support']),
  ANALYST: new Set([
    '/home', '/my-dashboards', '/paid', '/paid-collecte', '/analytics', '/historical', '/reports', '/data-sharing', '/support',
    '/bi-tools/superset', '/bi-tools/metabase',
  ]),
  WAHIS_FOCAL_POINT: new Set([
    '/home', '/my-dashboards', '/paid', '/paid-collecte', '/collecte', '/analytics', '/historical', '/reports', '/interop-hub', '/data-sharing', '/support',
    '/bi-tools/superset', '/bi-tools/metabase',
  ]),
  DATA_STEWARD: new Set([
    '/home', '/my-dashboards', '/paid', '/paid-collecte', '/collecte', '/ingest', '/analytics', '/historical', '/reports', '/quality', '/workflow', '/data-sharing', '/programme-monitoring', '/veille', '/support',
    '/bi-tools/superset', '/bi-tools/metabase',
  ]),
  NATIONAL_ADMIN: new Set([
    '/home', '/my-dashboards', '/paid', '/paid-collecte', '/collecte', '/ingest', '/analytics', '/historical', '/reports', '/reports/flash-console', '/quality', '/workflow',
    '/master-data', '/settings', '/data-sharing', '/programme-monitoring', '/veille', '/support',
    '/bi-tools/superset', '/bi-tools/metabase',
  ]),
  REC_ADMIN: new Set([
    '/home', '/my-dashboards', '/paid', '/paid-collecte', '/collecte', '/ingest', '/workflow', '/master-data', '/quality',
    '/interop-hub', '/analytics', '/historical', '/reports', '/reports/flash-console', '/settings', '/data-sharing', '/programme-monitoring', '/veille', '/support',
    '/bi-tools/superset', '/bi-tools/metabase',
  ]),
  CONTINENTAL_ADMIN: new Set(), // full access handled below
  SUPER_ADMIN: new Set(), // full access handled below
  KNOWLEDGE_MANAGER: new Set(['/home', '/knowledge/admin', '/data-sharing']),
  NATIONAL_LABORATORY: new Set([
    '/home', '/my-dashboards', '/collecte', '/analytics', '/historical', '/reports',
    '/bi-tools/superset', '/bi-tools/metabase',
  ]),
  REGIONAL_LABORATORY: new Set([
    '/home', '/my-dashboards', '/collecte', '/analytics', '/historical', '/reports',
    '/bi-tools/superset', '/bi-tools/metabase',
  ]),
  CONTINENTAL_LABORATORY: new Set([
    '/home', '/my-dashboards', '/collecte', '/analytics', '/historical', '/reports',
    '/bi-tools/superset', '/bi-tools/metabase',
  ]),
  PAID_ADMIN: new Set([
    '/home', '/my-dashboards', '/paid', '/paid-collecte', '/collecte', '/workflow',
    '/master-data',
    '/bi-tools/superset', '/bi-tools/metabase',
    '/support',
  ]),
  // information watch team: the veille page, plus the usual read-only context
  VEILLE_MANAGER: new Set(['/home', '/my-dashboards', '/veille', '/analytics', '/reports', '/support']),
  VEILLE_ANALYST: new Set(['/home', '/my-dashboards', '/veille', '/support']),
  DECISION_MAKER: new Set([
    '/home', '/my-dashboards', '/analytics', '/historical', '/reports', '/slideshows',
    '/bi-tools/superset', '/bi-tools/metabase',
    '/support',
  ]),
  INTEROP_MANAGER: new Set([
    '/home', '/my-dashboards', '/interop-hub', '/interop', '/data-sharing', '/analytics',
    '/historical', '/reports', '/collecte', '/workflow', '/quality',
    '/bi-tools/superset', '/bi-tools/metabase',
    '/support',
  ]),
};

/** Roles that have access to ALL business domains */
const ALL_DOMAIN_ROLES: Set<UserRole> = new Set([
  'ANALYST', 'WAHIS_FOCAL_POINT', 'DATA_STEWARD',
  'NATIONAL_ADMIN', 'REC_ADMIN', 'CONTINENTAL_ADMIN', 'SUPER_ADMIN',
  'NATIONAL_LABORATORY', 'REGIONAL_LABORATORY', 'CONTINENTAL_LABORATORY',
  'DECISION_MAKER',
] as UserRole[]);

/** FIELD_AGENT can see domain routes — access controlled by domain assignment, not hardcoded list */

/**
 * Filter nav groups by role AND user's assigned domains.
 * @param hasAccess - from useDomainStore, checks if user has a specific domain code
 */
function filterGroupsByRole(
  role: UserRole | undefined,
  groups: NavGroup[],
  hasAccess: (code: string) => boolean,
): NavGroup[] {
  if (!role) return [];

  // CONTINENTAL_ADMIN and SUPER_ADMIN see everything (hasAccess returns true for all)
  if (role === 'CONTINENTAL_ADMIN' || role === 'SUPER_ADMIN') {
    return groups.filter((g) => g.items.length > 0);
  }

  const staticAllowed = ROLE_STATIC_ACCESS[role];
  if (!staticAllowed) return [];

  return groups
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => {
        if (item.isDomain) {
          // Domain items: role must allow domain access + user must be assigned
          const roleAllowed = ALL_DOMAIN_ROLES.has(role) || role === 'FIELD_AGENT';
          if (!roleAllowed) return false;
          // REC and National Admins see every domain of their tenant
          if (role === 'REC_ADMIN' || role === 'NATIONAL_ADMIN') return true;
          // Strict check: user must have this domain assigned
          if (item.domainCode) return hasAccess(item.domainCode);
          return true;
        }
        // Static items: check the static access set
        return staticAllowed.has(item.matchPrefix);
      }),
    }))
    .filter((group) => group.items.length > 0);
}

/* ------------------------------------------------------------------ */
/*  Sidebar — Entity-colored gradient with decorative effects          */
/* ------------------------------------------------------------------ */

interface SidebarProps {
  collapsed: boolean;
  mobileOpen: boolean;
  onMobileClose: () => void;
}

export function Sidebar({
  collapsed,
  mobileOpen,
  onMobileClose,
}: SidebarProps) {
  const pathname = usePathname();
  const { user } = useAuthStore();
  const locale = useLocaleStore((s) => s.locale);
  const t = useTranslations('nav');
  const hasAccess = useDomainStore((s) => s.hasAccess);
  const { isOnline } = useOffline();

  // Platform branding from settings config
  const { name: platformName, logoUrl: platformLogoUrl } = usePlatformConfig();

  // Fetch active domains from public API (no auth needed, cached 5min)
  const { data: domainData } = usePublicDomains();
  const apiDomains: any[] = (domainData as any)?.data ?? [];

  // Build all nav groups with dynamic domain section
  const allGroups = useMemo(() => {
    const domainGroup = buildDomainGroup(apiDomains, locale);
    // Insert domain group after sectionOverview (index 0)
    return [STATIC_GROUPS[0], domainGroup, ...STATIC_GROUPS.slice(1)];
  }, [apiDomains, locale]);

  const filteredGroups = filterGroupsByRole(user?.role, allGroups, hasAccess);

  // Open ticket count badge for admins
  const ADMIN_ROLES_SET = new Set(['SUPER_ADMIN', 'CONTINENTAL_ADMIN', 'REC_ADMIN', 'NATIONAL_ADMIN']);
  const isAdminUser = user?.role && ADMIN_ROLES_SET.has(user.role);
  const { data: ticketCountData } = useOpenTicketCount();
  const openTicketCount = isAdminUser ? (ticketCountData?.data?.count ?? 0) : 0;

  // Workflow badge: to-validate + returned + rejected count
  const { badgeTotal: wfBadgeTotal } = useWorkflowPendingCount();
  const workflowPendingCount = wfBadgeTotal ?? 0;

  // Inject dynamic badges + offline disabling into nav items
  const visibleGroups = useMemo(() => {
    return filteredGroups.map((group) => ({
      ...group,
      items: group.items.map((item) => {
        let patched = item;
        // Badges
        if (patched.tKey === 'support' && openTicketCount > 0) {
          patched = { ...patched, badge: String(openTicketCount) };
        }
        if (patched.tKey === 'workflow' && workflowPendingCount > 0) {
          patched = { ...patched, badge: String(workflowPendingCount) };
        }
        // Offline: disable items that require network
        if (!isOnline && !OFFLINE_AVAILABLE_ROUTES.has(patched.matchPrefix)) {
          patched = { ...patched, disabled: true };
        }
        return patched;
      }),
    }));
  }, [filteredGroups, openTicketCount, workflowPendingCount, isOnline]);

  const sidebarRef = useRef<HTMLElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  /* ---- Active-link detection ---- */
  function isActive(item: NavItem): boolean {
    if (item.matchPrefix === '/home') return pathname === '/home' || pathname === '/';
    return pathname.startsWith(item.matchPrefix);
  }

  /* ---- Close mobile sidebar on Escape ---- */
  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (e.key === 'Escape' && mobileOpen) onMobileClose();
    },
    [mobileOpen, onMobileClose],
  );

  useEffect(() => {
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [handleKeyDown]);

  /* ---- Focus management ---- */
  useEffect(() => {
    if (mobileOpen && closeButtonRef.current) {
      closeButtonRef.current.focus();
    }
  }, [mobileOpen]);

  /* ---- Close mobile sidebar on route change ---- */
  useEffect(() => {
    if (mobileOpen) onMobileClose();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  /* ---- Position tooltip at the right edge of the nav item (fixed) ---- */
  const handleTooltipEnter = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    if (!collapsed) return;
    const tooltip = e.currentTarget.querySelector('.sidebar-tooltip') as HTMLElement | null;
    if (!tooltip) return;
    const rect = e.currentTarget.getBoundingClientRect();
    tooltip.style.top = `${rect.top + rect.height / 2}px`;
    tooltip.style.left = `${rect.right + 14}px`;
  }, [collapsed]);

  /* ---- Resolve label: dynamic label or translation key ---- */
  function getLabel(item: NavItem): string {
    if (item.label) return item.label;
    return t(item.tKey);
  }

  /* ---- Render a DISABLED nav item ---- */
  function renderDisabledItem(item: NavItem) {
    const Icon = item.icon;
    const label = getLabel(item);
    const offlineDisabled = !isOnline && !OFFLINE_AVAILABLE_ROUTES.has(item.matchPrefix);
    return (
      <div key={item.matchPrefix} className="group relative" onMouseEnter={handleTooltipEnter}>
        <div
          className={cn(
            'flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium cursor-not-allowed opacity-40',
            collapsed && 'justify-center px-0',
          )}
          title={offlineDisabled ? t('offlineUnavailable') : undefined}
        >
          <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg text-slate-300 dark:text-slate-600">
            <Icon className="h-[18px] w-[18px]" />
          </span>
          {!collapsed && (
            <span className="truncate text-slate-400 dark:text-slate-600">{label}</span>
          )}
          {!collapsed && offlineDisabled && (
            <WifiOff className="ml-auto h-3.5 w-3.5 flex-shrink-0 text-amber-400 dark:text-amber-500" />
          )}
          {!collapsed && !offlineDisabled && item.badge && (
            <span className="ml-auto rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-400 dark:bg-slate-800 dark:text-slate-500">
              {item.badge}
            </span>
          )}
        </div>
        {collapsed && (
          <div className="sidebar-tooltip">
            <div className="sidebar-tooltip-arrow" />
            {label}{offlineDisabled ? ' (offline)' : item.badge ? ` (${item.badge})` : ''}
          </div>
        )}
      </div>
    );
  }

  /* ---- Render an ACTIVE nav item (clickable link) ---- */
  function renderActiveItem(item: NavItem) {
    const active = isActive(item);
    const Icon = item.icon;
    const label = getLabel(item);
    return (
      <div key={item.href} className="group relative" onMouseEnter={handleTooltipEnter}>
        <Link
          href={item.href}
          aria-current={active ? 'page' : undefined}
          className={cn(
            'flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium',
            'transition-all duration-150',
            active
              ? 'sidebar-active-item text-slate-900 dark:text-white'
              : 'text-slate-600 dark:text-slate-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] hover:text-slate-900 dark:hover:text-white',
            collapsed && 'justify-center px-0',
          )}
        >
          <span
            className={cn(
              'flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg transition-colors duration-150',
              active
                ? 'text-[var(--color-accent)]'
                : 'text-slate-400 dark:text-slate-500 group-hover:text-slate-600 dark:group-hover:text-slate-300',
            )}
            style={active ? { backgroundColor: 'var(--color-accent-light)' } : undefined}
          >
            <Icon className="h-[18px] w-[18px]" />
          </span>
          {!collapsed && <span className="truncate">{label}</span>}
          {/* Domain color dot */}
          {!collapsed && item.isDomain && item.domainColor && (
            <span
              className="ml-auto h-2 w-2 flex-shrink-0 rounded-full"
              style={{ backgroundColor: item.domainColor }}
            />
          )}
          {/* Dynamic badge (e.g. open ticket count) */}
          {!collapsed && item.badge && !item.isDomain && (
            <span className="ml-auto flex h-5 min-w-5 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-bold text-white">
              {item.badge}
            </span>
          )}
        </Link>

        {/* Tooltip — fixed position, escapes overflow-y-auto clipping */}
        {collapsed && (
          <div className="sidebar-tooltip">
            <div className="sidebar-tooltip-arrow" />
            {label}
          </div>
        )}
      </div>
    );
  }

  /* ---- Render nav item — dispatches to active or disabled ---- */
  function renderNavItem(item: NavItem) {
    if (item.disabled === true) {
      return renderDisabledItem(item);
    }
    return renderActiveItem(item);
  }

  /* ---- Decorative background effects (circles, arcs, bubbles) ---- */
  const decorativeElements = (
    <div className="pointer-events-none absolute inset-0 overflow-hidden">
      {/* Large circle — top right */}
      <div
        className="absolute -top-16 -right-16 h-56 w-56 rounded-full"
        style={{ background: 'radial-gradient(circle, rgba(var(--color-accent-rgb), 0.10) 0%, transparent 70%)' }}
      />
      {/* Medium circle — bottom left */}
      <div
        className="absolute -bottom-12 -left-12 h-44 w-44 rounded-full"
        style={{ background: 'radial-gradient(circle, rgba(var(--color-accent-rgb), 0.08) 0%, transparent 70%)' }}
      />
      {/* Small bubble — center right */}
      <div
        className="absolute top-[45%] -right-6 h-28 w-28 rounded-full"
        style={{ background: 'radial-gradient(circle, rgba(var(--color-accent-rgb), 0.06) 0%, transparent 70%)' }}
      />
      {/* Arc / ring — upper left area */}
      <div
        className="absolute top-32 -left-14 h-48 w-48 rounded-full"
        style={{ border: '2px solid rgba(var(--color-accent-rgb), 0.06)' }}
      />
      {/* Small dot bubble — mid-left */}
      <div
        className="absolute top-[60%] left-6 h-10 w-10 rounded-full"
        style={{ background: 'rgba(var(--color-accent-rgb), 0.06)' }}
      />
      {/* Tiny accent dot — top center */}
      <div
        className="absolute top-20 left-[55%] h-5 w-5 rounded-full"
        style={{ background: 'rgba(var(--color-accent-rgb), 0.08)' }}
      />
      {/* Large arc ring — bottom right */}
      <div
        className="absolute -bottom-20 -right-20 h-64 w-64 rounded-full"
        style={{ border: '1.5px solid rgba(var(--color-accent-rgb), 0.05)' }}
      />
    </div>
  );

  /* ---- Shared sidebar content ---- */
  const sidebarContent = (
    <>
      {/* Decorative background effects */}
      {decorativeElements}

      {/* Logo area */}
      <div className={cn(
        'relative z-10 flex h-16 flex-shrink-0 items-center px-4',
        'border-b border-slate-200/60 dark:border-white/[0.06]',
        collapsed && 'justify-center px-2',
      )}>
        <div className="flex items-center gap-2.5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={platformLogoUrl}
            alt={platformName}
            className={cn(
              'flex-shrink-0 object-contain',
              collapsed ? 'h-9 w-9' : 'h-10 w-10',
            )}
          />
          {!collapsed && (
            <span
              className="font-bold leading-none tracking-tight"
              style={{ fontSize: '1.9rem', color: '#800020' }}
            >
              {platformName}
            </span>
          )}
        </div>

        {/* Mobile close button */}
        <button
          ref={closeButtonRef}
          onClick={onMobileClose}
          className="ml-auto flex items-center justify-center rounded-lg p-1.5 text-slate-400 dark:text-slate-500 hover:bg-black/[0.06] dark:hover:bg-white/10 hover:text-slate-600 dark:hover:text-white lg:hidden"
          aria-label="Close navigation"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Navigation */}
      <nav
        className="relative z-10 flex-1 overflow-y-auto px-3 py-3 sidebar-scrollbar"
        aria-label="Main navigation"
      >
        {visibleGroups.map((group, gi) => (
          <div key={group.tKey} className={cn(gi > 0 && 'mt-5')}>
            {/* Section label */}
            {collapsed ? (
              <div className="mx-auto my-2 h-px w-6 bg-slate-200 dark:bg-white/10" />
            ) : (
              <p className="mb-2 px-3 text-[10px] font-semibold uppercase tracking-[0.15em] text-slate-400 dark:text-slate-500">
                {t(group.tKey)}
              </p>
            )}
            <div className="space-y-0.5">
              {group.items.map(renderNavItem)}
            </div>
          </div>
        ))}
      </nav>
    </>
  );

  return (
    <>
      {/* ----- Desktop sidebar (>= lg) ----- */}
      <aside
        ref={sidebarRef}
        style={{ width: collapsed ? 'var(--sidebar-collapsed-width)' : 'var(--sidebar-width)' }}
        className={cn(
          'relative hidden lg:flex h-screen flex-col flex-shrink-0',
          'border-r border-slate-200/80 dark:border-white/[0.06]',
          'sidebar-gradient',
          'sidebar-transition',
        )}
      >
        {sidebarContent}
      </aside>

      {/* ----- Mobile sidebar overlay (< lg) ----- */}

      {/* Backdrop */}
      <div
        className={cn(
          'fixed inset-0 z-40 bg-black/60 backdrop-blur-sm transition-opacity duration-300 lg:hidden',
          mobileOpen
            ? 'opacity-100 pointer-events-auto'
            : 'opacity-0 pointer-events-none',
        )}
        onClick={onMobileClose}
        aria-hidden="true"
      />

      {/* Slide-over panel */}
      <aside
        className={cn(
          'relative fixed inset-y-0 left-0 z-50 flex w-[260px] flex-col',
          'sidebar-gradient shadow-2xl',
          'transition-transform duration-300 ease-in-out lg:hidden',
          mobileOpen ? 'translate-x-0' : '-translate-x-full',
        )}
        aria-label="Mobile navigation"
      >
        {sidebarContent}
      </aside>
    </>
  );
}
