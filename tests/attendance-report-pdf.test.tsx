import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { AuthorizedAttendanceReportPayload, EventItem, Staff } from '../src/types.ts';
import {
  buildAttendanceReportPdfFilename,
  generateAttendanceReportPdf
} from '../src/utils/attendanceReportPdf.ts';

function createDepartmentManagerPayload(): AuthorizedAttendanceReportPayload {
  return {
    metadata: {
      institutionId: 'kpmbp',
      institutionName: 'Kolej Profesional MARA Beranang',
      institutionCode: 'KPMBP',
      timezone: 'Asia/Kuala_Lumpur',
      reportScope: 'MATRIX',
      scopeType: 'DEPARTMENT',
      authorizedDepartments: ['Akademik'],
      requestedDepartment: 'Akademik',
      requestedEventId: 'ALL',
      startDate: '2026-11-01',
      endDate: '2026-11-30',
      generatedAt: '2026-11-29T08:15:00.000Z',
      issuerUid: 'mgr-1',
      issuerEmail: 'pengurus.akademik@kpmbp.edu.my',
      issuerRole: 'DEPARTMENT_MANAGER'
    },
    staff: [
      {
        id: 'ST001',
        institutionId: 'kpmbp',
        name: 'Siti Aminah',
        department: 'Akademik',
        position: 'Pensyarah',
        email: 'siti@kpmbp.edu.my',
        status: 'ACTIVE'
      },
      {
        id: 'ST002',
        institutionId: 'kpmbp',
        name: 'Ahmad Zaki',
        department: 'Akademik',
        position: 'Ketua Jabatan',
        email: 'zaki@kpmbp.edu.my',
        status: 'ACTIVE'
      }
    ],
    events: [
      {
        id: 'EVT_AKAD_1',
        institutionId: 'kpmbp',
        name: 'Mesyuarat Jabatan Akademik',
        date: '2026-11-10',
        status: 'CLOSED',
        targetDepartments: ['Akademik'],
        createdAt: '2026-11-10T01:00:00.000Z'
      }
    ],
    attendanceRecords: [
      {
        id: 'EVT_AKAD_1__ST001',
        institutionId: 'kpmbp',
        eventId: 'EVT_AKAD_1',
        eventName: 'Mesyuarat Jabatan Akademik',
        staffId: 'ST001',
        staffName: 'Siti Aminah',
        staffDepartment: 'Akademik',
        timestamp: '2026-11-10T01:15:00.000Z',
        formattedTime: '09:15 AM',
        method: 'CAMERA_SCAN'
      }
    ]
  };
}

test('generateAttendanceReportPdf creates a genuine standalone PDF in MATRIX mode and excludes unauthorized data', () => {
  const reportData = createDepartmentManagerPayload();
  const result = generateAttendanceReportPdf({
    reportData,
    mode: 'MATRIX',
    download: false,
    compress: false
  });

  assert.ok(result.buffer instanceof ArrayBuffer, 'Expected PDF ArrayBuffer');
  assert.equal(result.totalPages, 1);
  assert.equal(result.totalStaff, 2);
  assert.equal(result.totalEvents, 1);
  assert.match(result.filename, /^staffattend-kpmbp-matriks-kehadiran-akademik-2026-11-01_hingga_2026-11-30\.pdf$/);

  const bytes = new Uint8Array(result.buffer);
  const rawPdfText = new TextDecoder('latin1').decode(bytes);
  const pdfText = rawPdfText.replace(/\\\(/g, '(').replace(/\\\)/g, ')');

  assert.ok(rawPdfText.startsWith('%PDF-'), 'PDF must begin with %PDF- signature');
  assert.ok(rawPdfText.includes('%%EOF'), 'PDF must end with %%EOF trailer');

  // Institution & report metadata present
  assert.ok(pdfText.includes('Kolej Profesional MARA Beranang (KPMBP)'));
  assert.ok(pdfText.includes('LAPORAN KEHADIRAN STAF - MATRIKS KEHADIRAN'));
  assert.ok(pdfText.includes('Pengurus Jabatan'));
  assert.ok(pdfText.includes('Skop Dibenarkan: Jabatan Akademik'));
  assert.ok(pdfText.includes('boleh dibaca tanpa log masuk'));

  // Authorized department data present
  assert.ok(pdfText.includes('ST001'));
  assert.ok(pdfText.includes('Siti Aminah'));
  assert.ok(pdfText.includes('Ahmad Zaki'));
  assert.ok(pdfText.includes('Mesyuarat Jabatan Akademik'));

  // Unauthorized department data completely absent
  assert.ok(!pdfText.includes('Kewangan'));
  assert.ok(!pdfText.includes('ST003'));
  assert.ok(!pdfText.includes('Nurul Huda'));
  assert.ok(!pdfText.includes('Audit Dalaman Kewangan'));
});

