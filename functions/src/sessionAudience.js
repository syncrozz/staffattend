export function selectEligibleAudienceMembers(staffDocuments, targetDepartments) {
  const selectedDepartments = targetDepartments === null
    ? null
    : new Set(targetDepartments.map((department) => department.trim()).filter(Boolean));
  const eligibleById = new Map();

  for (const staffDocument of staffDocuments) {
    const { id, data } = staffDocument;
    const department = typeof data.department === 'string' ? data.department.trim() : '';
    if (
      data.status === 'ACTIVE' &&
      id &&
      (!selectedDepartments || selectedDepartments.has(department)) &&
      !eligibleById.has(id)
    ) {
      eligibleById.set(id, { id, data });
    }
  }

  return [...eligibleById.values()];
}
