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
