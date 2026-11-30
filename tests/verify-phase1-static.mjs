/**
 * SYNCROZZ StaffAttend — Java-Free Static & Security Invariant Verification (SES v4.4)
 *
 * Verifies:
 * 1. Firebase CLI target pinning (.firebaserc & firebase.json -> syncrozzstaffattend, never syncrozz2)
 * 2. firebase-applet-config.json completeness & Spark/default DB alignment
 * 3. Critical security invariants inside firestore.rules (Default Deny, dual owners, UID binding, immutability, tenant isolation)
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const firebaserc = JSON.parse(fs.readFileSync('.firebaserc', 'utf8'));
const firebaseJson = JSON.parse(fs.readFileSync('firebase.json', 'utf8'));
const appletConfig = JSON.parse(fs.readFileSync('firebase-applet-config.json', 'utf8'));
const rules = fs.readFileSync('firestore.rules', 'utf8');
const attendanceEngine = fs.readFileSync('src/services/attendanceEngine.ts', 'utf8');
const functionsSource = fs.readFileSync('functions/src/index.js', 'utf8');
const institutionContext = fs.readFileSync('src/contexts/InstitutionContext.tsx', 'utf8');
const staffDirectory = fs.readFileSync('src/components/StaffDirectoryView.tsx', 'utf8');
const eventManagement = fs.readFileSync('src/components/EventManagementView.tsx', 'utf8');
const app = fs.readFileSync('src/App.tsx', 'utf8');
const institutionSettings = fs.readFileSync('src/components/InstitutionSettingsView.tsx', 'utf8');
const platformAdmin = fs.readFileSync('src/components/PlatformAdminView.tsx', 'utf8');
const authContext = fs.readFileSync('src/contexts/AuthContext.tsx', 'utf8');
const memberFunctions = fs.readFileSync('functions/src/index.js', 'utf8');

test('Firebase CLI target is explicitly pinned to syncrozzstaffattend and never syncrozz2', () => {
  assert.equal(firebaserc.projects?.default, 'syncrozzstaffattend');
  assert.equal(firebaseJson.firestore?.rules, 'firestore.rules');
  assert.equal(firebaseJson.storage, undefined);
  assert.equal(firebaseJson.functions?.source, 'functions');
  assert.doesNotMatch(JSON.stringify(firebaserc), /syncrozz2/i);
  assert.doesNotMatch(JSON.stringify(firebaseJson), /syncrozz2/i);
});

test('firebase-applet-config.json is complete for syncrozzstaffattend and targets (default) DB', () => {
  assert.equal(appletConfig.projectId, 'syncrozzstaffattend');
  assert.equal(appletConfig.authDomain, 'syncrozzstaffattend.firebaseapp.com');
  assert.equal(appletConfig.storageBucket, 'syncrozzstaffattend.firebasestorage.app');
  assert.ok(appletConfig.apiKey && appletConfig.apiKey.length > 10);
  assert.ok(appletConfig.appId && appletConfig.appId.includes(':web:'));
  assert.ok(appletConfig.messagingSenderId && appletConfig.messagingSenderId.length > 5);
  assert.equal(appletConfig.firestoreDatabaseId, '');
});

test('firestore.rules enforces Default Deny, dual-owner UID binding, immutability, and tenant isolation', () => {
  // Global Default Deny
  assert.match(rules, /match \/\{document=\*\*\}[\s\S]*allow read, write: if false;/);

  // Approved auth providers (google.com + microsoft.com) + email_verified + Google-only Dual Platform Owners allowlist
  assert.match(rules, /request\.auth\.token\.email_verified == true/);
  assert.match(rules, /request\.auth\.token\.firebase\.sign_in_provider in \['google\.com', 'microsoft\.com'\]/);
  assert.match(rules, /request\.auth\.token\.firebase\.sign_in_provider == 'google\.com'/);
  assert.match(rules, /'khaikerr@gmail\.com'/);
  assert.match(rules, /'festivalseni\.kpmbp@gmail\.com'/);

  // Owner record UID binding & immutable fields + delete blocked
  assert.match(rules, /match \/platformOwners\/\{ownerUid\}/);
  assert.match(rules, /request\.auth\.uid == ownerUid/);
  assert.match(rules, /affectedKeys\(\)\.hasOnly\(\['displayName', 'lastLoginAt'\]\)/);
  assert.match(rules, /match \/platformOwners\/\{ownerUid\}[\s\S]*allow delete: if false;/);

  // No open read/write anywhere
  assert.doesNotMatch(rules, /allow\s+(read|write|get|list|create|update|delete)\s*:\s*if\s+true\s*;/);

  // Tenant isolation & deterministic attendance lock
  assert.match(rules, /match \/institutions\/\{institutionId\}/);
  assert.match(rules, /recordId == \(data\.eventId \+ '__' \+ data\.staffId\)/);
  assert.match(rules, /status == 'OPEN'/);
  assert.match(rules, /status == 'ACTIVE'/);
});

test('attendance engine has no implicit session auto-select and restricts status == OPEN event filter to OPERATOR subscription scope', () => {
  const openStatusFilterCount = [...attendanceEngine.matchAll(/where\('status',\s*'==',\s*'OPEN'\)/g)].length;
  assert.equal(openStatusFilterCount, 1, 'status == OPEN query filter is reserved exclusively for OPERATOR subscribeEvents scope');
  assert.match(
    attendanceEngine,
    /if\s*\(\s*scope\.role === 'OPERATOR'\s*\)\s*\{[\s\S]*?where\('status',\s*'==',\s*'OPEN'\)/
  );
  assert.doesNotMatch(attendanceEngine, /openSnap\.docs\[0\]/);
});

test('staff, events, attendance, members, and scanner device listeners use tenant-scoped Firestore queries', () => {
  for (const methodName of [
    'subscribeStaff',
    'subscribeEvents',
    'subscribeAttendanceRecords',
    'subscribeMembers',
    'subscribeScannerDevices'
  ]) {
    const methodStart = attendanceEngine.indexOf(`public ${methodName}(`);
    assert.notEqual(methodStart, -1, `${methodName} method must exist`);

    const nextMethodStart = attendanceEngine.indexOf('\n  public ', methodStart + 1);
    const methodBody = attendanceEngine.slice(methodStart, nextMethodStart === -1 ? undefined : nextMethodStart);

    assert.match(methodBody, /onSnapshot\(\s*query\(/, `${methodName} must subscribe to a constrained query`);
    assert.match(methodBody, /where\('institutionId',\s*'==',\s*institutionId\)/);
  }
});

test('platform owner institution listener matches the allowed status list rule', () => {
  assert.match(
    institutionContext,
    /onSnapshot\(\s*query\(\s*collection\(db, 'institutions'\),\s*where\('status',\s*'in',\s*\['ACTIVE',\s*'SUSPENDED'\]\)\s*\)/
  );
});

test('createInstitution rejects an existing institution before writing its batch', () => {
  const createStart = institutionContext.indexOf('const createInstitution = useCallback(');
  const toggleStart = institutionContext.indexOf('const toggleInstitutionStatus = useCallback(', createStart);
  const createBody = institutionContext.slice(createStart, toggleStart);
  const existingCheck = createBody.indexOf('await getDoc(instRef)');
  const batchWrite = createBody.indexOf('batch.set(instRef');

  assert.notEqual(existingCheck, -1, 'createInstitution must check whether the institution document exists');
  assert.ok(batchWrite > existingCheck, 'the duplicate check must happen before the institution write');
  assert.match(createBody, /instSnap\.exists\(\)/);
});

test('staff directory renders aligned horizontal rows with a mobile scroll region', () => {
  const directoryStart = staffDirectory.indexOf('{/* Staff horizontal directory */}');
  const directoryEnd = staffDirectory.indexOf('{/* Modal: Add New Staff */}', directoryStart);
  const directoryMarkup = staffDirectory.slice(directoryStart, directoryEnd);

  assert.notEqual(directoryStart, -1);
  assert.notEqual(directoryEnd, -1);
  assert.match(directoryMarkup, /overflow-x-auto/);
  assert.match(directoryMarkup, /WebkitOverflowScrolling:\s*'touch'/);
  assert.match(directoryMarkup, /min-w-\[900px\]/);
  assert.equal((directoryMarkup.match(/grid-cols-\[78px_minmax\(180px,1\.25fr\)/g) || []).length, 2);
  assert.doesNotMatch(directoryMarkup, /<img\b/);
  assert.match(directoryMarkup, /ID STAF/);
  assert.match(directoryMarkup, /NAMA STAF \/ JAWATAN/);
  assert.match(directoryMarkup, /JABATAN/);
  assert.match(directoryMarkup, /EMEL/);
  assert.match(directoryMarkup, /TINDAKAN/);
  assert.doesNotMatch(directoryMarkup, /lg:grid-cols-4/);
  assert.match(directoryMarkup, /staff-card-qr-btn-/);
  assert.match(directoryMarkup, /staff-card-test-btn-/);
  assert.match(directoryMarkup, /staff-card-delete-btn-/);
  assert.match(staffDirectory, /const filteredStaff = staffList\.filter/);
  assert.match(staffDirectory, /setSearchTerm\(/);
  assert.match(staffDirectory, /setDepartmentFilter\(/);
  assert.match(staffDirectory, /onClick=\{handleExportCSV\}/);
});

test('quick create only asks for a title and department audience', () => {
  const createStart = eventManagement.indexOf('{/* Modal: Create New Event */}');
  const detailStart = eventManagement.indexOf('{/* Modal: Event Detail Attendee List */}', createStart);
  const createForm = eventManagement.slice(createStart, detailStart);

  assert.match(eventManagement, /staffList:\s*Staff\[\]/);
  assert.match(app, /<EventManagementView[\s\S]*?staffList=\{staffList\}/);
  assert.match(eventManagement, /staffList\.filter\(\(staff\) => staff\.status === 'ACTIVE'\)/);
  assert.match(eventManagement, /new Set\(targetStaff\.map\(\(staff\) => staff\.id\)\)/);
  assert.match(eventManagement, /\{targetStaffCount\}\s*staf aktif/);
  assert.match(functionsSource, /status:\s*'DRAFT'/);
  assert.match(createForm, /Sasaran Bahagian/);
  assert.match(createForm, /Semua Bahagian/);
  assert.doesNotMatch(createForm, /Kategori|type="date"|type="time"/);
});

test('session activation is trusted and opening one session does not close another', () => {
  const createStart = attendanceEngine.indexOf('public async createEvent(');
  const statusStart = attendanceEngine.indexOf('public async setEventStatus(', createStart);
  const createMethod = attendanceEngine.slice(createStart, statusStart);
  assert.match(attendanceEngine, /httpsCallable/);
  assert.match(createMethod, /createSessionDraft/);
  assert.doesNotMatch(createMethod, /status:\s*'CLOSED'/);
  assert.match(attendanceEngine, /activateSession/);
  assert.match(attendanceEngine, /setSessionStatus/);
  assert.match(app, /selectedEventId/);
  assert.match(app, /activeEventId:\s*eventId/);
  assert.match(app, /events\.find\(\(event\) => event\.id === selectedEventId && event\.status === 'OPEN'\)/);
  assert.match(functionsSource, /status:\s*'DRAFT'/);
  assert.match(functionsSource, /participantSnapshot/);
  assert.match(functionsSource, /openedAt:\s*FieldValue\.serverTimestamp\(\)/);
  assert.match(rules, /allow create: if false;/);
  assert.match(rules, /allow update: if false;/);
});

test('institution role assignment uses email invitations and never asks admins for the target UID', () => {
  assert.doesNotMatch(institutionSettings, /Firebase UID \*/);
  assert.doesNotMatch(platformAdmin, /Firebase UID Pengguna \*/);
  assert.match(institutionSettings, /Emel Akaun \(Microsoft 365 \/ Google\) \*[\s\S]*?type="email"/);
  assert.match(platformAdmin, /Emel Penerima \(Microsoft 365 \/ Google\) \*[\s\S]*?type="email"/);
  assert.match(institutionContext, /createInstitutionInvitation/);
  assert.match(institutionContext, /listInstitutionInvitations/);
  assert.match(institutionContext, /cancelInstitutionInvitation/);
  assert.match(authContext, /claimInstitutionInvitations/);
  assert.match(memberFunctions, /auth\.getUserByEmail\(email\)/);
  assert.match(memberFunctions, /findClaimableInvitations/);
  assert.match(memberFunctions, /requireSignedIn\(request\)/);
  assert.match(rules, /match \/institutionInvitations\/\{invitationId\}[\s\S]*?allow read, write: if false;/);
});

test('owner-appointed Institution Admin flow enforces Google-only Owner appointments and blocks self-registration', () => {
  const loginView = fs.readFileSync('src/components/LoginView.tsx', 'utf8');
  const pendingAccessView = fs.readFileSync('src/components/PendingAccessView.tsx', 'utf8');

  // Trusted callables exist on backend and frontend context
  assert.match(functionsSource, /export const appointInstitutionAdmin\s*=/);
  assert.match(functionsSource, /export const listInstitutionAdminAppointments\s*=/);
  assert.match(functionsSource, /export const revokeInstitutionAdminAppointment\s*=/);
  assert.match(institutionContext, /appointInstitutionAdmin/);
  assert.match(institutionContext, /listInstitutionAdminAppointments/);
  assert.match(institutionContext, /revokeInstitutionAdminAppointment/);

  // PlatformAdminView provides Owner appointment UI and history
  assert.match(platformAdmin, /appointInstitutionAdmin/);
  assert.match(platformAdmin, /listInstitutionAdminAppointments/);
  assert.match(platformAdmin, /revokeInstitutionAdminAppointment/);

  // InstitutionSettingsView does NOT allow Institution Admins to appoint INSTITUTION_ADMIN
  assert.doesNotMatch(institutionSettings, /<option value="INSTITUTION_ADMIN">/);

  // Login & Pending Access explain that Google sign-in alone does not grant admin access
  assert.match(loginView, /Log masuk Google tidak memberikan akses pentadbir secara automatik/);
  assert.match(pendingAccessView, /googleAdminClaimRequired/);
  assert.match(pendingAccessView, /pelantikan rasmi oleh Platform Owner/);

  // Firestore rules restrict membership creates strictly to isPlatformOwner() and block direct client updates/deletes
  assert.match(rules, /isPlatformOwner\(\)/);
  assert.match(rules, /match \/memberships\/\{institutionId\}[\s\S]*?allow update: if false;\s*allow delete: if false;/);
  assert.match(rules, /match \/members\/\{memberUid\}[\s\S]*?allow update: if false;\s*allow delete: if false;/);
});

test('institution slug access entry enforces backend-only request writes and strict tenant isolation', () => {
  const accessEntryView = fs.readFileSync('src/components/InstitutionAccessEntryView.tsx', 'utf8');

  assert.match(functionsSource, /export const resolveInstitutionBySlug\s*=/);
  assert.match(functionsSource, /export const getInstitutionAccessStatus\s*=/);
  assert.match(functionsSource, /export const submitInstitutionAccessRequest\s*=/);
  assert.match(rules, /match \/institutionAccessRequests\/\{requestId\}[\s\S]*allow create, update, delete: if false;/);
  assert.match(rules, /isValidInstitutionAccessRequest/);
  assert.match(institutionContext, /slug:\s*instId/);
  assert.match(app, /InstitutionAccessEntryView/);
  assert.match(app, /slugGateActive/);
  assert.match(accessEntryView, /id="slug-entry-google-btn"/);
  assert.match(accessEntryView, /id="request-access-btn"/);
});

test('Phase 3 Stage 1 security foundation enforces ACTIVE parent institution and backend-controlled member revocation', () => {
  // Firestore operational authorization helper enforces parent institution status == ACTIVE
  assert.match(rules, /function isInstitutionActive\(institutionId\)/);
  assert.match(rules, /function isActiveMember\(institutionId\)[\s\S]*?isInstitutionActive\(institutionId\)/);

  // Member revocation is a trusted Cloud Function and no longer uses client-side Firestore batch writes
  assert.match(functionsSource, /export const revokeInstitutionMember\s*=/);
  const revokeStart = institutionContext.indexOf('const revokeInstitutionMember = useCallback(');
  const updateSettingsStart = institutionContext.indexOf('const updateInstitutionSettings = useCallback(', revokeStart);
  assert.notEqual(revokeStart, -1);
  assert.notEqual(updateSettingsStart, -1);
  const revokeBody = institutionContext.slice(revokeStart, updateSettingsStart);
  assert.match(revokeBody, /httpsCallable[\s\S]*?'revokeInstitutionMember'/);
  assert.doesNotMatch(revokeBody, /writeBatch|batch\.update|updateDoc|deleteDoc/);

  // Frontend operational flags strictly require activeInstitution?.status === 'ACTIVE'
  assert.match(institutionContext, /const isInstitutionActive = activeInstitution\?\.status === 'ACTIVE';/);
  assert.match(institutionContext, /const isOperator =\s*isInstitutionActive &&/);
  assert.match(institutionContext, /const isViewer =\s*isInstitutionActive &&/);
  assert.match(app, /isInstitutionActive=\{activeInstitution\?\.status === 'ACTIVE'\}/);
});


