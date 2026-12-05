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

export function canActorActivateSession(params: {
  role: InstitutionRole | null;
  managedDepartments?: string[] | null;
  event: Pick<EventItem, 'targetDepartments'>;
}): boolean {
  const { role, managedDepartments, event } = params;
  if (role === 'INSTITUTION_ADMIN') return true;
  return role === 'DEPARTMENT_MANAGER' &&
    isDepartmentSelectionAllowedForManager(managedDepartments, event.targetDepartments);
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

export function isDepartmentInManagedScope(
  managedDepartments: string[] | null | undefined,
  department: string | null | undefined
): boolean {
  if (typeof department !== 'string') return false;
  const trimmed = department.trim();
  if (!trimmed) return false;
  return normalizeManagedDepartments(managedDepartments).includes(trimmed);
}

export function isEventTargetedToDepartmentManager(
  managedDepartments: string[] | null | undefined,
  event: Pick<EventItem, 'targetDepartments'> | null | undefined
): boolean {
  if (!event || !Array.isArray(event.targetDepartments) || event.targetDepartments.length === 0) {
    return false;
  }
  const allowedSet = new Set(normalizeManagedDepartments(managedDepartments));
  if (allowedSet.size === 0) return false;
  return event.targetDepartments.some(
    (department) => typeof department === 'string' && allowedSet.has(department.trim())
  );
}

export function isStaffDepartmentEligibleForEvent(
  staffDepartment: string | null | undefined,
  event: Pick<EventItem, 'targetDepartments'> | null | undefined
): boolean {
  if (typeof staffDepartment !== 'string' || !staffDepartment.trim()) return false;
  if (!event) return false;
  if (event.targetDepartments === undefined || event.targetDepartments === null) {
    return true;
  }
  if (!Array.isArray(event.targetDepartments) || event.targetDepartments.length === 0) {
    return false;
  }
  const normalizedStaffDept = staffDepartment.trim();
  return event.targetDepartments.some(
    (department) => typeof department === 'string' && department.trim() === normalizedStaffDept
  );
}

export function canActorScanStaffForEvent(params: {
  role: InstitutionRole | null;
  managedDepartments?: string[] | null;
  staffDepartment: string | null | undefined;
  event: Pick<EventItem, 'status' | 'targetDepartments'> | null | undefined;
}): boolean {
  const { role, managedDepartments, staffDepartment, event } = params;
  if (!event || event.status !== 'OPEN') return false;
  if (!isStaffDepartmentEligibleForEvent(staffDepartment, event)) return false;

  if (role === 'INSTITUTION_ADMIN' || role === 'OPERATOR') {
    return true;
  }

  if (role === 'DEPARTMENT_MANAGER') {
    return (
      isDepartmentInManagedScope(managedDepartments, staffDepartment) &&
      isEventTargetedToDepartmentManager(managedDepartments, event)
    );
  }

  return false;
}
