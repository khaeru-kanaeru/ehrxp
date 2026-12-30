import * as XLSX from 'xlsx';
import { STATUS_KEYS, STATUS_LABELS } from '../data/baseline';
import type {
  EmployeeRecord,
  GenderCode,
  ParsedMpInRow,
  PlantConfig,
  StatusKey,
} from '../types';
import {
  getOrderedProcessNames,
  monthDiff,
} from './analytics';

function normalizeHeader(h: string): string {
  return String(h || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9+]/g, '');
}

const PROCESS_ALIASES: Array<[RegExp, string]> = [
  [/export|exp\b/i, 'Assy Export'],
  [/hedom|domestik|domestic/i, 'Assy Hedom'],
  [/cut/i, 'Cutting'],
  [/pre[-\s]?assy|preassy/i, 'Pre-Assy'],
  [/finish|pack/i, 'Finishing'],
  [/qc|quality/i, 'QC'],
  [/ppic|wh|warehouse|gudang|logistik/i, 'PPIC & WH'],
  [/eng|maint|mtc|teknik/i, 'Engineering'],
  [/hrd|hrga|ga\b|umum|general\s*affair/i, 'GA'],
  [/it\b|info/i, 'IT'],
  [/acc|fin|keuangan/i, 'Accounting'],
  [/purch|procure|beli/i, 'Purchasing'],
  [/mkt|mark|sales/i, 'Marketing'],
];

export function matchProcessName(
  rawProc: string,
  knownProcesses: string[]
): { process: string; matched: boolean } {
  const trimmed = String(rawProc || '').trim();
  if (!trimmed) {
    return { process: knownProcesses[0] || '', matched: false };
  }
  const lower = trimmed.toLowerCase();
  const exact = knownProcesses.find((p) => p.toLowerCase() === lower);
  if (exact) return { process: exact, matched: true };

  const partial = knownProcesses.find(
    (p) => p.toLowerCase().includes(lower) || lower.includes(p.toLowerCase())
  );
  if (partial) return { process: partial, matched: true };

  for (const [re, target] of PROCESS_ALIASES) {
    if (re.test(trimmed)) {
      const canonical = knownProcesses.find(
        (p) => p.toLowerCase() === target.toLowerCase()
      );
      if (canonical) return { process: canonical, matched: true };
    }
  }

  return { process: trimmed.slice(0, 80), matched: false };
}

export function normalizeStatusKey(raw: unknown): StatusKey {
  const s = String(raw || '')
    .trim()
    .toLowerCase();
  if (
    s === 'manager' ||
    s === 'leader' ||
    s === 'staff' ||
    s === 'karyawan' ||
    s === 'magang' ||
    s === 'hl' ||
    s === 'pkl'
  ) {
    return s;
  }
  if (s.includes('mgr') || s.includes('manag')) return 'manager';
  if (s.includes('lead') || s.includes('ldr') || s.includes('spv') || s.includes('foreman'))
    return 'leader';
  if (s.includes('staf') || s.includes('admin') || s.includes('office')) return 'staff';
  if (s.includes('magang') || s.includes('intern') || s.includes('apprentice')) return 'magang';
  if (s === 'hl' || s.includes('harian') || s.includes('daily')) return 'hl';
  if (s.includes('pkl') || s.includes('prakerin') || s.includes('siswa')) return 'pkl';
  return 'karyawan';
}

export function normalizeGender(raw: unknown): GenderCode {
  const s = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z]/g, '');
  if (!s) return '';
  if (
    s === 'l' ||
    s === 'lk' ||
    s === 'laki' ||
    s === 'lakilaki' ||
    s === 'pria' ||
    s === 'm' ||
    s === 'male' ||
    s === 'cowok' ||
    s === 'cowo'
  ) {
    return 'L';
  }
  if (
    s === 'p' ||
    s === 'pr' ||
    s === 'perempuan' ||
    s === 'wanita' ||
    s === 'f' ||
    s === 'female' ||
    s === 'cewek' ||
    s === 'cewe'
  ) {
    return 'P';
  }
  return '';
}

