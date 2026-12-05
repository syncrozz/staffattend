import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { processStaffCSV, exportStaffToCSV, getSampleStaffCSV } from '../src/utils/csvHelper.ts';
import { resolveInstitutionTimezone } from '../src/utils/eventDate.ts';
import { resolveInstitutionTimezone as resolveBackendInstitutionTimezone } from '../functions/src/eventDate.js';

const institutionSettingsSource = fs.readFileSync('src/components/InstitutionSettingsView.tsx', 'utf8');
const institutionContextSource = fs.readFileSync('src/contexts/InstitutionContext.tsx', 'utf8');
const csvModalSource = fs.readFileSync('src/components/CSVImportModal.tsx', 'utf8');
const staffDirectorySource = fs.readFileSync('src/components/StaffDirectoryView.tsx', 'utf8');
const scannerViewSource = fs.readFileSync('src/components/ScannerView.tsx', 'utf8');
const attendanceEngineSource = fs.readFileSync('src/services/attendanceEngine.ts', 'utf8');
const functionsIndexSource = fs.readFileSync('functions/src/index.js', 'utf8');
const rulesSource = fs.readFileSync('firestore.rules', 'utf8');

test('InstitutionSettingsView renders simplified Tetapan Institusi with only QR Prefix and Manual Attendance sections', () => {
  assert.match(institutionSettingsSource, /Institution Settings/);
  assert.match(institutionSettingsSource, /Manage core operational settings for your institution\./);
  assert.match(institutionSettingsSource, /Staff QR Identity/);
  assert.match(institutionSettingsSource, /\|ST001/);
  assert.match(institutionSettingsSource, /Attendance Policy/);
  assert.match(institutionSettingsSource, /Allow Manual Attendance Override/);
  assert.match(institutionSettingsSource, /role="switch"/);
  assert.match(institutionSettingsSource, /Save Changes/);

  // Removed unnecessary technical/kiosk fields from Admin UI
  assert.doesNotMatch(institutionSettingsSource, /defaultEmailDomain|Domain Emel Lalai/);
  assert.doesNotMatch(institutionSettingsSource, /settingsForm\.timezone|Zon Masa/);
  assert.doesNotMatch(institutionSettingsSource, /requireAuthorizedDevice|Wajibkan Peranti Pengimbas Berdaftar/);
  assert.doesNotMatch(institutionSettingsSource, /Peranti Pengimbas Sah|registerScannerDevice/);
});

