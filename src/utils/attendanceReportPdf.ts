import { jsPDF } from 'jspdf';
import type { AuthorizedAttendanceReportPayload } from '../types.ts';
import {
  buildAttendanceMatrix,
  type AttendanceMatrixResult,
  type MatrixCellStatus,
  type MatrixEventColumn,
  type MatrixFilterOptions,
  type MatrixStaffRow
} from './attendanceMatrix.ts';
import { formatShortDisplayDate, resolveValidTimezone } from './eventDate.ts';

export type AttendanceReportPdfMode = 'MATRIX' | 'DEPARTMENT';

export interface AttendanceReportPdfOptions {
  reportData: AuthorizedAttendanceReportPayload;
  mode: AttendanceReportPdfMode;
  filters?: Partial<MatrixFilterOptions>;
  /** Optional activity-type label shown in the filter summary (e.g. "Kursus"). */
  categoryLabel?: string;
  /** Optional recurring activity name shown in the filter summary (e.g. "Perhimpunan Mingguan"). */
  activityLabel?: string;
  download?: boolean;
  compress?: boolean;
}

export interface AttendanceReportPdfResult {
  filename: string;
  totalPages: number;
  totalStaff: number;
  totalEvents: number;
  buffer?: ArrayBuffer;
}

const PAGE_WIDTH_MM = 297;
const PAGE_HEIGHT_MM = 210;
const MARGIN_X_MM = 12;
const MARGIN_TOP_MM = 10;
const FOOTER_RESERVE_MM = 12;
const CONTENT_WIDTH_MM = PAGE_WIDTH_MM - MARGIN_X_MM * 2;
const MAX_Y_MM = PAGE_HEIGHT_MM - FOOTER_RESERVE_MM;
const MAX_EVENTS_PER_PAGE = 6;

const COLOR_NAVY: [number, number, number] = [15, 23, 42];
const COLOR_SLATE_TEXT: [number, number, number] = [51, 65, 85];
const COLOR_MUTED_TEXT: [number, number, number] = [100, 116, 139];
const COLOR_BORDER: [number, number, number] = [203, 213, 225];
const COLOR_HEADER_BG: [number, number, number] = [241, 245, 249];
const COLOR_ZEBRA_BG: [number, number, number] = [248, 250, 252];
const COLOR_WHITE: [number, number, number] = [255, 255, 255];

export function normalizePdfText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2022|\u00B7/g, '-')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function sanitizeFilenameSegment(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 36) || 'report'
  );
}

export function buildAttendanceReportPdfFilename(params: {
  institutionCode?: string | null;
  institutionId: string;
  mode: AttendanceReportPdfMode;
  department?: string;
  startDate?: string | null;
  endDate?: string | null;
  generatedAt?: string;
}): string {
  const instSegment = sanitizeFilenameSegment(params.institutionCode || params.institutionId);
  const modeSegment = params.mode === 'DEPARTMENT' ? 'department-summary' : 'attendance-matrix';
  const deptSegment =
    params.department && params.department !== 'ALL'
      ? `-${sanitizeFilenameSegment(params.department)}`
      : '';
  const dateSegment =
    params.startDate && params.endDate
      ? `${params.startDate}_to_${params.endDate}`
      : (params.generatedAt || new Date().toISOString()).slice(0, 10);

  return `staffattend-${instSegment}-${modeSegment}${deptSegment}-${dateSegment}.pdf`;
}

function formatGeneratedTimestamp(isoString: string, timezone: string): string {
  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) return normalizePdfText(isoString);
  try {
    const validTz = resolveValidTimezone(timezone);
    const formatted = new Intl.DateTimeFormat('en-GB', {
      timeZone: validTz,
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true
    }).format(parsed);
    return normalizePdfText(`${formatted} (${validTz})`);
  } catch {
    return normalizePdfText(parsed.toISOString());
  }
}

function formatIssuerRoleLabel(role: 'INSTITUTION_ADMIN' | 'DEPARTMENT_MANAGER'): string {
  return role === 'INSTITUTION_ADMIN' ? 'Institution Admin' : 'Department Manager';
}

function formatCellStyle(status: MatrixCellStatus): {
  label: string;
  fill: [number, number, number];
  text: [number, number, number];
} {
  switch (status) {
    case 'PRESENT':
      return { label: 'P', fill: [236, 253, 245], text: [4, 120, 87] };
    case 'EXCUSED':
      return { label: 'E', fill: [255, 251, 235], text: [180, 83, 9] };
    case 'ABSENT':
      return { label: 'A', fill: [255, 241, 242], text: [190, 18, 60] };
    case 'OPEN_EMPTY':
      return { label: 'O', fill: [240, 249, 255], text: [3, 105, 161] };
    case 'NOT_ELIGIBLE':
      return { label: '-', fill: [248, 250, 252], text: [148, 163, 184] };
    default:
      return { label: '?', fill: [241, 245, 249], text: [100, 116, 139] };
  }
}