function parseFlexibleDate(val: unknown): string {
  const fallback = new Date().toISOString().slice(0, 10);
  if (val === null || val === undefined || val === '') return fallback;

  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, '0');
    const d = String(val.getDate()).padStart(2, '0');
    if (y >= 1980 && y <= 2100) return `${y}-${m}-${d}`;
  }

  if (typeof val === 'number' && val > 20000 && val < 80000) {
    const parsed = XLSX.SSF.parse_date_code(val);
    if (parsed && parsed.y >= 1980 && parsed.y <= 2100) {
      return `${parsed.y}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}`;
    }
  }

  const str = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;

  const ymdSlash = str.match(/^(\d{4})[/.](\d{1,2})[/.](\d{1,2})$/);
  if (ymdSlash) {
    return `${ymdSlash[1]}-${ymdSlash[2].padStart(2, '0')}-${ymdSlash[3].padStart(2, '0')}`;
  }

  const dmy = str.match(/^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2,4})$/);
  if (dmy) {
    const yearRaw = Number(dmy[3]);
    const fullYear = yearRaw < 100 ? 2000 + yearRaw : yearRaw;
    const p1 = Number(dmy[1]);
    const p2 = Number(dmy[2]);
    const day = p2 > 12 ? p2 : p1;
    const month = p2 > 12 ? p1 : p2;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${fullYear}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  const dt = new Date(str);
  if (!Number.isNaN(dt.getTime()) && dt.getFullYear() >= 1980 && dt.getFullYear() <= 2100) {
    return dt.toISOString().slice(0, 10);
  }
  return fallback;
}

/**
 * Shared matrix parser used by BOTH Raw Excel Paste (TSV/CSV) and Excel File Upload.
 * Supports:
 * - Named header rows (Dept, Line Detail, NIK, Nama, JK, Status, Join Date, No Telp, Email, Skill)
 * - Headerless pasted rows matching exact column order:
 *   Dept | Line Detail | NIK | Nama | JK | Status | Join Date | No Telp | Email | [Skill %] | [Keterangan]
 */
