import * as XLSX from 'xlsx';
import { formatPhoneClean, normalizePhoneForSearch } from '../core/customerUtils.ts';
import type { Party } from '../core/types.ts';

export interface CustomerExportRow {
  name: string;
  phone: string;
  taxNumber: string;
  salesCount: number;
  totalSalesOMR: string;
  availableRewardsOMR: string;
  activeGiftCardsBalanceOMR: string;
  balanceOMR?: string;
}

export interface ParsedCustomerImportRow {
  rowNumber: number;
  name: string;
  phone: string;
  normalizedPhone: string;
  taxNumber?: string;
}

export interface CustomerImportRowError {
  rowNumber: number;
  message: string;
}

export interface ParseCustomersExcelResult {
  sheetName: string;
  validRows: ParsedCustomerImportRow[];
  errors: CustomerImportRowError[];
}

export interface ImportCustomerPayload {
  name: string;
  phone: string;
  taxNumber?: string;
}

export interface ImportCustomersResult {
  createdCount: number;
  updatedCount: number;
  skippedCount: number;
}

const NAME_HEADERS = [
  'اسم العميل',
  'الاسم',
  'عميل',
  'العميل',
  'customer name',
  'customer',
  'name',
  'full name',
];

const PHONE_HEADERS = [
  'رقم الهاتف',
  'الهاتف',
  'هاتف',
  'رقم الجوال',
  'الجوال',
  'جوال',
  'رقم التليفون',
  'التليفون',
  'رقم التواصل',
  'التواصل',
  'phone',
  'phone number',
  'mobile',
  'tel',
  'telephone',
  'contact',
];

const TAX_HEADERS = [
  'الرقم الضريبي',
  'رقم ضريبي',
  'الضريبي',
  'ضريبي',
  'tax number',
  'tax id',
  'vat',
  'vat number',
  'trn',
  'tin',
];

function normalizeHeader(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ');
}

export function canonicalCustomerPhoneKey(phone: string): string {
  const digits = normalizePhoneForSearch(phone);
  if (!digits) return '';
  let stripped = digits.startsWith('00') ? digits.slice(2) : digits;
  for (const code of ['968', '971', '966', '974', '973', '965']) {
    if (stripped.startsWith(code) && stripped.length - code.length >= 8) {
      stripped = stripped.slice(code.length);
      break;
    }
  }
  return stripped.length >= 8 ? stripped : digits;
}

function findColumnIndex(headers: string[], candidates: string[]): number {
  const normCandidates = candidates.map(normalizeHeader);
  const exactIdx = headers.findIndex((h) => normCandidates.includes(h));
  if (exactIdx >= 0) return exactIdx;
  return headers.findIndex((h) => h && normCandidates.some((c) => h.includes(c)));
}

function cellToString(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return '';
    // Avoid ".0" or scientific notation for phone numbers stored as Excel numbers
    if (Number.isInteger(value)) return value.toFixed(0);
    return String(value);
  }
  return String(value).trim();
}

function makeDateTag(): string {
  return new Date().toISOString().slice(0, 10);
}

