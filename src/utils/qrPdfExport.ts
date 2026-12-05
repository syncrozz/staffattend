import { jsPDF } from 'jspdf';
import QRCode from 'qrcode';
import type { Staff } from '../types.ts';
import { formatDisplayName } from './staffUtils.ts';

export const A4_QR_CARD_LAYOUT = {
  pageWidthMm: 210,
  pageHeightMm: 297,
  cardWidthMm: 54,
  cardHeightMm: 85.6,
  columns: 3,
  rows: 3,
  cardsPerPage: 9,
  gapXMm: 5,
  gapYMm: 4.5,
  marginLeftMm: 19,
  marginTopMm: 18
} as const;

export interface QrPdfPaginationOptions {
  department: string;
  activeOnly?: boolean;
  separatePagesByDepartment?: boolean;
}

export interface QrPdfPagePlan {
  pageNumber: number;
  totalPages: number;
  departmentLabel: string;
  items: Staff[];
}

export interface QrPdfPlan {
  pages: QrPdfPagePlan[];
  totalCards: number;
  totalPages: number;
  departmentCount: number;
}

export interface QrCardBox {
  x: number;
  y: number;
  col: number;
  row: number;
  width: number;
  height: number;
}

function normalizeDepartmentLabel(department?: string): string {
  const trimmed = (department || '').trim();
  return trimmed || 'No Department';
}

export function computeQrA4CardPosition(indexOnPage: number): QrCardBox {
  const {
    columns,
    cardWidthMm,
    cardHeightMm,
    gapXMm,
    gapYMm,
    marginLeftMm,
    marginTopMm
  } = A4_QR_CARD_LAYOUT;

  const col = indexOnPage % columns;
  const row = Math.floor(indexOnPage / columns);

  return {
    x: marginLeftMm + col * (cardWidthMm + gapXMm),
    y: marginTopMm + row * (cardHeightMm + gapYMm),
    col,
    row,
    width: cardWidthMm,
    height: cardHeightMm
  };
}

export function paginateQrCardsForA4(
  staffList: Staff[],
  options: QrPdfPaginationOptions
): QrPdfPlan {
  const {
    department,
    activeOnly = true,
    separatePagesByDepartment = true
  } = options;

  const eligible = staffList.filter((staff) => {
    if (activeOnly && staff.status !== 'ACTIVE') return false;
    if (department !== 'ALL' && normalizeDepartmentLabel(staff.department) !== department) {
      return false;
    }
    return true;
  });

  if (eligible.length === 0) {
    return {
      pages: [],
      totalCards: 0,
      totalPages: 0,
      departmentCount: 0
    };
  }

  const grouped = new Map<string, Staff[]>();
  eligible.forEach((staff) => {
    const dept = normalizeDepartmentLabel(staff.department);
    const list = grouped.get(dept) || [];
    list.push(staff);
    grouped.set(dept, list);
  });

  const sortedDepartments = Array.from(grouped.keys()).sort((a, b) => a.localeCompare(b));
  sortedDepartments.forEach((dept) => {
    grouped.get(dept)!.sort((a, b) => a.id.localeCompare(b.id));
  });

  const rawPages: Array<{ departmentLabel: string; items: Staff[] }> = [];
  const { cardsPerPage } = A4_QR_CARD_LAYOUT;

  if (department === 'ALL' && !separatePagesByDepartment) {
    const combined = sortedDepartments.flatMap((dept) => grouped.get(dept)!);
    for (let i = 0; i < combined.length; i += cardsPerPage) {
      rawPages.push({
        departmentLabel: 'All Departments',
        items: combined.slice(i, i + cardsPerPage)
      });
    }
  } else {
    sortedDepartments.forEach((dept) => {
      const deptStaff = grouped.get(dept)!;
      for (let i = 0; i < deptStaff.length; i += cardsPerPage) {
        rawPages.push({
          departmentLabel: dept,
          items: deptStaff.slice(i, i + cardsPerPage)
        });
      }
    });
  }

  const totalPages = rawPages.length;
  return {
    pages: rawPages.map((page, idx) => ({
      pageNumber: idx + 1,
      totalPages,
      departmentLabel: page.departmentLabel,
      items: page.items
    })),
    totalCards: eligible.length,
    totalPages,
    departmentCount: sortedDepartments.length
  };
}

export function buildDepartmentQrPdfFilename(institutionId: string, department: string): string {
  const safeInst = (institutionId || 'institution')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'institution';
  const safeDept = (department === 'ALL' ? 'all_departments' : department)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'department';

  return `qr_cards_${safeInst}_${safeDept}.pdf`;
}

export interface ExportQrPdfParams {
  staffList: Staff[];
  institutionId: string;
  qrPrefix?: string;
  department: string;
  activeOnly?: boolean;
  separatePagesByDepartment?: boolean;
  download?: boolean;
}

export interface ExportQrPdfResult {
  filename: string;
  totalCards: number;
  totalPages: number;
  buffer?: ArrayBuffer;
}