function parseEmployeeMatrix(
  matrix: unknown[][],
  config: PlantConfig
): ParsedMpInRow[] {
  const nonEmpty = matrix.filter(
    (row) => Array.isArray(row) && row.some((c) => String(c ?? '').trim() !== '')
  );
  if (nonEmpty.length === 0) {
    throw new Error('Data kosong. Paste baris tabel Excel terlebih dahulu.');
  }

  // Detect if there is a header row within first 8 rows
  let headerRowIdx = -1;
  for (let i = 0; i < Math.min(8, nonEmpty.length); i++) {
    const normalized = nonEmpty[i].map((cell) => normalizeHeader(String(cell ?? '')));
    const hasName = normalized.some(
      (h) =>
        h.includes('nama') ||
        h === 'name' ||
        h.includes('fullname') ||
        h.includes('employeename')
    );
    const hasOther = normalized.some(
      (h) =>
        h.includes('nik') ||
        h.includes('npk') ||
        h.includes('dept') ||
        h.includes('proses') ||
        h.includes('process') ||
        h.includes('bagian') ||
        h.includes('join') ||
        h.includes('masuk') ||
        h.includes('email') ||
        h.includes('telp') ||
        h.includes('hp') ||
        h.includes('line') ||
        h === 'jk' ||
        h.includes('kelamin') ||
        h.includes('gender')
    );
    if (hasName && hasOther) {
      headerRowIdx = i;
      break;
    }
  }

  const knownProcesses = getOrderedProcessNames(config);
  const rows: ParsedMpInRow[] = [];

  if (headerRowIdx >= 0) {
    const rawHeaders = nonEmpty[headerRowIdx].map((h) => String(h ?? '').trim());
    const headers = rawHeaders.map((h) => normalizeHeader(h));
    const findCol = (pred: (h: string) => boolean): number => headers.findIndex(pred);

    const colIdx = {
      nik: findCol(
        (h) =>
          h === 'nik' ||
          h === 'npk' ||
          h === 'id' ||
          h.includes('noinduk') ||
          h.includes('employeeid') ||
          h.includes('badge') ||
          h.includes('idkaryawan')
      ),
      name: findCol(
        (h) =>
          h.includes('nama') ||
          h === 'name' ||
          h.includes('fullname') ||
          h.includes('employeename')
      ),
      gender: findCol(
        (h) =>
          h === 'jk' ||
          h === 'lp' ||
          h === 'sex' ||
          h.includes('kelamin') ||
          h.includes('gender')
      ),
      joinDate: findCol(
        (h) =>
          h.includes('join') ||
          h.includes('masuk') ||
          h === 'tmt' ||
          h === 'doj' ||
          h.includes('hiredate') ||
          h.includes('tanggal') ||
          h.includes('tgl')
      ),
      process: findCol(
        (h) =>
          h.includes('dept') ||
          h.includes('departemen') ||
          h.includes('process') ||
          h.includes('proses') ||
          h.includes('bagian') ||
          h.includes('section') ||
          h.includes('unit')
      ),
      line: findCol(
        (h) =>
          h === 'line' ||
          h.includes('line') ||
          h.includes('lini') ||
          h.includes('area') ||
          h.includes('station') ||
          h.includes('subproses')
      ),
      email: findCol((h) => h.includes('email') || h.includes('mail')),
      phone: findCol(
        (h) =>
          h.includes('telp') ||
          h.includes('phone') ||
          h.includes('hp') ||
          h.includes('wa') ||
          h.includes('kontak') ||
          h.includes('nomorhp')
      ),
      status: findCol(
        (h) =>
          h.includes('status') ||
          h.includes('kontrak') ||
          h.includes('employment') ||
          h.includes('golongan') ||
          h === 'tipe'
      ),
      position: findCol(
        (h) =>
          h.includes('jabatan') ||
          h.includes('posisi') ||
          h.includes('position') ||
          h === 'role' ||
          h === 'title'
      ),
      skill: findCol(
        (h) => h.includes('skill') || h.includes('kompetensi') || h.includes('nilai') || h.includes('skor')
      ),
      notes: findCol(
        (h) =>
          h.includes('ket') ||
          h.includes('note') ||
          h.includes('remark') ||
          h.includes('catatan')
      ),
    };

    const mappedCols = new Set(Object.values(colIdx).filter((idx) => idx >= 0));

    for (let i = headerRowIdx + 1; i < nonEmpty.length; i++) {
      const rawRow = nonEmpty[i];
      const name = colIdx.name >= 0 ? String(rawRow[colIdx.name] ?? '').trim().slice(0, 120) : '';
      if (!name) continue;
      const lowerName = name.toLowerCase();
      if (lowerName === 'total' || lowerName.startsWith('jumlah') || lowerName === 'grand total') {
        continue;
      }

      const rawNik = colIdx.nik >= 0 ? String(rawRow[colIdx.nik] ?? '').trim() : '';
      const nik = (rawNik || `MP-${String(rows.length + 1).padStart(3, '0')}`).slice(0, 60);
      const gender = colIdx.gender >= 0 ? normalizeGender(rawRow[colIdx.gender]) : '';
      const rawProc = colIdx.process >= 0 ? String(rawRow[colIdx.process] ?? '').trim() : '';
      const procMatch = matchProcessName(rawProc, knownProcesses);
      const status = colIdx.status >= 0 ? normalizeStatusKey(rawRow[colIdx.status]) : 'karyawan';
      const position =
        colIdx.position >= 0 ? String(rawRow[colIdx.position] ?? '').trim().slice(0, 80) : '';
      const line = colIdx.line >= 0 ? String(rawRow[colIdx.line] ?? '').trim().slice(0, 80) : '';
      const email =
        colIdx.email >= 0 ? String(rawRow[colIdx.email] ?? '').trim().slice(0, 160) : '';
      const phone =
        colIdx.phone >= 0 ? String(rawRow[colIdx.phone] ?? '').trim().slice(0, 40) : '';
      const joinDate =
        colIdx.joinDate >= 0 ? parseFlexibleDate(rawRow[colIdx.joinDate]) : parseFlexibleDate('');

      let actualSkill: number | null = null;
      if (colIdx.skill >= 0) {
        const rawSk = String(rawRow[colIdx.skill] ?? '').replace('%', '').trim();
        if (rawSk !== '' && Number.isFinite(Number(rawSk))) {
          actualSkill = Math.max(0, Math.min(100, Math.round(Number(rawSk))));
        }
      }

      const noteParts: string[] = [];
      if (colIdx.notes >= 0) {
        const baseNote = String(rawRow[colIdx.notes] ?? '').trim();
        if (baseNote) noteParts.push(baseNote);
      }
      for (let c = 0; c < rawHeaders.length; c++) {
        if (mappedCols.has(c)) continue;
        const hdr = rawHeaders[c];
        const normH = headers[c];
        if (!hdr || normH === 'no' || normH === 'nomor') continue;
        const val = String(rawRow[c] ?? '').trim();
        if (val) noteParts.push(`${hdr}: ${val}`);
      }

      rows.push({
        tempId: `row_${i}_${Math.random().toString(36).slice(2, 6)}`,
        nik,
        name,
        gender,
        process: procMatch.process,
        matchedProcess: procMatch.matched,
        status,
        position,
        line,
        email,
        phone,
        joinDate,
        actualSkill,
        notes: noteParts.join(' · ').slice(0, 300),
      });
      if (rows.length >= 10000) break;
    }
  } else {
    // Positional fallback:
    // Dept | Line Detail | NIK | Nama | JK | Status | Join Date | No Telp | Email | [Skill %] | [Keterangan]
    for (let i = 0; i < nonEmpty.length; i++) {
      const rawRow = nonEmpty[i];
      const procMatch = matchProcessName(String(rawRow[0] ?? ''), knownProcesses);
      const line = String(rawRow[1] ?? '').trim().slice(0, 80);
      const nik =
        String(rawRow[2] ?? '').trim().slice(0, 60) || `MP-${String(i + 1).padStart(3, '0')}`;
      const name = String(rawRow[3] ?? '').trim().slice(0, 120);
      if (!name) continue;
      const gender = normalizeGender(rawRow[4]);
      const status = rawRow[5] ? normalizeStatusKey(rawRow[5]) : 'karyawan';
      const joinDate = parseFlexibleDate(rawRow[6]);
      const phone = String(rawRow[7] ?? '').trim().slice(0, 40);
      const email = String(rawRow[8] ?? '').trim().slice(0, 160);
      const rawSk = String(rawRow[9] ?? '').replace('%', '').trim();
      const actualSkill =
        rawSk !== '' && Number.isFinite(Number(rawSk))
          ? Math.max(0, Math.min(100, Math.round(Number(rawSk))))
          : null;
      const notes = String(rawRow[10] ?? '').trim().slice(0, 300);

      rows.push({
        tempId: `pos_${i}_${Math.random().toString(36).slice(2, 6)}`,
        nik,
        name,
        gender,
        process: procMatch.process,
        matchedProcess: procMatch.matched,
        status,
        position: '',
        line,
        email,
        phone,
        joinDate,
        actualSkill,
        notes,
      });
      if (rows.length >= 10000) break;
    }
  }

  if (rows.length === 0) {
    throw new Error(
      'Tidak ditemukan baris karyawan valid. Pastikan urutan kolom: Dept, Line Detail, NIK, Nama, JK, Status, Join Date, No Telp, Email.'
    );
  }
  return rows;
}