function fitSingleLineText(doc: jsPDF, text: string, maxWidthMm: number): string {
  const clean = normalizePdfText(text);
  if (!clean) return '';
  if (doc.getTextWidth(clean) <= maxWidthMm) return clean;
  let trimmed = clean;
  while (trimmed.length > 1 && doc.getTextWidth(`${trimmed}...`) > maxWidthMm) {
    trimmed = trimmed.slice(0, -1);
  }
  return `${trimmed}...`;
}

function drawPageHeader(params: {
  doc: jsPDF;
  reportData: AuthorizedAttendanceReportPayload;
  mode: AttendanceReportPdfMode;
  filterSummary: string;
  sectionLabel?: string;
}): number {
  const { doc, reportData, mode, filterSummary, sectionLabel } = params;
  const { metadata } = reportData;

  // Top navy accent strip
  doc.setFillColor(...COLOR_NAVY);
  doc.rect(MARGIN_X_MM, MARGIN_TOP_MM, CONTENT_WIDTH_MM, 1.6, 'F');

  let y = MARGIN_TOP_MM + 6;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(...COLOR_NAVY);
  const instHeadline = normalizePdfText(
    `${metadata.institutionName} (${metadata.institutionCode})`
  );
  doc.text(fitSingleLineText(doc, instHeadline, 168), MARGIN_X_MM, y);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(...COLOR_SLATE_TEXT);
  const generatedLine = `Generated On: ${formatGeneratedTimestamp(metadata.generatedAt, metadata.timezone)}`;
  doc.text(generatedLine, PAGE_WIDTH_MM - MARGIN_X_MM, y, { align: 'right' });

  y += 4.5;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(37, 99, 235);
  const reportTitle =
    mode === 'DEPARTMENT'
      ? 'STAFF ATTENDANCE REPORT - SUMMARY BY DEPARTMENT'
      : 'STAFF ATTENDANCE REPORT - ATTENDANCE MATRIX';
  doc.text(reportTitle, MARGIN_X_MM, y);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(...COLOR_SLATE_TEXT);
  const issuerLine = normalizePdfText(
    `Generated By: ${formatIssuerRoleLabel(metadata.issuerRole)}${metadata.issuerEmail ? ` (${metadata.issuerEmail})` : ''}`
  );
  doc.text(fitSingleLineText(doc, issuerLine, 108), PAGE_WIDTH_MM - MARGIN_X_MM, y, {
    align: 'right'
  });

  y += 4.3;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(...COLOR_MUTED_TEXT);
  const scopeText =
    metadata.scopeType === 'DEPARTMENT' && metadata.authorizedDepartments?.length
      ? `Authorized Scope: Department ${metadata.authorizedDepartments.join(', ')}`
      : 'Authorized Scope: Entire Institution';
  doc.text(fitSingleLineText(doc, normalizePdfText(scopeText), 155), MARGIN_X_MM, y);

  doc.text(fitSingleLineText(doc, normalizePdfText(filterSummary), 115), PAGE_WIDTH_MM - MARGIN_X_MM, y, {
    align: 'right'
  });

  if (sectionLabel) {
    y += 4.2;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(...COLOR_NAVY);
    doc.text(fitSingleLineText(doc, normalizePdfText(sectionLabel), CONTENT_WIDTH_MM), MARGIN_X_MM, y);
  }

  y += 2.6;
  doc.setDrawColor(...COLOR_BORDER);
  doc.setLineWidth(0.3);
  doc.line(MARGIN_X_MM, y, PAGE_WIDTH_MM - MARGIN_X_MM, y);

  return y + 3.5;
}