export async function exportDepartmentQrCardsPdf(
  params: ExportQrPdfParams
): Promise<ExportQrPdfResult> {
  const {
    staffList,
    institutionId,
    qrPrefix = 'STAFF',
    department,
    activeOnly = true,
    separatePagesByDepartment = true,
    download = true
  } = params;

  const cleanPrefix = (qrPrefix || 'STAFF').trim().toUpperCase() || 'STAFF';
  const plan = paginateQrCardsForA4(staffList, {
    department,
    activeOnly,
    separatePagesByDepartment
  });

  if (plan.totalCards === 0) {
    throw new Error('No matching staff found to export to PDF.');
  }

  // Pre-render all QR PNG data URLs concurrently
  const uniqueItems = plan.pages.flatMap((page) => page.items);
  const qrEntries = await Promise.all(
    uniqueItems.map(async (staff) => {
      const qrValue = `${cleanPrefix}|${staff.id}`;
      const dataUrl = await QRCode.toDataURL(qrValue, {
        errorCorrectionLevel: 'H',
        margin: 1,
        width: 320,
        color: {
          dark: '#0f172a',
          light: '#ffffff'
        }
      });
      return [staff.id, { qrValue, dataUrl }] as const;
    })
  );
  const qrMap = new Map(qrEntries);

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true
  });

  const {
    pageWidthMm,
    marginLeftMm
  } = A4_QR_CARD_LAYOUT;

  plan.pages.forEach((page, pageIdx) => {
    if (pageIdx > 0) {
      doc.addPage('a4', 'portrait');
    }

    // Compact A4 page header
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    doc.text('STAFFATTEND · STAFF ATTENDANCE QR CARDS', marginLeftMm, 10);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(71, 85, 105);
    doc.text(
      `Department: ${page.departmentLabel} (${page.items.length} ${page.items.length === 1 ? 'card' : 'cards'})`,
      marginLeftMm,
      14.2
    );

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(79, 70, 229);
    doc.text(
      `Page ${page.pageNumber} / ${page.totalPages}`,
      pageWidthMm - marginLeftMm,
      10,
      { align: 'right' }
    );

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      'Card Size: 54mm × 85.6mm (Compact A4 3×3)',
      pageWidthMm - marginLeftMm,
      14.2,
      { align: 'right' }
    );

    // Subtle header divider line
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.2);
    doc.line(marginLeftMm, 15.8, pageWidthMm - marginLeftMm, 15.8);

    // Draw up to 9 densely packed cards (3x3)
    page.items.forEach((staff, itemIdx) => {
      const box = computeQrA4CardPosition(itemIdx);
      const qrEntry = qrMap.get(staff.id)!;
      const centerX = box.x + box.width / 2;
      const contentWidth = box.width - 7; // 3.5mm inner horizontal padding

      // Card background & cut outline
      doc.setFillColor(255, 255, 255);
      doc.setDrawColor(100, 116, 139);
      doc.setLineWidth(0.28);
      doc.roundedRect(box.x, box.y, box.width, box.height, 2.5, 2.5, 'FD');

      // Card top micro label
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6);
      doc.setTextColor(79, 70, 229);
      doc.text('STAFFATTEND · ATTENDANCE QR', centerX, box.y + 5.2, { align: 'center' });

      // QR image frame
      const qrSize = 33;
      const qrX = centerX - qrSize / 2;
      const qrY = box.y + 7.5;
      doc.setDrawColor(226, 232, 240);
      doc.setLineWidth(0.2);
      doc.roundedRect(qrX - 1.2, qrY - 1.2, qrSize + 2.4, qrSize + 2.4, 1.5, 1.5, 'S');
      doc.addImage(qrEntry.dataUrl, 'PNG', qrX, qrY, qrSize, qrSize);

      // QR Value ID
      let cursorY = qrY + qrSize + 5.4;
      doc.setFont('courier', 'bold');
      doc.setFontSize(7.8);
      doc.setTextColor(67, 56, 202);
      doc.text(qrEntry.qrValue, centerX, cursorY, { align: 'center', maxWidth: contentWidth });

      // Staff Display Name (wrapped up to 3 lines)
      cursorY += 4.6;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.8);
      doc.setTextColor(15, 23, 42);
      const displayName = formatDisplayName(staff.name);
      const nameLines = (doc.splitTextToSize(displayName, contentWidth) as string[]).slice(0, 3);
      doc.text(nameLines, centerX, cursorY, { align: 'center', lineHeightFactor: 1.15 });
      cursorY += nameLines.length * 3.55;

      // Staff Position (wrapped up to 2 lines)
      const positionText = (staff.position || 'Staff').trim();
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.1);
      doc.setTextColor(71, 85, 105);
      const positionLines = (doc.splitTextToSize(positionText, contentWidth) as string[]).slice(0, 2);
      doc.text(positionLines, centerX, cursorY + 0.6, { align: 'center', lineHeightFactor: 1.15 });
      cursorY += positionLines.length * 3.0 + 1.1;

      // Staff Department (wrapped up to 2 lines, clamped inside card bottom)
      const deptText = normalizeDepartmentLabel(staff.department);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.6);
      doc.setTextColor(100, 116, 139);
      const deptLines = (doc.splitTextToSize(deptText, contentWidth) as string[]).slice(0, 2);
      const maxDeptY = box.y + box.height - (deptLines.length > 1 ? 6.5 : 3.8);
      const deptY = Math.min(cursorY + 0.4, maxDeptY);
      doc.text(deptLines, centerX, deptY, { align: 'center', lineHeightFactor: 1.12 });
    });
  });

  const filename = buildDepartmentQrPdfFilename(institutionId, department);
  if (download) {
    doc.save(filename);
    return {
      filename,
      totalCards: plan.totalCards,
      totalPages: plan.totalPages
    };
  }

  return {
    filename,
    totalCards: plan.totalCards,
    totalPages: plan.totalPages,
    buffer: doc.output('arraybuffer')
  };
}