/**
 * Parses tab-separated (copied directly from Excel / Google Sheets) or semicolon/comma-separated raw text.
 */
export function parseRawEmployeePastedText(
  rawText: string,
  config: PlantConfig
): ParsedMpInRow[] {
  const lines = rawText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .filter((l) => l.trim().length > 0);

  if (lines.length === 0) {
    throw new Error('Teks paste kosong.');
  }

  // Detect delimiter: tab (Excel copy-paste default) > semicolon > comma
  const firstLine = lines[0];
  const delimiter = firstLine.includes('\t')
    ? '\t'
    : firstLine.includes(';')
      ? ';'
      : ',';

  const matrix = lines.map((line) =>
    line.split(delimiter).map((cell) => cell.trim().replace(/^"|"$/g, ''))
  );
  return parseEmployeeMatrix(matrix, config);
}

/**
 * Parses an Excel (.xlsx/.xls) or CSV file into individual MP In rows.
 */
export async function parseRawEmployeeSpreadsheet(
  file: File,
  config: PlantConfig
): Promise<ParsedMpInRow[]> {
  const buffer = await file.arrayBuffer();
  const wb = XLSX.read(buffer, { type: 'array', cellDates: true });
  const firstSheet = wb.Sheets[wb.SheetNames[0]];
  if (!firstSheet) {
    throw new Error('Sheet kosong atau tidak dapat dibaca.');
  }

  const matrix = XLSX.utils.sheet_to_json<unknown[]>(firstSheet, {
    header: 1,
    defval: '',
  });
  return parseEmployeeMatrix(matrix, config);
}