test('CSV import preserves actual email values, flags missing/invalid emails, and never fabricates default domain emails', () => {
  const validCsv = [
    'ID Staf,Nama Penuh,Jabatan,Jawatan,Emel,No Telefon',
    'ST001,"Ali Bin Abu","Akademik","Pensyarah","ali.abu@kpmbp.edu.my","0123456789"',
    'ST002,"Siti Aminah","Pentadbiran","Kerani","siti@gmail.com",""'
  ].join('\n');

  const validResult = processStaffCSV(validCsv, [], {
    institutionId: 'kpmbp',
    defaultEmailDomain: 'ignored-domain.example'
  });
  assert.equal(validResult.errors.length, 0);
  assert.equal(validResult.added.length, 2);
  assert.equal(validResult.added[0].email, 'ali.abu@kpmbp.edu.my');
  assert.equal(validResult.added[1].email, 'siti@gmail.com');

  const missingEmailCsv = [
    'ID Staf,Nama Penuh,Jabatan,Jawatan,Emel',
    'ST003,"Bala Subramaniam","IT","Pegawai",""',
    'ST004,"Chong Wei","IT","Pegawai","bukan-emel"'
  ].join('\n');

  const flaggedResult = processStaffCSV(missingEmailCsv, [], {
    institutionId: 'kpmbp',
    defaultEmailDomain: 'mara.gov.my'
  });
  assert.equal(flaggedResult.added.length, 0);
  assert.equal(flaggedResult.errors.length, 2);
  assert.match(flaggedResult.errors[0], /ST003/);
  assert.match(flaggedResult.errors[1], /ST004/);
  assert.doesNotMatch(JSON.stringify(flaggedResult), /staff@mara\.gov\.my/);

  const noEmailHeaderCsv = [
    'ID Staf,Nama Penuh,Jabatan',
    'ST005,"Farah","Kewangan"'
  ].join('\n');
  const missingColumnResult = processStaffCSV(noEmailHeaderCsv, [], {
    institutionId: 'kpmbp',
    defaultEmailDomain: 'mara.gov.my'
  });
  assert.equal(missingColumnResult.errors.length, 1);
  assert.match(missingColumnResult.errors[0], /Email/);

  // CSV export and sample template remain operational
  const exported = exportStaffToCSV(validResult.added);
  assert.match(exported, /ali\.abu@kpmbp\.edu\.my/);
  assert.match(getSampleStaffCSV(), /Staff ID,Full Name/);

  // Modal blocks sync when errors exist and StaffDirectoryView does not fabricate staff@domain emails
  assert.match(csvModalSource, /importResult\.errors\.length > 0/);
  assert.doesNotMatch(staffDirectorySource, /staff@\$\{defaultEmailDomain/);
});

test('frontend and backend resolve institution timezone automatically without browser dependency', () => {
  assert.equal(
    resolveInstitutionTimezone({
      institution: { domain: 'bpenawar.kpm.edu.my', code: 'KPMBP', name: 'Kolej Profesional MARA Bandar Penawar' }
    }),
    'Asia/Kuala_Lumpur'
  );
  assert.equal(
    resolveBackendInstitutionTimezone({
      institution: { domain: 'bpenawar.kpm.edu.my', code: 'KPMBP', name: 'Kolej Profesional MARA Bandar Penawar' }
    }),
    'Asia/Kuala_Lumpur'
  );

  // Preserves valid existing stored configuration
  assert.equal(
    resolveInstitutionTimezone({
      institution: { domain: 'example.com', code: 'INTL', name: 'International' },
      settingsTimezone: 'America/New_York'
    }),
    'America/New_York'
  );
  assert.equal(
    resolveBackendInstitutionTimezone({
      institution: { domain: 'example.com', code: 'INTL', name: 'International' },
      settingsTimezone: 'America/New_York'
    }),
    'America/New_York'
  );

  // Safe documented fallback when location is absent
  assert.equal(resolveInstitutionTimezone({}), 'Asia/Kuala_Lumpur');
  assert.equal(resolveBackendInstitutionTimezone({}), 'Asia/Kuala_Lumpur');

  // Never uses browser resolvedOptions().timeZone
  assert.doesNotMatch(institutionContextSource, /resolvedOptions\(\)\.timeZone/);
  assert.match(functionsIndexSource, /resolveInstitutionTimezone/);
});

test('role restrictions, QR backward compatibility, and Firestore data safety remain intact', () => {
  // Manual override strictly restricted to INSTITUTION_ADMIN in UI and Firestore rules
  assert.match(scannerViewSource, /const canUseSimulator = isInstitutionAdmin && allowManualOverride;/);
  assert.match(rulesSource, /memberData\.role == 'INSTITUTION_ADMIN'[\s\S]*?memberData\.role == 'OPERATOR'[\s\S]*?method == 'CAMERA_SCAN'[\s\S]*?memberData\.role == 'DEPARTMENT_MANAGER'[\s\S]*?method == 'CAMERA_SCAN'/);

  // Backward compatibility: STAFF| prefix still parsed when institution qrPrefix changes
  assert.match(attendanceEngineSource, /trimmed\.toUpperCase\(\)\.startsWith\('STAFF\|'\)/);
  assert.doesNotMatch(attendanceEngineSource, /requireAuthorizedDevice/);

  // Settings saves preserve existing Firestore compatibility fields without deleting them
  assert.match(institutionContextSource, /requireAuthorizedDevice:\s*settingsPatch\.requireAuthorizedDevice \?\? activeSettings\?\.requireAuthorizedDevice \?\? false/);
  assert.match(institutionContextSource, /activeSettings\?\.defaultEmailDomain/);
});
