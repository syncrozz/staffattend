import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  buildAttendanceMatrix,
  formatMatrixCellExportValue,
  hasManualAttendanceOverride,
  isCellManageable,
  resolveCellStatus
} from '../src/utils/attendanceMatrix';
import { AttendanceRecordModal } from '../src/components/AttendanceRecordModal';
import { ReportsView } from '../src/components/ReportsView';
import type {
  AttendanceRecord,
  AttendanceRemarkRecord,
  EventItem,
  Staff
} from '../src/types';

const STAFF_ACTIVE: Staff = {
  id: 'STF001',
  institutionId: 'kpmbp',
  name: 'Siti Aminah',
  department: 'Akademik',
  position: 'Pensyarah',
  email: 'siti@kpmbp.edu.my',
  status: 'ACTIVE'
};

const STAFF_OTHER_DEPT: Staff = {
  id: 'STF002',
  institutionId: 'kpmbp',
  name: 'Ahmad Razak',
  department: 'Pentadbiran',
  position: 'Pegawai',
  email: 'ahmad@kpmbp.edu.my',
  status: 'ACTIVE'
};

const EVENT_CLOSED: EventItem = {
  id: 'evt-closed',
  institutionId: 'kpmbp',
  name: 'Perhimpunan Mingguan',
  date: '2026-04-01',
  status: 'CLOSED',
  openedAt: '2026-04-01T01:00:00.000Z',
  audienceSnapshotCount: 1,
  targetDepartments: ['Akademik'],
  createdAt: '2026-04-01T00:30:00.000Z'
};

const EVENT_UNKNOWN: EventItem = {
  id: 'evt-unknown',
  institutionId: 'kpmbp',
  name: 'Perhimpunan Mingguan',
  date: '2026-03-15',
  status: 'CLOSED',
  targetDepartments: ['Akademik'],
  createdAt: '2026-03-15T00:30:00.000Z'
};

const QR_RECORD: AttendanceRecord = {
  id: 'evt-closed__STF001',
  institutionId: 'kpmbp',
  eventId: 'evt-closed',
  eventName: 'Perhimpunan Mingguan',
  staffId: 'STF001',
  staffName: 'Siti Aminah',
  staffDepartment: 'Akademik',
  timestamp: '2026-04-01T01:05:00.000Z',
  formattedTime: '09:05 AM',
  method: 'CAMERA_SCAN',
  scannerDeviceId: 'DEV-1',
  recordedByUid: 'op-1'
};

test('resolveCellStatus separates independent remarks from attendance proof and never treats remark-only records as PRESENT', () => {
  const remarkOnly: AttendanceRemarkRecord = {
    id: 'evt-closed__STF001',
    institutionId: 'kpmbp',
    eventId: 'evt-closed',
    staffId: 'STF001',
    staffDepartment: 'Akademik',
    remark: 'Staff informed late',
    updatedByUid: 'admin-1'
  };

  // Independent remark on CLOSED eligible staff keeps system-calculated ABSENT
  const absentWithRemark = resolveCellStatus({
    staff: STAFF_ACTIVE,
    isHistoricalGhost: false,
    event: EVENT_CLOSED,
    record: undefined,
    remarkRecord: remarkOnly,
    currentEligibleCount: 1
  });
  assert.equal(absentWithRemark.status, 'ABSENT');
  assert.equal(absentWithRemark.remark, 'Staff informed late');

  // Malformed remark-only object without attendanceStatus or method NEVER becomes PRESENT
  const malformedRecord = {
    id: 'evt-closed__STF001',
    institutionId: 'kpmbp',
    eventId: 'evt-closed',
    eventName: 'Perhimpunan Mingguan',
    staffId: 'STF001',
    staffName: 'Siti Aminah',
    staffDepartment: 'Akademik',
    timestamp: '2026-04-01T01:05:00.000Z',
    formattedTime: '',
    remark: 'Only a remark'
  } as unknown as AttendanceRecord;

  const safeguarded = resolveCellStatus({
    staff: STAFF_ACTIVE,
    isHistoricalGhost: false,
    event: EVENT_CLOSED,
    record: malformedRecord,
    currentEligibleCount: 1
  });
  assert.equal(safeguarded.status, 'ABSENT');
  assert.equal(safeguarded.remark, 'Only a remark');

  // EXCUSED exports cleanly as EXCUSED
  assert.equal(formatMatrixCellExportValue('EXCUSED'), 'EXCUSED');
  assert.equal(isCellManageable('PRESENT'), true);
  assert.equal(isCellManageable('EXCUSED'), true);
  assert.equal(isCellManageable('ABSENT'), true);
  assert.equal(isCellManageable('OPEN_EMPTY'), true);
  assert.equal(isCellManageable('NOT_ELIGIBLE'), false);
  assert.equal(isCellManageable('UNKNOWN'), false);
});

