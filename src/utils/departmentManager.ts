import type { EventItem, InstitutionRole } from '../types';

export function normalizeManagedDepartments(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const unique = new Set<string>();
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || trimmed.length > 120) continue;
    unique.add(trimmed);
    if (unique.size >= 100) break;
  }
  return Array.from(unique);
}

export function canActorManageSession(params: {
  role: InstitutionRole | null;
  actorUid?: string | null;
  managedDepartments?: string[] | null;
  event: Pick<EventItem, 'ownerUid' | 'createdByUid' | 'targetDepartments'>;
}): boolean {
  const { role, actorUid, managedDepartments, event } = params;
  if (role === 'INSTITUTION_ADMIN') return true;
  if (role !== 'DEPARTMENT_MANAGER' || !actorUid) return false;

  const allowedDepartments = normalizeManagedDepartments(managedDepartments);
  if (allowedDepartments.length === 0) return false;

  const isOwner = event.ownerUid === actorUid || event.createdByUid === actorUid;
  if (!isOwner) return false;

  if (!Array.isArray(event.targetDepartments) || event.targetDepartments.length === 0) {
    return false;
  }

  const allowedSet = new Set(allowedDepartments);
  return event.targetDepartments.every((department) => {
    const trimmed = typeof department === 'string' ? department.trim() : '';
    return Boolean(trimmed) && allowedSet.has(trimmed);
  });
}

export function isDepartmentSelectionAllowedForManager(
  managedDepartments: string[] | null | undefined,
  targetDepartments: string[] | null | undefined
): boolean {
  const allowedDepartments = normalizeManagedDepartments(managedDepartments);
  if (allowedDepartments.length === 0) return false;
  if (!Array.isArray(targetDepartments) || targetDepartments.length === 0) return false;

  const allowedSet = new Set(allowedDepartments);
  return targetDepartments.every((department) => {
    const trimmed = typeof department === 'string' ? department.trim() : '';
    return Boolean(trimmed) && allowedSet.has(trimmed);
  });
}
