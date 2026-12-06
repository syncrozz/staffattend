import type { Staff } from '../types.ts';

export interface CSVImportResult {
  added: Staff[];
  updated: Staff[];
  skipped: number;
  errors: string[];
}

export interface CSVImportContext {
  institutionId: string;
  defaultEmailDomain?: string;
}

/**
 * Neutralize CSV formula injection characters when exporting cells
 */
export function sanitizeCSVCell(value: string): string {
  const safe = value.replace(/"/g, '""');
  if (/^[=+\-@\t\r]/.test(safe)) {
    return `'${safe}`;
  }
  return safe;
}

/**
 * Helper to parse CSV string into headers and rows.
 */
export function parseCSV(csvText: string): string[][] {
  const lines = csvText.split(/\r?\n/);
  const rows: string[][] = [];

  for (const line of lines) {
    if (!line.trim()) continue;

    const row: string[] = [];
    let insideQuote = false;
    let currentValue = '';

    for (let i = 0; i < line.length; i++) {
      const char = line[i];

      if (char === '"') {
        insideQuote = !insideQuote;
      } else if (char === ',' && !insideQuote) {
        row.push(currentValue.trim().replace(/^"|"$/g, ''));
        currentValue = '';
      } else {
        currentValue += char;
      }
    }
    row.push(currentValue.trim().replace(/^"|"$/g, ''));
    rows.push(row);
  }

  return rows;
}

export const STAFF_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeStaffEmail(rawEmail: unknown): string {
  if (typeof rawEmail !== 'string') return '';
  return rawEmail.trim().toLowerCase().slice(0, 254);
}

export function validateStaffEmail(rawEmail: unknown): { email: string; error: string | null } {
  const email = normalizeStaffEmail(rawEmail);
  if (!email) {
    return {
      email: '',
      error: 'Missing email address. A valid staff email is required.'
    };
  }
  if (!STAFF_EMAIL_PATTERN.test(email)) {
    return {
      email,
      error: `Invalid email format "${email}".`
    };
  }
  return { email, error: null };
}

export function findDuplicateStaffEmail(
  rawEmail: unknown,
  staffList: Staff[],
  excludeStaffId?: string
): Staff | null {
  const normalizedTarget = normalizeStaffEmail(rawEmail);
  if (!normalizedTarget) return null;
  const normalizedExcludeId = typeof excludeStaffId === 'string' ? excludeStaffId.trim().toUpperCase() : '';
  return (
    staffList.find((staff) => {
      const staffId = staff.id.trim().toUpperCase();
      if (normalizedExcludeId && staffId === normalizedExcludeId) return false;
      return normalizeStaffEmail(staff.email) === normalizedTarget;
    }) || null
  );
}

/**
 * Process CSV rows and merge with existing institution staff list.
 * Requires valid normalized lowercase email values supplied in the CSV and rejects duplicate emails within the same institution.
 */
export function processStaffCSV(
  csvText: string,
  currentStaffList: Staff[],
  context: CSVImportContext
): CSVImportResult {
  const rows = parseCSV(csvText);
  if (rows.length < 2) {
    return {
      added: [],
      updated: [],
      skipped: 0,
      errors: ['CSV file must contain at least 1 header row and 1 data row.']
    };
  }

  const headers = rows[0].map((h) => h.toLowerCase().trim());

  const idIndex = headers.findIndex((h) =>
    ['id', 'staf id', 'id staf', 'no staf', 'staff_id', 'staffid'].some((k) => h.includes(k))
  );
  const nameIndex = headers.findIndex((h) =>
    ['name', 'nama', 'nama penuh', 'full name'].some((k) => h.includes(k))
  );
  const deptIndex = headers.findIndex((h) =>
    ['department', 'jabatan', 'unit', 'bahagian'].some((k) => h.includes(k))
  );
  const posIndex = headers.findIndex((h) =>
    ['position', 'jawatan', 'pangkat', 'role'].some((k) => h.includes(k))
  );
  const emailIndex = headers.findIndex((h) =>
    ['email', 'emel', 'e-mel'].some((k) => h.includes(k))
  );
  const phoneIndex = headers.findIndex((h) =>
    ['phone', 'telefon', 'no tel', 'hp', 'mobile'].some((k) => h.includes(k))
  );

  if (idIndex === -1 || nameIndex === -1) {
    return {
      added: [],
      updated: [],
      skipped: 0,
      errors: ['Required columns "ID" and "Name" were not found in the CSV header. Please ensure the header includes ID and Name.']
    };
  }

  if (emailIndex === -1) {
    return {
      added: [],
      updated: [],
      skipped: 0,
      errors: ['Column "Email" was not found in the CSV header. Please include a valid email address for each staff member.']
    };
  }

  const added: Staff[] = [];
  const updated: Staff[] = [];
  const errors: string[] = [];
  let skipped = 0;

  const staffMap = new Map<string, Staff>();
  const emailOwnerMap = new Map<string, { id: string; source: 'existing' | 'csv'; rowNumber?: number }>();

  currentStaffList.forEach((s) => {
    const upperId = s.id.toUpperCase();
    const existingNormalizedEmail = normalizeStaffEmail(s.email);
    staffMap.set(upperId, { ...s, email: existingNormalizedEmail || s.email });
    if (existingNormalizedEmail && !emailOwnerMap.has(existingNormalizedEmail)) {
      emailOwnerMap.set(existingNormalizedEmail, { id: upperId, source: 'existing' });
    }
  });

  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    const rawId = row[idIndex]?.trim();
    const rawName = row[nameIndex]?.trim();

    if (!rawId || !rawName) {
      skipped++;
      continue;
    }

    const id = rawId.toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (!id) {
      skipped++;
      continue;
    }

    const { email: normalizedEmail, error: emailError } = validateStaffEmail(row[emailIndex] || '');
    if (emailError) {
      errors.push(`Row ${i + 1} (${id}): ${emailError} Please fix it before importing.`);
      continue;
    }

    const duplicateOwner = emailOwnerMap.get(normalizedEmail);
    if (duplicateOwner && duplicateOwner.id !== id) {
      const originLabel =
        duplicateOwner.source === 'csv' && duplicateOwner.rowNumber
          ? `staff ${duplicateOwner.id} in this CSV (row ${duplicateOwner.rowNumber})`
          : `existing staff ${duplicateOwner.id} in this institution`;
      errors.push(
        `Row ${i + 1} (${id}): Duplicate email "${normalizedEmail}" is already assigned to ${originLabel}. Each staff member must have a unique email.`
      );
      continue;
    }

    const department = ((deptIndex !== -1 && row[deptIndex]?.trim()) || 'Administration').slice(0, 120);
    const position = ((posIndex !== -1 && row[posIndex]?.trim()) || 'Staff').slice(0, 120);
    const phone = ((phoneIndex !== -1 && row[phoneIndex]?.trim()) || '').slice(0, 40);

    const existing = staffMap.get(id);
    if (existing) {
      const previousEmail = normalizeStaffEmail(existing.email);
      if (previousEmail && previousEmail !== normalizedEmail) {
        const currentOwner = emailOwnerMap.get(previousEmail);
        if (currentOwner?.id === id) {
          emailOwnerMap.delete(previousEmail);
        }
      }
    }

    const staffObj: Staff = {
      id,
      institutionId: context.institutionId,
      name: rawName.slice(0, 150),
      department,
      position,
      email: normalizedEmail,
      ...(phone ? { phone } : {}),
      status: existing?.status || 'ACTIVE'
    };

    if (existing) {
      updated.push(staffObj);
    } else {
      added.push(staffObj);
    }

    staffMap.set(id, staffObj);
    emailOwnerMap.set(normalizedEmail, { id, source: 'csv', rowNumber: i + 1 });
  }

  return {
    added,
    updated,
    skipped,
    errors
  };
}

/**
 * Generate CSV text for Staff List export
 */
export function exportStaffToCSV(staffList: Staff[]): string {
  const headers = ['Staff ID', 'Full Name', 'Department / Unit', 'Position', 'Email', 'Phone Number', 'Status'];
  const rows = staffList.map((s) => [
    `"${sanitizeCSVCell(s.id)}"`,
    `"${sanitizeCSVCell(s.name)}"`,
    `"${sanitizeCSVCell(s.department)}"`,
    `"${sanitizeCSVCell(s.position)}"`,
    `"${sanitizeCSVCell(s.email)}"`,
    `"${sanitizeCSVCell(s.phone || '')}"`,
    `"${sanitizeCSVCell(s.status)}"`
  ]);

  return [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
}

/**
 * Generate sample CSV template for download
 */
export function getSampleStaffCSV(): string {
  return [
    'Staff ID,Full Name,Department / Unit,Position,Email,Phone Number',
    'ST010,"Dr. Amirul Husni","Computer Science Department","Senior Lecturer","amirul@institution.edu.my","+60 19-333 4455"',
    'ST011,"Nurul Huda Abdullah","Information Technology (IT)","Systems Analyst","huda@institution.edu.my","+60 17-222 8899"'
  ].join('\n');
}
