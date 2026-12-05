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

const CSV_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Process CSV rows and merge with existing institution staff list.
 * Requires actual email values supplied in the CSV and never fabricates emails from a default domain.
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
  currentStaffList.forEach((s) => staffMap.set(s.id.toUpperCase(), { ...s }));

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

    const rawEmail = (row[emailIndex] || '').trim().slice(0, 254);
    if (!rawEmail) {
      errors.push(`Row ${i + 1} (${id}): Missing email address. Please enter a valid staff email before importing.`);
      continue;
    }
    if (!CSV_EMAIL_PATTERN.test(rawEmail)) {
      errors.push(`Row ${i + 1} (${id}): Invalid email format "${rawEmail}". Please fix it before importing.`);
      continue;
    }

    const department = ((deptIndex !== -1 && row[deptIndex]?.trim()) || 'Administration').slice(0, 120);
    const position = ((posIndex !== -1 && row[posIndex]?.trim()) || 'Staff').slice(0, 120);
    const phone = ((phoneIndex !== -1 && row[phoneIndex]?.trim()) || '').slice(0, 40);

    const existing = staffMap.get(id);

    const staffObj: Staff = {
      id,
      institutionId: context.institutionId,
      name: rawName.slice(0, 150),
      department,
      position,
      email: rawEmail,
      ...(phone ? { phone } : {}),
      status: existing?.status || 'ACTIVE'
    };

    if (existing) {
      updated.push(staffObj);
    } else {
      added.push(staffObj);
    }

    staffMap.set(id, staffObj);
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