test('generateAttendanceReportPdf creates a genuine standalone PDF in DEPARTMENT mode with summary and breakdown', () => {
  const reportData: AuthorizedAttendanceReportPayload = {
    metadata: {
      institutionId: 'kpmbp',
      institutionName: 'Kolej Profesional MARA Beranang',
      institutionCode: 'KPMBP',
      timezone: 'Asia/Kuala_Lumpur',
      reportScope: 'DEPARTMENT',
      scopeType: 'INSTITUTION',
      authorizedDepartments: null,
      requestedDepartment: 'ALL',
      requestedEventId: 'ALL',
      startDate: null,
      endDate: null,
      generatedAt: '2026-11-29T09:00:00.000Z',
      issuerUid: 'admin-1',
      issuerEmail: 'admin@kpmbp.edu.my',
      issuerRole: 'INSTITUTION_ADMIN'
    },
    staff: [
      {
        id: 'ST001',
        institutionId: 'kpmbp',
        name: 'Siti Aminah',
        department: 'Akademik',
        position: 'Pensyarah',
        email: 'siti@kpmbp.edu.my',
        status: 'ACTIVE'
      },
      {
        id: 'ST003',
        institutionId: 'kpmbp',
        name: 'Nurul Huda',
        department: 'Kewangan',
        position: 'Pegawai Akaun',
        email: 'nurul@kpmbp.edu.my',
        status: 'ACTIVE'
      }
    ],
    events: [
      {
        id: 'EVT_ALL',
        institutionId: 'kpmbp',
        name: 'Perhimpunan Bulanan',
        date: '2026-11-12',
        status: 'CLOSED',
        targetDepartments: null,
        createdAt: '2026-11-12T01:00:00.000Z'
      }
    ],
    attendanceRecords: [
      {
        id: 'EVT_ALL__ST001',
        institutionId: 'kpmbp',
        eventId: 'EVT_ALL',
        eventName: 'Perhimpunan Bulanan',
        staffId: 'ST001',
        staffName: 'Siti Aminah',
        staffDepartment: 'Akademik',
        timestamp: '2026-11-12T01:05:00.000Z',
        formattedTime: '09:05 AM',
        method: 'CAMERA_SCAN'
      }
    ]
  };

  const result = generateAttendanceReportPdf({
    reportData,
    mode: 'DEPARTMENT',
    download: false,
    compress: false
  });

  assert.ok(result.buffer instanceof ArrayBuffer);
  assert.ok(result.totalPages >= 1);
  assert.match(result.filename, /^staffattend-kpmbp-ringkasan-jabatan-2026-11-29\.pdf$/);

  const pdfText = new TextDecoder('latin1').decode(new Uint8Array(result.buffer));
  assert.ok(pdfText.startsWith('%PDF-'));
  assert.ok(pdfText.includes('%%EOF'));
  assert.ok(pdfText.includes('RINGKASAN MENGIKUT JABATAN'));
  assert.ok(pdfText.includes('Pentadbir Institusi'));
  assert.ok(pdfText.includes('Skop Dibenarkan: Seluruh Institusi'));
  assert.ok(pdfText.includes('Jabatan: Akademik'));
  assert.ok(pdfText.includes('Jabatan: Kewangan'));
});