/**
 * Uploads an LnD PDF (MP Baru + Skill) to /api/parse-mp-pdf.
 */
export async function parseRawEmployeePdf(
  file: File,
  config: PlantConfig,
  idToken: string
): Promise<ParsedMpInRow[]> {
  if (file.size > 10 * 1024 * 1024) {
    throw new Error('Ukuran file PDF maksimal 10 MB.');
  }

  const base64 = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const idx = result.indexOf(',');
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Gagal membaca file PDF dari perangkat.'));
    reader.readAsDataURL(file);
  });

  const knownProcesses = getOrderedProcessNames(config);
  const resp = await fetch('/api/parse-mp-pdf', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      fileBase64: base64,
      fileName: file.name,
      knownProcesses,
    }),
  });

  const data = (await resp.json().catch(() => ({}))) as {
    employees?: Array<{
      nik?: string;
      name?: string;
      gender?: string;
      process?: string;
      status?: string;
      position?: string;
      line?: string;
      email?: string;
      phone?: string;
      joinDate?: string;
      actualSkill?: number | null;
      notes?: string;
    }>;
    error?: string;
  };

  if (!resp.ok) {
    throw new Error(data.error || `Gagal memproses PDF (HTTP ${resp.status}).`);
  }

  const list = Array.isArray(data.employees) ? data.employees : [];
  if (list.length === 0) {
    throw new Error('Tidak ditemukan baris data MP di dalam dokumen PDF tersebut.');
  }

  return list.map((r, idx) => {
    const procMatch = matchProcessName(r.process || '', knownProcesses);
    return {
      tempId: `pdf_${idx}_${Math.random().toString(36).slice(2, 6)}`,
      nik: String(r.nik || `MP-${String(idx + 1).padStart(3, '0')}`).trim().slice(0, 60),
      name: String(r.name || '').trim().slice(0, 120),
      gender: normalizeGender(r.gender),
      process: procMatch.process,
      matchedProcess: procMatch.matched,
      status: normalizeStatusKey(r.status),
      position: String(r.position || '').trim().slice(0, 80),
      line: String(r.line || '').trim().slice(0, 80),
      email: String(r.email || '').trim().slice(0, 160),
      phone: String(r.phone || '').trim().slice(0, 40),
      joinDate: parseFlexibleDate(r.joinDate),
      actualSkill:
        typeof r.actualSkill === 'number' && Number.isFinite(r.actualSkill)
          ? Math.max(0, Math.min(100, Math.round(r.actualSkill)))
          : null,
      notes: String(r.notes || '').trim().slice(0, 300),
    };
  });
}