function sanitizeFilePart(value: string): string {
  return value.trim().replace(/[\\/:*?"<>|\s]+/g, '-').slice(0, 32) || 'customers';
}

function applySheetRtl(wb: XLSX.WorkBook): void {
  wb.Workbook = {
    ...(wb.Workbook ?? {}),
    Views: [{ RTL: true }],
  };
}

export function exportCustomersToExcel(
  rows: CustomerExportRow[],
  branchName: string,
): void {
  const headers = [
    'اسم العميل',
    'رقم الهاتف',
    'الرقم الضريبي',
    'عدد الفواتير',
    'إجمالي المشتريات',
    'المكافآت المتاحة',
    'رصيد بطاقات الإهداء',
  ];

  const aoa: (string | number)[][] = [
    headers,
    ...rows.map((r) => [
      r.name,
      r.phone,
      r.taxNumber,
      r.salesCount,
      Number(r.totalSalesOMR || '0'),
      Number(r.availableRewardsOMR || '0'),
      Number(r.activeGiftCardsBalanceOMR || '0'),
    ]),
  ];

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = [
    { wch: 28 },
    { wch: 18 },
    { wch: 18 },
    { wch: 14 },
    { wch: 18 },
    { wch: 18 },
    { wch: 20 },
  ];

  // Keep phone & tax number cells explicitly formatted as text
  for (let r = 1; r <= rows.length; r++) {
    const phoneAddr = XLSX.utils.encode_cell({ r, c: 1 });
    if (ws[phoneAddr]) {
      ws[phoneAddr].t = 's';
      ws[phoneAddr].z = '@';
    }
    const taxAddr = XLSX.utils.encode_cell({ r, c: 2 });
    if (ws[taxAddr]) {
      ws[taxAddr].t = 's';
      ws[taxAddr].z = '@';
    }
  }

  const wb = XLSX.utils.book_new();
  applySheetRtl(wb);
  XLSX.utils.book_append_sheet(wb, ws, 'العملاء');
  XLSX.writeFile(wb, `عملاء-${sanitizeFilePart(branchName)}-${makeDateTag()}.xlsx`);
}

export function downloadCustomersTemplateExcel(): void {
  const aoa: string[][] = [
    ['اسم العميل', 'رقم الهاتف', 'الرقم الضريبي'],
    ['أحمد سعيد البلوشي', '91234567', ''],
  ];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = [{ wch: 28 }, { wch: 18 }, { wch: 20 }];
  const phoneAddr = XLSX.utils.encode_cell({ r: 1, c: 1 });
  if (ws[phoneAddr]) {
    ws[phoneAddr].t = 's';
    ws[phoneAddr].z = '@';
  }
  const taxAddr = XLSX.utils.encode_cell({ r: 1, c: 2 });
  if (ws[taxAddr]) {
    ws[taxAddr].t = 's';
    ws[taxAddr].z = '@';
  }

  const wb = XLSX.utils.book_new();
  applySheetRtl(wb);
  XLSX.utils.book_append_sheet(wb, ws, 'العملاء');
  XLSX.writeFile(wb, 'نموذج-استيراد-العملاء.xlsx');
}

export function parseCustomersSheetMatrix(
  matrix: unknown[][],
  sheetName: string = 'Sheet1',
): ParseCustomersExcelResult {
  if (!matrix || matrix.length === 0) {
    return {
      sheetName,
      validRows: [],
      errors: [{ rowNumber: 1, message: 'الملف فارغ ولا يحتوي على بيانات.' }],
    };
  }

  // Find the header row within the first 10 non-empty rows
  let headerRowIdx = -1;
  let nameCol = -1;
  let phoneCol = -1;
  let taxCol = -1;

  for (let i = 0; i < Math.min(10, matrix.length); i++) {
    const row = Array.isArray(matrix[i]) ? matrix[i] : [];
    const normHeaders = row.map(normalizeHeader);
    const candidateName = findColumnIndex(normHeaders, NAME_HEADERS);
    const candidatePhone = findColumnIndex(normHeaders, PHONE_HEADERS);
    if (candidateName >= 0 && candidatePhone >= 0) {
      headerRowIdx = i;
      nameCol = candidateName;
      phoneCol = candidatePhone;
      taxCol = findColumnIndex(normHeaders, TAX_HEADERS);
      break;
    }
  }

  if (headerRowIdx < 0) {
    return {
      sheetName,
      validRows: [],
      errors: [
        {
          rowNumber: 1,
          message:
            'تعذر العثور على عمودي "اسم العميل" و"رقم الهاتف" في الصف الأول. يمكنك تحميل النموذج الجاهز.',
        },
      ],
    };
  }

  const validRows: ParsedCustomerImportRow[] = [];
  const errors: CustomerImportRowError[] = [];
  const seenPhones = new Map<string, number>();

  for (let r = headerRowIdx + 1; r < matrix.length; r++) {
    const row = Array.isArray(matrix[r]) ? matrix[r] : [];
    const rawName = cellToString(row[nameCol]);
    const rawPhone = cellToString(row[phoneCol]);
    const rawTax = taxCol >= 0 ? cellToString(row[taxCol]) : '';

    // Skip completely blank rows
    if (!rawName && !rawPhone && !rawTax) continue;

    const rowNumber = r + 1;
    const cleanName = rawName.trim();
    const cleanPhone = formatPhoneClean(rawPhone);
    const normPhone = canonicalCustomerPhoneKey(cleanPhone);
    const cleanTax = rawTax.trim() || undefined;

    if (!cleanName) {
      errors.push({ rowNumber, message: 'اسم العميل فارغ.' });
      continue;
    }
    if (cleanName.length > 140) {
      errors.push({ rowNumber, message: 'اسم العميل يتجاوز 140 حرفاً.' });
      continue;
    }
    if (!normPhone || normPhone.length < 6) {
      errors.push({ rowNumber, message: `رقم الهاتف غير صحيح (${rawPhone || 'فارغ'}).` });
      continue;
    }
    if (cleanPhone.length > 30) {
      errors.push({ rowNumber, message: 'رقم الهاتف يتجاوز 30 خانة.' });
      continue;
    }
    if (cleanTax && cleanTax.length > 40) {
      errors.push({ rowNumber, message: 'الرقم الضريبي يتجاوز 40 حرفاً.' });
      continue;
    }

    if (seenPhones.has(normPhone)) {
      errors.push({
        rowNumber,
        message: `رقم الهاتف مكرر داخل الملف (سبق ظهوره في الصف ${seenPhones.get(normPhone)}).`,
      });
      continue;
    }

    seenPhones.set(normPhone, rowNumber);
    validRows.push({
      rowNumber,
      name: cleanName,
      phone: cleanPhone,
      normalizedPhone: normPhone,
      taxNumber: cleanTax,
    });
  }

  return { sheetName, validRows, errors };
}

const MAX_CUSTOMERS_EXCEL_BYTES = 5 * 1024 * 1024;
const MAX_CUSTOMERS_EXCEL_ROWS = 10_000;

export async function parseCustomersExcelFile(file: File): Promise<ParseCustomersExcelResult> {
  if (file.size > MAX_CUSTOMERS_EXCEL_BYTES) {
    return {
      sheetName: '',
      validRows: [],
      errors: [{ rowNumber: 1, message: 'حجم الملف يتجاوز الحد المسموح به (5 ميجابايت).' }],
    };
  }
  const buffer = await file.arrayBuffer();
  const wb = XLSX.read(buffer, { type: 'array', raw: false, sheetRows: MAX_CUSTOMERS_EXCEL_ROWS + 1 });
  const firstSheetName = wb.SheetNames[0];
  if (!firstSheetName) {
    return {
      sheetName: '',
      validRows: [],
      errors: [{ rowNumber: 1, message: 'لا توجد أوراق عمل داخل ملف الإكسل.' }],
    };
  }
  const sheet = wb.Sheets[firstSheetName];
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: '',
    blankrows: false,
  });
  return parseCustomersSheetMatrix(matrix, firstSheetName);
}

export function classifyImportRows(
  rows: ParsedCustomerImportRow[],
  existingBranchCustomers: Party[],
): { newRows: ParsedCustomerImportRow[]; existingRows: ParsedCustomerImportRow[] } {
  const existingPhones = new Set<string>();
  for (const c of existingBranchCustomers) {
    if (c.phone) {
      const norm = canonicalCustomerPhoneKey(c.phone);
      if (norm) existingPhones.add(norm);
    }
  }
  const newRows: ParsedCustomerImportRow[] = [];
  const existingRows: ParsedCustomerImportRow[] = [];
  for (const r of rows) {
    if (existingPhones.has(r.normalizedPhone)) existingRows.push(r);
    else newRows.push(r);
  }
  return { newRows, existingRows };
}