test('generateAttendanceReportPdf paginates cleanly across multiple event column chunks and many staff rows', () => {
  const manyStaff: Staff[] = Array.from({ length: 28 }, (_, idx) => ({
    id: `ST${String(idx + 1).padStart(3, '0')}`,
    institutionId: 'kpmbp',
    name: `Staf Ujian ${idx + 1}`,
    department: 'Akademik',
    position: 'Pensyarah',
    email: `staf${idx + 1}@kpmbp.edu.my`,
    status: 'ACTIVE'
  }));

  const manyEvents: EventItem[] = Array.from({ length: 8 }, (_, idx) => ({
    id: `EVT_${idx + 1}`,
    institutionId: 'kpmbp',
    name: `Sesi Taklimat ${idx + 1}`,
    date: `2026-11-${String(idx + 1).padStart(2, '0')}`,
    status: 'CLOSED',
    targetDepartments: ['Akademik'],
    createdAt: `2026-11-${String(idx + 1).padStart(2, '0')}T01:00:00.000Z`
  }));

  const reportData: AuthorizedAttendanceReportPayload = {
    metadata: {
      institutionId: 'kpmbp',
      institutionName: 'Kolej Profesional MARA Beranang',
      institutionCode: 'KPMBP',
      timezone: 'Asia/Kuala_Lumpur',
      reportScope: 'MATRIX',
      scopeType: 'DEPARTMENT',
      authorizedDepartments: ['Akademik'],
      requestedDepartment: 'ALL',
      requestedEventId: 'ALL',
      startDate: null,
      endDate: null,
      generatedAt: '2026-11-29T09:00:00.000Z',
      issuerUid: 'mgr-1',
      issuerEmail: 'mgr@kpmbp.edu.my',
      issuerRole: 'DEPARTMENT_MANAGER'
    },
    staff: manyStaff,
    events: manyEvents,
    attendanceRecords: []
  };

  const result = generateAttendanceReportPdf({
    reportData,
    mode: 'MATRIX',
    download: false,
    compress: false
  });

  assert.ok(result.totalPages >= 4, `Expected multi-page PDF, got ${result.totalPages}`);
  const pdfText = new TextDecoder('latin1').decode(new Uint8Array(result.buffer!));
  assert.ok(pdfText.includes(`Halaman 1 / ${result.totalPages}`));
  assert.ok(pdfText.includes(`Halaman ${result.totalPages} / ${result.totalPages}`));
  assert.ok(pdfText.includes('Bahagian Sesi 2 daripada 2'));
});

test('buildAttendanceReportPdfFilename sanitizes institution code and department safely', () => {
  const filename = buildAttendanceReportPdfFilename({
    institutionCode: 'KPM / BP #1',
    institutionId: 'kpmbp',
    mode: 'MATRIX',
    department: 'Jabatan Sains & Matematik',
    startDate: '2026-11-01',
    endDate: '2026-11-30'
  });

  assert.equal(
    filename,
    'staffattend-kpm-bp-1-matriks-kehadiran-jabatan-sains-matematik-2026-11-01_hingga_2026-11-30.pdf'
  );
});

test('Stage 3 wiring enforces backend authorization on all exports with no public links or anonymous endpoints', () => {
  const reportsViewSource = fs.readFileSync(
    path.resolve('src/components/ReportsView.tsx'),
    'utf8'
  );
  const reportServiceSource = fs.readFileSync(
    path.resolve('src/services/reportExportService.ts'),
    'utf8'
  );
  const functionsIndexSource = fs.readFileSync(
    path.resolve('functions/src/index.js'),
    'utf8'
  );

  // ReportsView exposes PDF download button and error alert
  assert.match(reportsViewSource, /id="reports-export-pdf-btn"/);
  assert.match(reportsViewSource, /Muat Turun PDF/);
  assert.match(reportsViewSource, /id="reports-export-error-banner"/);

  // Every export handler calls fetchAuthorizedAttendanceReport
  const callableInvocations = reportsViewSource.match(/fetchAuthorizedAttendanceReport\(/g) || [];
  assert.equal(
    callableInvocations.length,
    4,
    'Expected PDF, Matrix CSV, Backup CSV, and Backup JSON handlers to all call fetchAuthorizedAttendanceReport'
  );

  // Institution-wide backup handlers enforce Admin-only gate and INSTITUTION_BACKUP scope
  assert.match(reportsViewSource, /handleExportAllCSV = async \(\) => \{\s*if \(!isInstitutionAdmin/);
  assert.match(reportsViewSource, /handleExportJSONBackup = async \(\) => \{\s*if \(!isInstitutionAdmin/);
  assert.match(reportsViewSource, /reportScope:\s*'INSTITUTION_BACKUP'/);

  // Callable client invokes getAuthorizedAttendanceReport in asia-southeast1
  assert.match(reportServiceSource, /getFunctions\(app,\s*'asia-southeast1'\)/);
  assert.match(reportServiceSource, /'getAuthorizedAttendanceReport'/);

  // Backend exports authenticated onCall (never anonymous onRequest or public report URLs).
  // Gen2 onCall with invoker: 'public' allows browser CORS preflight to reach Firebase Auth verification.
  assert.match(
    functionsIndexSource,
    /export const getAuthorizedAttendanceReport = onCall\(\{\s*region:\s*REGION(?:,\s*invoker:\s*'public')?\s*\},\s*async\s*\(request\)\s*=>\s*\{\s*const actorAuth = requireSignedIn\(request\);/
  );
  assert.doesNotMatch(functionsIndexSource, /onRequest\(/);
  assert.doesNotMatch(reportsViewSource, /publicReport|shareToken|anonymousReport/i);
});
