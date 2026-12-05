export function normalizeManagedDepartments(value) {
  if (!Array.isArray(value)) return [];
  const unique = new Set();
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || trimmed.length > 120) continue;
    unique.add(trimmed);
    if (unique.size >= 100) break;
  }
  return Array.from(unique);
}

export function isDepartmentSelectionAllowedForManager(managedDepartments, targetDepartments) {
  const allowedDepartments = normalizeManagedDepartments(managedDepartments);
  if (allowedDepartments.length === 0) return false;
  if (!Array.isArray(targetDepartments) || targetDepartments.length === 0) return false;

  const allowedSet = new Set(allowedDepartments);
  return targetDepartments.every((department) => {
    const trimmed = typeof department === 'string' ? department.trim() : '';
    return Boolean(trimmed) && allowedSet.has(trimmed);
  });
}

export function canDepartmentManagerManageEvent({
  actorUid,
  managedDepartments,
  eventData
}) {
  if (!actorUid || !eventData) return false;
  const isOwner = eventData.ownerUid === actorUid || eventData.createdByUid === actorUid;
  if (!isOwner) return false;

  return isDepartmentSelectionAllowedForManager(
    managedDepartments,
    eventData.targetDepartments
  );
}

export function canDepartmentManagerActivateEvent({ managedDepartments, eventData }) {
  if (!eventData) return false;
  return isDepartmentSelectionAllowedForManager(
    managedDepartments,
    eventData.targetDepartments
  );
}

export function isDepartmentInManagedScope(managedDepartments, department) {
  if (typeof department !== 'string') return false;
  const trimmed = department.trim();
  if (!trimmed) return false;
  const allowedDepartments = normalizeManagedDepartments(managedDepartments);
  return allowedDepartments.includes(trimmed);
}

export function isEventTargetedToDepartmentManager(managedDepartments, eventData) {
  if (!eventData || !Array.isArray(eventData.targetDepartments) || eventData.targetDepartments.length === 0) {
    return false;
  }
  const allowedSet = new Set(normalizeManagedDepartments(managedDepartments));
  if (allowedSet.size === 0) return false;
  return eventData.targetDepartments.some(
    (department) => typeof department === 'string' && allowedSet.has(department.trim())
  );
}

export function isStaffDepartmentEligibleForEvent(staffDepartment, eventData) {
  if (typeof staffDepartment !== 'string' || !staffDepartment.trim()) return false;
  if (!eventData) return false;
  if (eventData.targetDepartments === undefined || eventData.targetDepartments === null) {
    return true;
  }
  if (!Array.isArray(eventData.targetDepartments) || eventData.targetDepartments.length === 0) {
    return false;
  }
  const normalizedStaffDept = staffDepartment.trim();
  return eventData.targetDepartments.some(
    (department) => typeof department === 'string' && department.trim() === normalizedStaffDept
  );
}

export function canActorScanStaffForEvent({
  role,
  managedDepartments,
  staffDepartment,
  eventData
}) {
  if (!eventData || eventData.status !== 'OPEN') return false;
  if (!isStaffDepartmentEligibleForEvent(staffDepartment, eventData)) return false;

  if (role === 'INSTITUTION_ADMIN' || role === 'OPERATOR') {
    return true;
  }

  if (role === 'DEPARTMENT_MANAGER') {
    return (
      isDepartmentInManagedScope(managedDepartments, staffDepartment) &&
      isEventTargetedToDepartmentManager(managedDepartments, eventData)
    );
  }

  return false;
}