function drawKpiStrip(doc: jsPDF, y: number, matrix: AttendanceMatrixResult): number {
  const cardGap = 4;
  const cardWidth = (CONTENT_WIDTH_MM - cardGap * 3) / 4;
  const cardHeight = 13.5;

  const cards = [
    {
      label: 'TOTAL STAFF',
      value: `${matrix.summary.totalStaff}`,
      sub: `${matrix.summary.departments.length} ${matrix.summary.departments.length === 1 ? 'department' : 'departments'}`
    },
    {
      label: 'TOTAL SESSIONS / EVENTS',
      value: `${matrix.summary.totalEvents}`,
      sub: 'Within report scope'
    },
    {
      label: 'PRESENT RECORDS',
      value: `${matrix.summary.totalAttendanceRecords}`,
      sub: `${matrix.summary.totalAbsent} absent`
    },
    {
      label: 'AVERAGE ATTENDANCE',
      value:
        matrix.summary.averageAttendancePercentage === null
          ? '-'
          : `${matrix.summary.averageAttendancePercentage}%`,
      sub: `${matrix.summary.totalEligibleOpportunities} eligible sessions`
    }
  ];

  cards.forEach((card, index) => {
    const x = MARGIN_X_MM + index * (cardWidth + cardGap);
    doc.setFillColor(...COLOR_ZEBRA_BG);
    doc.setDrawColor(...COLOR_BORDER);
    doc.setLineWidth(0.25);
    doc.roundedRect(x, y, cardWidth, cardHeight, 1.5, 1.5, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.setTextColor(...COLOR_MUTED_TEXT);
    doc.text(card.label, x + 3, y + 4);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(...COLOR_NAVY);
    doc.text(card.value, x + 3, y + 9.2);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.5);
    doc.setTextColor(...COLOR_SLATE_TEXT);
    doc.text(fitSingleLineText(doc, card.sub, cardWidth - 6), x + 3, y + 12.2);
  });

  return y + cardHeight + 4;
}