test('hasManualAttendanceOverride distinguishes untouched QR scans from manual overrides', () => {
  assert.equal(hasManualAttendanceOverride(undefined), false);
  assert.equal(hasManualAttendanceOverride(QR_RECORD), false);
  assert.equal(
    hasManualAttendanceOverride({
      ...QR_RECORD,
      method: 'MANUAL_OVERRIDE',
      isManualOverride: true
    }),
    true
  );
  assert.equal(
    hasManualAttendanceOverride({
      ...QR_RECORD,
      attendanceStatus: 'EXCUSED',
      isManualOverride: true,
      originalScan: {
        timestamp: QR_RECORD.timestamp,
        formattedTime: QR_RECORD.formattedTime,
        method: 'CAMERA_SCAN'
      }
    }),
    true
  );
});

test('AttendanceRecordModal renders required controls, never exposes Mark Absent, and gates Reset Manual Record', () => {
  // 1. Untouched QR scan -> NO Reset Manual Record button, NO Mark Absent button
  const qrHtml = renderToStaticMarkup(
    React.createElement(AttendanceRecordModal, {
      staff: STAFF_ACTIVE,
      event: EVENT_CLOSED,
      sessionDateLabel: '01/04/2026',
      currentStatus: 'PRESENT',
      record: QR_RECORD,
      remark: 'Checked in at gate A',
      onClose: () => {},
      onManageRecord: async () => ({ status: 'PRESENT', changed: false, remark: null }),
      onLoadAuditHistory: async () => []
    })
  );

  assert.match(qrHtml, /Manage Attendance Record/);
  assert.match(qrHtml, /SITI AMINAH/);
  assert.match(qrHtml, /STF001/);
  assert.match(qrHtml, /Akademik/);
  assert.match(qrHtml, /Perhimpunan Mingguan/);
  assert.match(qrHtml, /QR Camera Scan/);
  assert.match(qrHtml, /Already Present/);
  assert.match(qrHtml, /Excused \/ MC/);
  assert.match(qrHtml, /Attendance Remark/);
  assert.match(qrHtml, /Modification History/);
  assert.doesNotMatch(qrHtml, /Mark Absent/i);
  assert.doesNotMatch(qrHtml, /Mark as Absent/i);
  assert.doesNotMatch(qrHtml, /attendance-action-reset-override/);

  // 2. Manual override with preserved QR scan -> shows Mark as Present, Reset Manual Record, and preserved QR notice
  const overrideHtml = renderToStaticMarkup(
    React.createElement(AttendanceRecordModal, {
      staff: STAFF_ACTIVE,
      event: EVENT_CLOSED,
      sessionDateLabel: '01/04/2026',
      currentStatus: 'EXCUSED',
      record: {
        ...QR_RECORD,
        attendanceStatus: 'EXCUSED',
        remark: 'Medical Certificate (MC)',
        isManualOverride: true,
        originalScan: {
          timestamp: QR_RECORD.timestamp,
          formattedTime: '09:05 AM',
          method: 'CAMERA_SCAN'
        }
      },
      remark: 'Medical Certificate (MC)',
      onClose: () => {},
      onManageRecord: async () => ({ status: 'EXCUSED', changed: false, remark: 'Medical Certificate (MC)' }),
      onLoadAuditHistory: async () => []
    })
  );

  assert.match(overrideHtml, /Mark as Present/);
  assert.match(overrideHtml, /attendance-action-reset-override/);
  assert.match(overrideHtml, /Reset Manual Record/);
  assert.match(overrideHtml, /Original QR scan preserved/i);
  assert.doesNotMatch(overrideHtml, /Mark Absent/i);
});

