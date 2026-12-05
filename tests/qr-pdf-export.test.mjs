import test from 'node:test';
import assert from 'node:assert/strict';
import {
  A4_QR_CARD_LAYOUT,
  buildDepartmentQrPdfFilename,
  computeQrA4CardPosition,
  exportDepartmentQrCardsPdf,
  paginateQrCardsForA4
} from '../src/utils/qrPdfExport.ts';

function makeStaff(count, department, status = 'ACTIVE', startIdx = 1) {
  return Array.from({ length: count }, (_, idx) => {
    const num = startIdx + idx;
    const id = `ST${String(num).padStart(3, '0')}`;
    return {
      id,
      institutionId: 'kpmbp',
      name: `Staf Contoh ${department} ${num}`,
      department,
      position: 'Pensyarah',
      email: `${id.toLowerCase()}@kpmbp.edu.my`,
      status
    };
  });
}

test('computeQrA4CardPosition packs 9 CR80 cards (54mm x 85.6mm) inside A4 bounds without overlap', () => {
  const boxes = Array.from({ length: A4_QR_CARD_LAYOUT.cardsPerPage }, (_, idx) =>
    computeQrA4CardPosition(idx)
  );

  for (const box of boxes) {
    assert.equal(box.width, 54);
    assert.equal(box.height, 85.6);
    assert.ok(box.x >= 0 && box.x + box.width <= A4_QR_CARD_LAYOUT.pageWidthMm);
    assert.ok(box.y >= 16 && box.y + box.height <= A4_QR_CARD_LAYOUT.pageHeightMm);
  }

  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      const a = boxes[i];
      const b = boxes[j];
      const overlaps =
        a.x < b.x + b.width &&
        a.x + a.width > b.x &&
        a.y < b.y + b.height &&
        a.y + a.height > b.y;
      assert.equal(overlaps, false, `card ${i} must not overlap card ${j}`);
    }
  }
});

test('paginateQrCardsForA4 filters by department, respects activeOnly, and packs 9 cards per A4 page', () => {
  const staffList = [
    ...makeStaff(10, 'Jabatan Sains Komputer', 'ACTIVE', 1),
    makeStaff(1, 'Jabatan Sains Komputer', 'INACTIVE', 99)[0],
    ...makeStaff(4, 'Jabatan Perakaunan', 'ACTIVE', 20)
  ];

  const singleDeptPlan = paginateQrCardsForA4(staffList, {
    department: 'Jabatan Sains Komputer',
    activeOnly: true
  });
  assert.equal(singleDeptPlan.totalCards, 10);
  assert.equal(singleDeptPlan.totalPages, 2);
  assert.equal(singleDeptPlan.pages[0].items.length, 9);
  assert.equal(singleDeptPlan.pages[1].items.length, 1);
  assert.equal(singleDeptPlan.pages[0].departmentLabel, 'Jabatan Sains Komputer');

  const includeInactivePlan = paginateQrCardsForA4(staffList, {
    department: 'Jabatan Sains Komputer',
    activeOnly: false
  });
  assert.equal(includeInactivePlan.totalCards, 11);

  const separatedAllPlan = paginateQrCardsForA4(staffList, {
    department: 'ALL',
    activeOnly: true,
    separatePagesByDepartment: true
  });
  assert.equal(separatedAllPlan.totalCards, 14);
  assert.equal(separatedAllPlan.totalPages, 3);
  assert.equal(separatedAllPlan.pages[0].departmentLabel, 'Jabatan Perakaunan');
  assert.equal(separatedAllPlan.pages[0].items.length, 4);
  assert.equal(separatedAllPlan.pages[1].departmentLabel, 'Jabatan Sains Komputer');
  assert.equal(separatedAllPlan.pages[1].items.length, 9);

  const continuousAllPlan = paginateQrCardsForA4(staffList, {
    department: 'ALL',
    activeOnly: true,
    separatePagesByDepartment: false
  });
  assert.equal(continuousAllPlan.totalCards, 14);
  assert.equal(continuousAllPlan.totalPages, 2);
  assert.equal(continuousAllPlan.pages[0].items.length, 9);
  assert.equal(continuousAllPlan.pages[1].items.length, 5);
});

test('buildDepartmentQrPdfFilename sanitizes institution and department names', () => {
  assert.equal(
    buildDepartmentQrPdfFilename('kpmbp', 'Jabatan Sains Komputer'),
    'qr_cards_kpmbp_jabatan_sains_komputer.pdf'
  );
  assert.equal(
    buildDepartmentQrPdfFilename('kpmbp', 'ALL'),
    'qr_cards_kpmbp_all_departments.pdf'
  );
});

test('exportDepartmentQrCardsPdf generates a valid multi-page A4 PDF buffer', async () => {
  const staffList = makeStaff(11, 'Unit Pentadbiran', 'ACTIVE', 1);
  const result = await exportDepartmentQrCardsPdf({
    staffList,
    institutionId: 'kpmbp',
    qrPrefix: 'STAFF',
    department: 'Unit Pentadbiran',
    activeOnly: true,
    download: false
  });

  assert.equal(result.filename, 'qr_cards_kpmbp_unit_pentadbiran.pdf');
  assert.equal(result.totalCards, 11);
  assert.equal(result.totalPages, 2);
  assert.ok(result.buffer && result.buffer.byteLength > 1000);

  const header = Buffer.from(result.buffer).subarray(0, 5).toString('ascii');
  assert.equal(header, '%PDF-');
});
