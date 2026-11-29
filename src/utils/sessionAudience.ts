import type { Staff } from '../types.ts';

export function selectAudienceStaff(staffList: Staff[], targetDepartments: string[] | null): Staff[] {
  const selectedDepartments = targetDepartments
    ? new Set(targetDepartments.map((department) => department.trim()).filter(Boolean))
    : null;
  const uniqueStaff = new Map<string, Staff>();

  staffList.forEach((staff) => {
    const staffId = staff.id.trim();
    const department = staff.department.trim();
    if (
      staff.status === 'ACTIVE' &&
      staffId &&
      (!selectedDepartments || selectedDepartments.has(department)) &&
      !uniqueStaff.has(staffId)
    ) {
      uniqueStaff.set(staffId, staff);
    }
  });

  return Array.from(uniqueStaff.values());
}