function drawSignatureAndLegendBlock(params: {
  doc: jsPDF;
  y: number;
  includeMatrixLegend: boolean;
  addNewPage: () => number;
}): void {
  const { doc, includeMatrixLegend, addNewPage } = params;
  let y = params.y;
  const requiredHeight = includeMatrixLegend ? 31 : 23;

  if (y + requiredHeight > MAX_Y_MM) {
    y = addNewPage();
  }

  if (includeMatrixLegend) {
    doc.setFillColor(...COLOR_ZEBRA_BG);
    doc.setDrawColor(...COLOR_BORDER);
    doc.setLineWidth(0.2);
    doc.rect(MARGIN_X_MM, y, CONTENT_WIDTH_MM, 7, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.setTextColor(...COLOR_SLATE_TEXT);
    doc.text(
      'Status Legend:   P = Present   |   A = Absent   |   O = Open Session   |   - = Not Eligible / Not Targeted   |   ? = Unknown',
      MARGIN_X_MM + 3,
      y + 4.5
    );
    y += 10;
  }

  const boxWidth = 78;
  const leftX = MARGIN_X_MM;
  const rightX = PAGE_WIDTH_MM - MARGIN_X_MM - boxWidth;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(...COLOR_SLATE_TEXT);
  doc.text('Prepared By:', leftX, y + 3);
  doc.text('Verified By:', rightX, y + 3);

  doc.setDrawColor(...COLOR_MUTED_TEXT);
  doc.setLineWidth(0.25);
  doc.line(leftX, y + 15, leftX + boxWidth, y + 15);
  doc.line(rightX, y + 15, rightX + boxWidth, y + 15);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.setTextColor(...COLOR_MUTED_TEXT);
  doc.text('Name, Position & Date', leftX, y + 19);
  doc.text('Head of Department / Management & Date', rightX, y + 19);
}

function renderMatrixMode(params: {
  doc: jsPDF;
  reportData: AuthorizedAttendanceReportPayload;
  matrix: AttendanceMatrixResult;
  filterSummary: string;
}): void {
  const { doc, reportData, matrix, filterSummary } = params;
  const { columns, rows } = matrix;

  const eventChunks: Array<{ columns: MatrixEventColumn[]; startIndex: number; isLastChunk: boolean }> =
    [];
  if (columns.length === 0) {
    eventChunks.push({ columns: [], startIndex: 0, isLastChunk: true });
  } else {
    for (let index = 0; index < columns.length; index += MAX_EVENTS_PER_PAGE) {
      const slice = columns.slice(index, index + MAX_EVENTS_PER_PAGE);
      eventChunks.push({
        columns: slice,
        startIndex: index,
        isLastChunk: index + MAX_EVENTS_PER_PAGE >= columns.length
      });
    }
  }

  const colNoW = 10;
  const colIdW = 20;
  const colNameW = 54;
  const colDeptW = 30;
  const fixedLeftW = colNoW + colIdW + colNameW + colDeptW; // 114mm
  const colPresentW = 14;
  const colSessionsW = 14;
  const colPctW = 16;
  const summaryRightW = colPresentW + colSessionsW + colPctW; // 44mm
  const tableHeaderH = 14;
  const rowH = 6.6;

  let isFirstPage = true;
  let lastY = MARGIN_TOP_MM;

  for (let chunkIdx = 0; chunkIdx < eventChunks.length; chunkIdx++) {
    const chunk = eventChunks[chunkIdx];
    const showSummaryCols = chunk.isLastChunk;
    const availableEventW = CONTENT_WIDTH_MM - fixedLeftW - (showSummaryCols ? summaryRightW : 0);
    const eventColW =
      chunk.columns.length > 0 ? availableEventW / chunk.columns.length : availableEventW;

    const sectionLabel =
      eventChunks.length > 1
        ? `Session Section ${chunkIdx + 1} of ${eventChunks.length} (Sessions ${chunk.startIndex + 1} - ${chunk.startIndex + chunk.columns.length})`
        : undefined;

    const startChunkPage = (includeKpis: boolean): number => {
      if (!isFirstPage) {
        doc.addPage();
      }
      isFirstPage = false;
      let y = drawPageHeader({
        doc,
        reportData,
        mode: 'MATRIX',
        filterSummary,
        sectionLabel
      });
      if (includeKpis) {
        y = drawKpiStrip(doc, y, matrix);
      }
      return y;
    };

    const drawMatrixTableHeader = (y: number): number => {
      doc.setFillColor(...COLOR_HEADER_BG);
      doc.setDrawColor(...COLOR_BORDER);
      doc.setLineWidth(0.25);
      doc.rect(MARGIN_X_MM, y, CONTENT_WIDTH_MM, tableHeaderH, 'FD');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7);
      doc.setTextColor(...COLOR_NAVY);

      let x = MARGIN_X_MM;
      const drawFixedHeader = (label: string, width: number, align: 'left' | 'center' = 'left') => {
        doc.rect(x, y, width, tableHeaderH, 'S');
        const textX = align === 'center' ? x + width / 2 : x + 2;
        doc.text(label, textX, y + 8, { align });
        x += width;
      };

      drawFixedHeader('NO.', colNoW, 'center');
      drawFixedHeader('STAFF ID', colIdW, 'left');
      drawFixedHeader('STAFF NAME', colNameW, 'left');
      drawFixedHeader('DEPARTMENT', colDeptW, 'left');

      if (chunk.columns.length === 0) {
        doc.rect(x, y, availableEventW, tableHeaderH, 'S');
        doc.setTextColor(...COLOR_MUTED_TEXT);
        doc.text('NO SESSIONS IN SCOPE', x + availableEventW / 2, y + 8, { align: 'center' });
        x += availableEventW;
      } else {
        for (const col of chunk.columns) {
          doc.rect(x, y, eventColW, tableHeaderH, 'S');
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(6.2);
          doc.setTextColor(...COLOR_NAVY);
          const dateText = fitSingleLineText(
            doc,
            normalizePdfText(col.columnHeaderDateLabel || col.shortDateLabel || '-'),
            eventColW - 2
          );
          doc.text(dateText, x + eventColW / 2, y + 4.3, { align: 'center' });

          doc.setFont('helvetica', 'normal');
          doc.setFontSize(5.8);
          doc.setTextColor(...COLOR_SLATE_TEXT);
          const wrappedName = doc.splitTextToSize(
            normalizePdfText(col.event.name),
            Math.max(eventColW - 2.5, 10)
          );
          const line1 = wrappedName[0] || '';
          const line2 = wrappedName[1] ? fitSingleLineText(doc, wrappedName[1], eventColW - 2.5) : '';
          doc.text(line1, x + eventColW / 2, y + 8.3, { align: 'center' });
          if (line2) {
            doc.text(line2, x + eventColW / 2, y + 11.6, { align: 'center' });
          }
          x += eventColW;
        }
      }

      if (showSummaryCols) {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(6.5);
        doc.setTextColor(...COLOR_NAVY);
        drawFixedHeader('PRESENT', colPresentW, 'center');
        drawFixedHeader('SESSIONS', colSessionsW, 'center');
        drawFixedHeader('%', colPctW, 'center');
      }

      return y + tableHeaderH;
    };

    let y = startChunkPage(chunkIdx === 0);
    y = drawMatrixTableHeader(y);

    if (rows.length === 0) {
      doc.setFillColor(...COLOR_WHITE);
      doc.setDrawColor(...COLOR_BORDER);
      doc.rect(MARGIN_X_MM, y, CONTENT_WIDTH_MM, 12, 'FD');
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(8.5);
      doc.setTextColor(...COLOR_MUTED_TEXT);
      doc.text(
        'No staff records match the current filters and report scope.',
        MARGIN_X_MM + CONTENT_WIDTH_MM / 2,
        y + 7.5,
        { align: 'center' }
      );
      lastY = y + 15;
      continue;
    }

    rows.forEach((row: MatrixStaffRow, rowIndex: number) => {
      if (y + rowH > MAX_Y_MM) {
        y = startChunkPage(false);
        y = drawMatrixTableHeader(y);
      }

      const bgColor = rowIndex % 2 === 1 ? COLOR_ZEBRA_BG : COLOR_WHITE;
      doc.setFillColor(...bgColor);
      doc.setDrawColor(...COLOR_BORDER);
      doc.setLineWidth(0.2);
      doc.rect(MARGIN_X_MM, y, CONTENT_WIDTH_MM, rowH, 'FD');

      let x = MARGIN_X_MM;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7);
      doc.setTextColor(...COLOR_MUTED_TEXT);
      doc.rect(x, y, colNoW, rowH, 'S');
      doc.text(`${rowIndex + 1}`, x + colNoW / 2, y + 4.4, { align: 'center' });
      x += colNoW;

      doc.setFont('courier', 'bold');
      doc.setFontSize(6.8);
      doc.setTextColor(...COLOR_NAVY);
      doc.rect(x, y, colIdW, rowH, 'S');
      doc.text(fitSingleLineText(doc, row.staff.id, colIdW - 2.5), x + 1.5, y + 4.4);
      x += colIdW;

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7);
      doc.setTextColor(...COLOR_NAVY);
      doc.rect(x, y, colNameW, rowH, 'S');
      doc.text(fitSingleLineText(doc, row.staff.name, colNameW - 3), x + 1.8, y + 4.4);
      x += colNameW;

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.8);
      doc.setTextColor(...COLOR_SLATE_TEXT);
      doc.rect(x, y, colDeptW, rowH, 'S');
      doc.text(fitSingleLineText(doc, row.staff.department, colDeptW - 3), x + 1.8, y + 4.4);
      x += colDeptW;

      if (chunk.columns.length === 0) {
        doc.rect(x, y, availableEventW, rowH, 'S');
        x += availableEventW;
      } else {
        for (let cIdx = 0; cIdx < chunk.columns.length; cIdx++) {
          const cell = row.cells[chunk.startIndex + cIdx];
          const style = formatCellStyle(cell?.status || 'UNKNOWN');
          doc.setFillColor(...style.fill);
          doc.rect(x, y, eventColW, rowH, 'FD');
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(7);
          doc.setTextColor(...style.text);
          doc.text(style.label, x + eventColW / 2, y + 4.4, { align: 'center' });
          x += eventColW;
        }
      }

      if (showSummaryCols) {
        doc.setFillColor(...bgColor);
        doc.rect(x, y, colPresentW, rowH, 'FD');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7);
        doc.setTextColor(4, 120, 87);
        doc.text(`${row.totalPresent}`, x + colPresentW / 2, y + 4.4, { align: 'center' });
        x += colPresentW;

        doc.setFillColor(...bgColor);
        doc.rect(x, y, colSessionsW, rowH, 'FD');
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7);
        doc.setTextColor(...COLOR_SLATE_TEXT);
        doc.text(`${row.totalEligibleSessions}`, x + colSessionsW / 2, y + 4.4, {
          align: 'center'
        });
        x += colSessionsW;

        const pctText =
          row.attendancePercentage === null ? '-' : `${row.attendancePercentage}%`;
        doc.setFillColor(...bgColor);
        doc.rect(x, y, colPctW, rowH, 'FD');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7);
        if (row.attendancePercentage === null) {
          doc.setTextColor(...COLOR_MUTED_TEXT);
        } else if (row.attendancePercentage >= 80) {
          doc.setTextColor(4, 120, 87);
        } else if (row.attendancePercentage >= 50) {
          doc.setTextColor(180, 83, 9);
        } else {
          doc.setTextColor(190, 18, 60);
        }
        doc.text(pctText, x + colPctW / 2, y + 4.4, { align: 'center' });
      }

      y += rowH;
    });

    lastY = y + 4;
  }

  drawSignatureAndLegendBlock({
    doc,
    y: lastY,
    includeMatrixLegend: true,
    addNewPage: () => {
      doc.addPage();
      return drawPageHeader({
        doc,
        reportData,
        mode: 'MATRIX',
        filterSummary
      });
    }
  });
}