export function downloadRawEmployeeTemplate(config: PlantConfig): void {
  const procs = getOrderedProcessNames(config);
  const p0 = procs[0] || 'Assy Export';
  const p1 = procs[1] || 'Cutting';
  const p2 = procs[2] || 'QC';
  const today = new Date().toISOString().slice(0, 10);

  const sample = [
    {
      'Dept.': p0,
      'Line Detail': 'Line 1 · Shift A',
      NIK: 'BEI-2026-001',
      Nama: 'Budi Santoso',
      JK: 'L',
      Status: 'Karyawan',
      'Join Date': today,
      'No Telp': '081234567890',
      Email: 'budi.santoso@bei.co.id',
      'Skill (%)': 65,
      Keterangan: 'Batch Rekrutmen LnD',
    },
    {
      'Dept.': p1,
      'Line Detail': 'Mesin Cutting C-04',
      NIK: 'BEI-2026-002',
      Nama: 'Siti Rahmawati',
      JK: 'P',
      Status: 'Magang',
      'Join Date': today,
      'No Telp': '081298765432',
      Email: 'siti.rahmawati@bei.co.id',
      'Skill (%)': 45,
      Keterangan: 'Program Magang 6 Bulan',
    },
    {
      'Dept.': p2,
      'Line Detail': 'Final Inspection',
      NIK: 'BEI-2026-003',
      Nama: 'Andi Wijaya',
      JK: 'L',
      Status: 'HL',
      'Join Date': today,
      'No Telp': '085611223344',
      Email: 'andi.wijaya@bei.co.id',
      'Skill (%)': 50,
      Keterangan: 'Replacement',
    },
  ];

  const ws = XLSX.utils.json_to_sheet(sample);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Template MP In');
  XLSX.writeFile(wb, 'BEI_Template_MP_In.xlsx');
}

export function exportEmployeesToExcel(
  employees: EmployeeRecord[],
  refYear: number,
  refMonth: number
): void {
  const todayStr = new Date().toISOString().slice(0, 10);
  const stateLabel = (e: EmployeeRecord) => {
    if (e.employmentState === 'active') return 'Aktif';
    if (e.employmentState === 'pending_exit') return 'Pending Resign';
    return e.exitDate && e.exitDate > todayStr
      ? `Approved Resign (Efektif ${e.exitDate})`
      : 'MP Out / Resign';
  };

  const rows = employees.map((e) => ({
    'Dept.': e.process,
    'Line Detail': e.line,
    NIK: e.nik,
    Nama: e.name,
    JK: e.gender || '',
    Status: STATUS_LABELS[e.status],
    'Join Date': e.joinDate,
    'Masa Kerja (Bln)': Math.max(0, monthDiff(e.joinYear, e.joinMonth, refYear, refMonth)),
    'No Telp': e.phone || '',
    Email: e.email || '',
    'Skill (%)': e.actualSkill >= 0 ? e.actualSkill : '',
    Kondisi: stateLabel(e),
    'Tgl Akhir Kerja': e.exitDate,
    Keterangan: e.notes,
  }));

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(rows.length ? rows : [{ Info: 'Tidak ada data MP' }]),
    'Database MP'
  );
  XLSX.writeFile(wb, `BEI_Database_MP_${todayStr}.xlsx`);
}

export function exportOverviewMatrixExcel(
  deptMatrixRows: Array<{
    dept: string;
    byStatus: Record<StatusKey, number>;
    total: number;
    mpIn: number;
    mpOut: number;
    t0_1: number;
    t2_3: number;
    t4_5: number;
    t6_11: number;
    t12_23: number;
    t24p: number;
    avgSkill: number | null;
  }>,
  periodKey: string
): void {
  const statusSheet = deptMatrixRows.map((r) => {
    const out: Record<string, string | number> = { 'Dept.': r.dept };
    STATUS_KEYS.forEach((k) => {
      out[STATUS_LABELS[k]] = r.byStatus[k];
    });
    out['Total Aktif'] = r.total;
    out[`MP In (${periodKey})`] = r.mpIn;
    out[`MP Out (${periodKey})`] = r.mpOut;
    return out;
  });

  const tenureSheet = deptMatrixRows.map((r) => ({
    'Dept.': r.dept,
    '0-1 Bln': r.t0_1,
    '2-3 Bln': r.t2_3,
    '4-5 Bln': r.t4_5,
    '6-11 Bln': r.t6_11,
    '12-23 Bln': r.t12_23,
    '>=24 Bln': r.t24p,
    'Total <6 Bln': r.t0_1 + r.t2_3 + r.t4_5,
    'Total Aktif': r.total,
    'Avg Skill %': r.avgSkill === null ? '' : r.avgSkill,
  }));

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(statusSheet), 'Matrix Dept x Status');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(tenureSheet), 'Matrix Dept x Tenure');
  XLSX.writeFile(wb, `BEI_Manpower_Matrix_${periodKey}.xlsx`);
}
