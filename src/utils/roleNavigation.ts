import type { ActiveTab } from '../types.ts';

export const ALL_WORKSPACE_TABS: readonly ActiveTab[] = [
  'dashboard',
  'scanner',
  'events',
  'staff',
  'reports',
  'institution',
  'platform',
  'concept'
] as const;

const VALID_TAB_SET = new Set<string>(ALL_WORKSPACE_TABS);

export interface RoleNavigationContext {
  isPlatformOwner: boolean;
  hasActiveInstitution: boolean;
  isInstitutionActive: boolean;
  isInstitutionAdmin: boolean;
  isDepartmentManager: boolean;
  isOperator: boolean;
  isOperatorOnly: boolean;
  isLegacyViewer: boolean;
  canViewOperationalData: boolean;
}

export function getPermittedTabs(ctx: RoleNavigationContext): ActiveTab[] {
  // Legacy VIEWER accounts are completely denied operational workspace tabs
  if (ctx.isLegacyViewer) {
    return [];
  }

  // Non-Platform-Owner inside a suspended or inactive institution has no operational tabs
  if (!ctx.isPlatformOwner && ctx.hasActiveInstitution && !ctx.isInstitutionActive) {
    return [];
  }

  // Operator-only accounts get a strict scanner-only operational experience (+ concept guide)
  if (ctx.isOperatorOnly) {
    return ctx.hasActiveInstitution && ctx.isInstitutionActive
      ? ['scanner', 'concept']
      : ['concept'];
  }

  const tabs: ActiveTab[] = [];

  if (ctx.hasActiveInstitution && ctx.isInstitutionActive && ctx.canViewOperationalData) {
    tabs.push('dashboard');
  }

  if (ctx.hasActiveInstitution && ctx.isInstitutionActive && ctx.isOperator) {
    tabs.push('scanner');
  }

  if (ctx.hasActiveInstitution && ctx.isInstitutionActive && ctx.canViewOperationalData) {
    tabs.push('events', 'staff', 'reports');
  }

  if (ctx.hasActiveInstitution && (ctx.isInstitutionAdmin || ctx.isPlatformOwner)) {
    tabs.push('institution');
  }

  if (ctx.isPlatformOwner) {
    tabs.push('platform');
  }

  tabs.push('concept');

  return tabs;
}

export function getDefaultTabForRole(ctx: RoleNavigationContext): ActiveTab {
  if (ctx.isOperatorOnly) {
    return 'scanner';
  }
  if (ctx.isPlatformOwner && !ctx.hasActiveInstitution) {
    return 'platform';
  }
  if (ctx.hasActiveInstitution && ctx.isInstitutionActive && ctx.canViewOperationalData) {
    return 'dashboard';
  }
  if (ctx.hasActiveInstitution && ctx.isInstitutionActive && ctx.isOperator) {
    return 'scanner';
  }
  if (ctx.isPlatformOwner) {
    return 'platform';
  }
  return 'concept';
}

export function isTabAuthorized(tab: ActiveTab, ctx: RoleNavigationContext): boolean {
  return getPermittedTabs(ctx).includes(tab);
}

export function resolveAuthorizedTab(
  requestedTab: ActiveTab | null | undefined,
  ctx: RoleNavigationContext
): ActiveTab {
  if (requestedTab && isTabAuthorized(requestedTab, ctx)) {
    return requestedTab;
  }
  return getDefaultTabForRole(ctx);
}

export function parseTabName(rawValue: string | null | undefined): ActiveTab | null {
  if (typeof rawValue !== 'string') return null;
  const normalized = rawValue.trim().replace(/^#\/?/, '').toLowerCase();
  if (!normalized || !VALID_TAB_SET.has(normalized)) {
    return null;
  }
  return normalized as ActiveTab;
}

export function extractRequestedTabFromLocation(locationLike: {
  search?: string | null;
  hash?: string | null;
}): ActiveTab | null {
  const search = locationLike.search || '';
  if (search) {
    try {
      const params = new URLSearchParams(search);
      const fromQuery = parseTabName(params.get('tab'));
      if (fromQuery) return fromQuery;
    } catch {
      // Ignore malformed search query strings
    }
  }

  const hash = locationLike.hash || '';
  if (hash) {
    const fromHash = parseTabName(hash);
    if (fromHash) return fromHash;
  }

  return null;
}