function renderDepartmentMode(params: {
  doc: jsPDF;
  reportData: AuthorizedAttendanceReportPayload;
  matrix: AttendanceMatrixResult;
  filterSummary: string;
}): void {
  const { doc, reportData, matrix, filterSummary } = params;

  const startNewPage = (sectionLabel?: string): number => {
    doc.addPage();
    return drawPageHeader({
      doc,
      reportData,
      mode: 'DEPARTMENT',
      filterSummary,
      sectionLabel
    });
  };

  let y = drawPageHeader({
    doc,
    reportData,
    mode: 'DEPARTMENT',
    filterSummary,
    sectionLabel: 'Section 1: Attendance Comparison Summary by Department'
  });
  y = drawKpiStrip(doc, y, matrix);

  // Department Comparison Table
  const summaryCols = [
    { label: 'NO.', width: 12, align: 'center' as const },
    { label: 'DEPARTMENT', width: 95, align: 'left' as const },
    { label: 'STAFF', width: 24, align: 'center' as const },
    { label: 'PRESENT', width: 28, align: 'center' as const },
    { label: 'ABSENT', width: 28, align: 'center' as const },
    { label: 'OPEN', width: 28, align: 'center' as const },
    { label: 'ELIGIBLE', width: 28, align: 'center' as const },
    { label: 'RATE', width: 30, align: 'center' as const }
  ];

  const drawSummaryHeader = (cursorY: number): number => {
    doc.setFillColor(...COLOR_HEADER_BG);
    doc.setDrawColor(...COLOR_BORDER);
    doc.setLineWidth(0.25);
    doc.rect(MARGIN_X_MM, cursorY, CONTENT_WIDTH_MM, 8, 'FD');

    let x = MARGIN_X_MM;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.setTextColor(...COLOR_NAVY);
    for (const col of summaryCols) {
      doc.rect(x, cursorY, col.width, 8, 'S');
      const textX = col.align === 'center' ? x + col.width / 2 : x + 2.5;
      doc.text(col.label, textX, cursorY + 5.2, { align: col.align });
      x += col.width;
    }
    return cursorY + 8;
  };

  y = drawSummaryHeader(y);

  if (matrix.summary.departments.length === 0) {
    doc.setFillColor(...COLOR_WHITE);
    doc.setDrawColor(...COLOR_BORDER);
    doc.rect(MARGIN_X_MM, y, CONTENT_WIDTH_MM, 12, 'FD');
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8.5);
    doc.setTextColor(...COLOR_MUTED_TEXT);
    doc.text(
      'No department data matches the report filters.',
      MARGIN_X_MM + CONTENT_WIDTH_MM / 2,
      y + 7.5,
      { align: 'center' }
    );
    y += 16;
  } else {
    const rowH = 7;
    matrix.summary.departments.forEach((dept, index) => {
      if (y + rowH > MAX_Y_MM) {
        y = startNewPage('Section 1: Attendance Comparison Summary by Department (Continued)');
        y = drawSummaryHeader(y);
      }

      const bgColor = index % 2 === 1 ? COLOR_ZEBRA_BG : COLOR_WHITE;
      doc.setFillColor(...bgColor);
      doc.setDrawColor(...COLOR_BORDER);
      doc.setLineWidth(0.2);
      doc.rect(MARGIN_X_MM, y, CONTENT_WIDTH_MM, rowH, 'FD');

      const values = [
        `${index + 1}`,
        dept.department,
        `${dept.staffCount}`,
        `${dept.totalPresent}`,
        `${dept.totalAbsent}`,
        `${dept.totalOpenEmpty}`,
        `${dept.totalEligibleSessions}`,
        dept.attendancePercentage === null ? '-' : `${dept.attendancePercentage}%`
      ];

      let x = MARGIN_X_MM;
      summaryCols.forEach((col, colIndex) => {
        doc.rect(x, y, col.width, rowH, 'S');
        const textX = col.align === 'center' ? x + col.width / 2 : x + 2.5;
        doc.setFont('helvetica', colIndex === 1 || colIndex === 7 ? 'bold' : 'normal');
        doc.setFontSize(7.5);
        if (colIndex === 3) {
          doc.setTextColor(4, 120, 87);
        } else if (colIndex === 4 && dept.totalAbsent > 0) {
          doc.setTextColor(190, 18, 60);
        } else if (colIndex === 7 && dept.attendancePercentage !== null) {
          if (dept.attendancePercentage >= 80) doc.setTextColor(4, 120, 87);
          else if (dept.attendancePercentage >= 50) doc.setTextColor(180, 83, 9);
          else doc.setTextColor(190, 18, 60);
        } else {
          doc.setTextColor(...COLOR_NAVY);
        }
        doc.text(fitSingleLineText(doc, values[colIndex], col.width - 4), textX, y + 4.7, {
          align: col.align
        });
        x += col.width;
      });
      y += rowH;
    });
    y += 6;
  }

  // Per-Department Staff Breakdown
  const staffCols = [
    { label: 'NO.', width: 12, align: 'center' as const },
    { label: 'STAFF ID', width: 24, align: 'left' as const },
    { label: 'STAFF NAME', width: 82, align: 'left' as const },
    { label: 'POSITION', width: 65, align: 'left' as const },
    { label: 'PRESENT', width: 22, align: 'center' as const },
    { label: 'ABSENT', width: 24, align: 'center' as const },
    { label: 'ELIGIBLE', width: 22, align: 'center' as const },
    { label: 'RATE', width: 22, align: 'center' as const }
  ];

  const drawStaffTableHeader = (cursorY: number): number => {
    doc.setFillColor(...COLOR_HEADER_BG);
    doc.setDrawColor(...COLOR_BORDER);
    doc.setLineWidth(0.25);
    doc.rect(MARGIN_X_MM, cursorY, CONTENT_WIDTH_MM, 7.5, 'FD');

    let x = MARGIN_X_MM;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.8);
    doc.setTextColor(...COLOR_NAVY);
    for (const col of staffCols) {
      doc.rect(x, cursorY, col.width, 7.5, 'S');
      const textX = col.align === 'center' ? x + col.width / 2 : x + 2;
      doc.text(col.label, textX, cursorY + 4.8, { align: col.align });
      x += col.width;
    }
    return cursorY + 7.5;
  };

  for (const dept of matrix.summary.departments) {
    const deptRows = matrix.rows.filter(
      (row) => (row.staff.department || 'Not Specified') === dept.department
    );
    if (deptRows.length === 0) continue;

    if (y + 22 > MAX_Y_MM) {
      y = startNewPage(`Section 2: Staff Breakdown - ${dept.department}`);
    }

    // Department Sub-Banner
    doc.setFillColor(226, 232, 240);
    doc.setDrawColor(...COLOR_BORDER);
    doc.rect(MARGIN_X_MM, y, CONTENT_WIDTH_MM, 7, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(...COLOR_NAVY);
    const deptTitle = normalizePdfText(
      `Department: ${dept.department} (${dept.staffCount} staff)`
    );
    doc.text(fitSingleLineText(doc, deptTitle, 190), MARGIN_X_MM + 3, y + 4.7);
    const deptStats = normalizePdfText(
      `Present: ${dept.totalPresent}/${dept.totalEligibleSessions} (${dept.attendancePercentage === null ? '-' : `${dept.attendancePercentage}%`})`
    );
    doc.text(deptStats, PAGE_WIDTH_MM - MARGIN_X_MM - 3, y + 4.7, { align: 'right' });
    y += 7;

    y = drawStaffTableHeader(y);

    const rowH = 6.5;
    deptRows.forEach((row, index) => {
      if (y + rowH > MAX_Y_MM) {
        y = startNewPage(`Section 2: Staff Breakdown - ${dept.department} (Continued)`);
        y = drawStaffTableHeader(y);
      }

      const bgColor = index % 2 === 1 ? COLOR_ZEBRA_BG : COLOR_WHITE;
      doc.setFillColor(...bgColor);
      doc.setDrawColor(...COLOR_BORDER);
      doc.setLineWidth(0.2);
      doc.rect(MARGIN_X_MM, y, CONTENT_WIDTH_MM, rowH, 'FD');

      const values = [
        `${index + 1}`,
        row.staff.id,
        row.staff.name,
        row.staff.position || '-',
        `${row.totalPresent}`,
        `${row.totalAbsent}`,
        `${row.totalEligibleSessions}`,
        row.attendancePercentage === null ? '-' : `${row.attendancePercentage}%`
      ];

      let x = MARGIN_X_MM;
      staffCols.forEach((col, colIndex) => {
        doc.rect(x, y, col.width, rowH, 'S');
        const textX = col.align === 'center' ? x + col.width / 2 : x + 2;
        doc.setFont(
          colIndex === 1 ? 'courier' : 'helvetica',
          colIndex === 1 || colIndex === 2 || colIndex === 7 ? 'bold' : 'normal'
        );
        doc.setFontSize(7);
        if (colIndex === 4) doc.setTextColor(4, 120, 87);
        else if (colIndex === 5 && row.totalAbsent > 0) doc.setTextColor(190, 18, 60);
        else doc.setTextColor(...COLOR_NAVY);
        doc.text(fitSingleLineText(doc, values[colIndex], col.width - 3), textX, y + 4.4, {
          align: col.align
        });
        x += col.width;
      });
      y += rowH;
    });

    y += 5;
  }

  drawSignatureAndLegendBlock({
    doc,
    y,
    includeMatrixLegend: false,
    addNewPage: () => startNewPage('Report Verification')
  });
}

