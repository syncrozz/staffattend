import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const entrySource = fs.readFileSync('src/main.tsx', 'utf8');
const pageSource = fs.readFileSync('src/components/PublicSessionReportView.tsx', 'utf8');
const resolverSource = fs.readFileSync('functions/src/index.js', 'utf8');

test('public report route renders before auth and institution providers', () => {
  assert.match(entrySource, /public-report/);
  assert.match(entrySource, /reportRoute \? <PublicSessionReportView/);
  assert.match(entrySource, /<AuthProvider>[\s\S]*<InstitutionProvider>/);
  assert.ok(entrySource.indexOf('reportRoute ? <PublicSessionReportView') < entrySource.indexOf('<AuthProvider>'));
  assert.match(pageSource, /httpsCallable[\s\S]*getPublicSessionReport/);
  assert.match(pageSource, /This report is unavailable\./);
  assert.match(pageSource, /role="alert"/);
});

test('public report page is read-only and renders only approved participant fields', () => {
  assert.match(pageSource, /participant\.name/);
  assert.match(pageSource, /participant\.department/);
  assert.match(pageSource, /participant\.attendanceStatus/);
  assert.match(pageSource, /participant\.declarationStatus/);
  assert.doesNotMatch(pageSource, /reasonCode|remark|email|phone|staffId|uid|deviceId|scanner|audit/i);
});

test('public callable accepts the slug and delegates to its dedicated resolver', () => {
  assert.match(resolverSource, /export const getPublicSessionReport = onCall\(\{ region: REGION, invoker: 'public' \}/);
  assert.match(resolverSource, /resolvePublicSessionReport\(\{ db, slug \}\)/);
  assert.doesNotMatch(resolverSource, /getPublicSessionReport[\s\S]{0,250}executeAuthorizedAttendanceReport/);
});
