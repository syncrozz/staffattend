import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  exportStaffToCSV,
  findDuplicateStaffEmail,
  normalizeStaffEmail,
  processStaffCSV,
  validateStaffEmail
} from '../src/utils/csvHelper.ts';

const staffDirectorySource = fs.readFileSync('src/components/StaffDirectoryView.tsx', 'utf8');
const attendanceEngineSource = fs.readFileSync('src/services/attendanceEngine.ts', 'utf8');
const csvModalSource = fs.readFileSync('src/components/CSVImportModal.tsx', 'utf8');

const EXISTING_STAFF = [
  {
    id: 'ST001',
    institutionId: 'inst_kpmbp',
    name: 'Ali Bin Abu',
    department: 'Akademik',
    position: 'Pensyarah',
    email: 'ali.abu@kpmbp.edu.my',
    status: 'ACTIVE'
  },
  {
    id: 'ST002',
    institutionId: 'inst_kpmbp',
    name: 'Siti Aminah',
    department: 'Kewangan',
    position: 'Pegawai',
    email: 'Siti.Aminah@KPMBP.EDU.MY', // legacy mixed-case email
    status: 'ACTIVE'
  }
];

test('normalizeStaffEmail and validateStaffEmail enforce trimmed lowercase valid emails', () => {
  assert.equal(normalizeStaffEmail('  Ali.Abu@KPMBP.EDU.MY  '), 'ali.abu@kpmbp.edu.my');
  assert.deepEqual(validateStaffEmail('  User.Name@Mara.Gov.MY '), {
    email: 'user.name@mara.gov.my',
    error: null
  });
  assert.ok(validateStaffEmail('').error);
  assert.ok(validateStaffEmail('   ').error);
  assert.ok(validateStaffEmail('not-an-email').error);
});

test('processStaffCSV normalizes emails to lowercase and preserves bilingual CSV column compatibility', () => {
  const csv = [
    'ID Staf,Nama Penuh,Jabatan,Jawatan,Emel,No Telefon',
    'ST010,"Farah Diba","IT","Pegawai","  Farah.Diba@KPMBP.EDU.MY ","0123456789"',
    'ST011,"Hafizuddin","Pentadbiran","Kerani","HAFIZ@MARA.GOV.MY",""'
  ].join('\n');

  const result = processStaffCSV(csv, EXISTING_STAFF, { institutionId: 'inst_kpmbp' });
  assert.equal(result.errors.length, 0);
  assert.equal(result.added.length, 2);
  assert.equal(result.added[0].email, 'farah.diba@kpmbp.edu.my');
  assert.equal(result.added[1].email, 'hafiz@mara.gov.my');

  const exported = exportStaffToCSV(result.added);
  assert.match(exported, /farah\.diba@kpmbp\.edu\.my/);
});

test('processStaffCSV rejects duplicate emails within the same CSV and against existing institution staff', () => {
  const intraCsvDup = [
    'Staff ID,Full Name,Department,Position,Email',
    'ST020,"Zaki","IT","Pegawai","shared@kpmbp.edu.my"',
    'ST021,"Nadia","IT","Pegawai","SHARED@KPMBP.EDU.MY"'
  ].join('\n');

  const intraResult = processStaffCSV(intraCsvDup, EXISTING_STAFF, { institutionId: 'inst_kpmbp' });
  assert.equal(intraResult.added.length, 1);
  assert.equal(intraResult.added[0].id, 'ST020');
  assert.equal(intraResult.errors.length, 1);
  assert.match(intraResult.errors[0], /ST021/);
  assert.match(intraResult.errors[0], /Duplicate email/i);
  assert.match(intraResult.errors[0], /ST020/);

  const existingDupCsv = [
    'Staff ID,Full Name,Department,Position,Email',
    'ST030,"Imran","Kewangan","Kerani","siti.aminah@kpmbp.edu.my"'
  ].join('\n');

  const existingResult = processStaffCSV(existingDupCsv, EXISTING_STAFF, { institutionId: 'inst_kpmbp' });
  assert.equal(existingResult.added.length, 0);
  assert.equal(existingResult.errors.length, 1);
  assert.match(existingResult.errors[0], /ST030/);
  assert.match(existingResult.errors[0], /existing staff ST002/i);
});

test('processStaffCSV allows updating the same staff ID with their own email or swapping released emails', () => {
  const updateSameCsv = [
    'Staff ID,Full Name,Department,Position,Email',
    'ST001,"Ali Bin Abu (Updated)","Akademik","Pensyarah Kanan","ALI.ABU@kpmbp.edu.my"'
  ].join('\n');

  const sameResult = processStaffCSV(updateSameCsv, EXISTING_STAFF, { institutionId: 'inst_kpmbp' });
  assert.equal(sameResult.errors.length, 0);
  assert.equal(sameResult.updated.length, 1);
  assert.equal(sameResult.updated[0].email, 'ali.abu@kpmbp.edu.my');

  const releaseAndReuseCsv = [
    'Staff ID,Full Name,Department,Position,Email',
    'ST001,"Ali Bin Abu","Akademik","Pensyarah","ali.new@kpmbp.edu.my"',
    'ST040,"Pengganti Ali","Akademik","Pensyarah","ali.abu@kpmbp.edu.my"'
  ].join('\n');

  const reuseResult = processStaffCSV(releaseAndReuseCsv, EXISTING_STAFF, { institutionId: 'inst_kpmbp' });
  assert.equal(reuseResult.errors.length, 0);
  assert.equal(reuseResult.updated.length, 1);
  assert.equal(reuseResult.added.length, 1);
});

test('findDuplicateStaffEmail detects cross-staff collisions case-insensitively and ignores same Staff ID', () => {
  assert.equal(findDuplicateStaffEmail('ALI.ABU@KPMBP.EDU.MY', EXISTING_STAFF, 'ST001'), null);
  const collision = findDuplicateStaffEmail('  siti.aminah@kpmbp.edu.my ', EXISTING_STAFF, 'ST999');
  assert.equal(collision?.id, 'ST002');
});

test('StaffDirectoryView, CSVImportModal, and attendanceEngine enforce required normalized unique staff emails', () => {
  assert.match(staffDirectorySource, /Official Email \*/);
  assert.match(staffDirectorySource, /id="add-staff-email-input"[\s\S]*?required/);
  assert.match(staffDirectorySource, /validateStaffEmail\(formData\.email\)/);
  assert.match(staffDirectorySource, /findDuplicateStaffEmail\(normalizedEmail,\s*staffList,\s*cleanId\)/);
  assert.match(staffDirectorySource, /already exists in this institution/);
  assert.match(staffDirectorySource, /role="alert"/);

  assert.match(csvModalSource, /syncError/);
  assert.match(csvModalSource, /role="alert"/);

  assert.match(attendanceEngineSource, /validateStaffEmail\(staff\.email\)/);
  assert.match(attendanceEngineSource, /where\('email',\s*'==',\s*normalizedEmail\)/);
  assert.match(attendanceEngineSource, /where\('email',\s*'in',\s*emailChunk\)/);
});