function stampPageFooters(doc: jsPDF, reportData: AuthorizedAttendanceReportPayload): number {
  const totalPages = doc.getNumberOfPages();
  const { metadata } = reportData;

  for (let pageNumber = 1; pageNumber <= totalPages; pageNumber++) {
    doc.setPage(pageNumber);
    const footerY = PAGE_HEIGHT_MM - 6;

    doc.setDrawColor(...COLOR_BORDER);
    doc.setLineWidth(0.2);
    doc.line(MARGIN_X_MM, footerY - 3.5, PAGE_WIDTH_MM - MARGIN_X_MM, footerY - 3.5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.8);
    doc.setTextColor(...COLOR_MUTED_TEXT);
    doc.text(
      'Official StaffAttend Document - Standalone report (readable without sign-in)',
      MARGIN_X_MM,
      footerY
    );
    doc.text(
      normalizePdfText(`${metadata.institutionCode} - ${metadata.reportScope}`),
      PAGE_WIDTH_MM / 2,
      footerY,
      { align: 'center' }
    );
    doc.text(`Page ${pageNumber} / ${totalPages}`, PAGE_WIDTH_MM - MARGIN_X_MM, footerY, {
      align: 'right'
    });
  }

  return totalPages;
}

export function generateAttendanceReportPdf(
  options: AttendanceReportPdfOptions
): AttendanceReportPdfResult {
  const { reportData, mode, filters = {}, categoryLabel, activityLabel, download = true, compress = true } = options;
  const { metadata, staff, events, attendanceRecords } = reportData;
  const timezone = resolveValidTimezone(metadata.timezone);

  const effectiveFilters: MatrixFilterOptions = {
    department: filters.department || metadata.requestedDepartment || 'ALL',
    eventId: filters.eventId || metadata.requestedEventId || 'ALL',
    startDate: filters.startDate ?? metadata.startDate ?? '',
    endDate: filters.endDate ?? metadata.endDate ?? '',
    searchTerm: filters.searchTerm || '',
    isCustomDateRange:
      filters.isCustomDateRange ?? Boolean(metadata.startDate || metadata.endDate),
    hideIneligibleStaff: filters.hideIneligibleStaff ?? false
  };

  const matrix = buildAttendanceMatrix({
    staffList: staff,
    events,
    attendanceRecords,
    timezone,
    filters: effectiveFilters
  });

  const deptFilterLabel =
    effectiveFilters.department === 'ALL'
      ? metadata.scopeType === 'DEPARTMENT' && metadata.authorizedDepartments?.length
        ? metadata.authorizedDepartments.join(', ')
        : 'All Departments'
      : effectiveFilters.department;

  const selectedEvent =
    effectiveFilters.eventId !== 'ALL'
      ? events.find((item) => item.id === effectiveFilters.eventId)
      : null;
  const eventFilterLabel = selectedEvent ? selectedEvent.name : 'All Sessions';

  const dateFilterLabel =
    effectiveFilters.startDate || effectiveFilters.endDate
      ? `${effectiveFilters.startDate ? formatShortDisplayDate(effectiveFilters.startDate) : 'Start'} - ${effectiveFilters.endDate ? formatShortDisplayDate(effectiveFilters.endDate) : 'Present'}`
      : 'All Dates';

  const categorySummary = categoryLabel ? ` | Type: ${categoryLabel}` : '';
  const activitySummary = activityLabel ? ` | Activity: ${activityLabel}` : '';
  const filterSummary = `Department: ${deptFilterLabel}${categorySummary}${activitySummary} | Session: ${eventFilterLabel} | Range: ${dateFilterLabel}`;

  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
    compress
  });

  doc.setProperties({
    title: normalizePdfText(
      `Attendance Report - ${metadata.institutionName} (${mode === 'DEPARTMENT' ? 'Department Summary' : 'Attendance Matrix'})`
    ),
    subject: normalizePdfText(`Staff attendance report for ${metadata.institutionCode}`),
    creator: 'StaffAttend'
  });

  if (mode === 'DEPARTMENT') {
    renderDepartmentMode({ doc, reportData, matrix, filterSummary });
  } else {
    renderMatrixMode({ doc, reportData, matrix, filterSummary });
  }

  const totalPages = stampPageFooters(doc, reportData);
  const filename = buildAttendanceReportPdfFilename({
    institutionCode: metadata.institutionCode,
    institutionId: metadata.institutionId,
    mode,
    department: effectiveFilters.department,
    startDate: effectiveFilters.startDate || null,
    endDate: effectiveFilters.endDate || null,
    generatedAt: metadata.generatedAt
  });

  if (download) {
    doc.save(filename);
    return {
      filename,
      totalPages,
      totalStaff: matrix.summary.totalStaff,
      totalEvents: matrix.summary.totalEvents
    };
  }

  return {
    filename,
    totalPages,
    totalStaff: matrix.summary.totalStaff,
    totalEvents: matrix.summary.totalEvents,
    buffer: doc.output('arraybuffer')
  };
}