test('ReportsView removes window.prompt, keeps NOT_ELIGIBLE & UNKNOWN non-interactive, and renders interactive eligible cells with remark dot', () => {
  const reportsSource = fs.readFileSync('src/components/ReportsView.tsx', 'utf8');
  assert.doesNotMatch(reportsSource, /window\.prompt/);

  const remarkRecord: AttendanceRemarkRecord = {
    id: 'evt-closed__STF001',
    institutionId: 'kpmbp',
    eventId: 'evt-closed',
    staffId: 'STF001',
    staffDepartment: 'Akademik',
    remark: 'Medical checkup note',
    updatedByUid: 'admin-1'
  };

  const matrix = buildAttendanceMatrix({
    staffList: [STAFF_ACTIVE, STAFF_OTHER_DEPT],
    events: [EVENT_CLOSED, EVENT_UNKNOWN],
    attendanceRecords: [],
    attendanceRemarks: [remarkRecord],
    timezone: 'Asia/Kuala_Lumpur',
    filters: {
      department: 'ALL',
      eventId: 'ALL',
      startDate: '',
      endDate: '',
      searchTerm: '',
      hideIneligibleStaff: false
    }
  });

  const activeRow = matrix.rows.find((r) => r.staff.id === 'STF001');
  assert.ok(activeRow);
  const closedColIdx = matrix.columns.findIndex((c) => c.event.id === 'evt-closed');
  const unknownColIdx = matrix.columns.findIndex((c) => c.event.id === 'evt-unknown');
  assert.equal(activeRow.cells[closedColIdx].status, 'ABSENT');
  assert.equal(activeRow.cells[closedColIdx].remark, 'Medical checkup note');
  assert.equal(activeRow.cells[unknownColIdx].status, 'UNKNOWN');

  const html = renderToStaticMarkup(
    React.createElement(ReportsView, {
      attendanceRecords: [],
      attendanceRemarks: [remarkRecord],
      events: [EVENT_CLOSED, EVENT_UNKNOWN],
      staffList: [STAFF_ACTIVE, STAFF_OTHER_DEPT],
      isInstitutionAdmin: true,
      institutionId: 'kpmbp',
      institutionName: 'KPMBP',
      institutionTimezone: 'Asia/Kuala_Lumpur',
      onGoToEvents: () => {},
      onDeleteEvent: async () => {},
      onClearRecords: async () => {}
    })
  );

  // Eligible ABSENT cell is a clickable button with manage aria-label and remark indicator dot
  assert.match(html, /Manage attendance for SITI AMINAH in Perhimpunan Mingguan \(Absent \(Session Closed\)\)/);
  assert.match(html, /bg-indigo-400 ring-2 ring-slate-900/);
  // Excused / MC appears in legend
  assert.match(html, /Excused \/ MC/);
  // UNKNOWN cell is NOT rendered as a manage button
  assert.doesNotMatch(html, /Manage attendance for SITI AMINAH in Perhimpunan Mingguan \(Unknown Historical Eligibility\)/);
  // NOT_ELIGIBLE staff is hidden or non-interactive (never a manage button)
  assert.doesNotMatch(html, /Manage attendance for AHMAD RAZAK/);
});
