import React, { useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  FileSpreadsheet,
  FileText,
  Loader2,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import { MONTHS, STATUS_KEYS, STATUS_LABELS } from '../data/baseline';
import type {
  EmployeeRecord,
  GenderCode,
  ParsedMpInRow,
  PlantConfig,
  StatusKey,
} from '../types';
import { fmt, getOrderedProcessNames } from '../lib/analytics';
import {
  downloadRawEmployeeTemplate,
  parseRawEmployeePastedText,
  parseRawEmployeePdf,
  parseRawEmployeeSpreadsheet,
} from '../lib/excelUtils';
import { KpiTile, NoticeRow, Panel, type Tone } from './UiPrimitives';

interface Props {
  config: PlantConfig;
  selectedMonthKey: string;
  employees: EmployeeRecord[];
  totalDatabaseCount: number;
  busy: boolean;
  saveProgress: string | null;
  getIdToken: () => Promise<string>;
  onCommitMpIn: (
    rows: ParsedMpInRow[],
    moveType: 'growth_hire' | 'replacement_hire' | 'transfer_in' | 'conversion_in',
    batchLabel: string
  ) => Promise<void>;
  onNotify: (tone: Tone, message: string) => void;
}

type InputMode = 'paste' | 'pdf' | 'manual';

const PREVIEW_PAGE_SIZE = 50;

export function MpInView({
  config,
  selectedMonthKey,
  employees,
  totalDatabaseCount,
  busy,
  saveProgress,
  getIdToken,
  onCommitMpIn,
  onNotify,
}: Props) {
  const allProcesses = useMemo(() => getOrderedProcessNames(config), [config]);
  const todayStr = new Date().toISOString().slice(0, 10);
  const [refYear, refMonth] = useMemo(() => {
    const [y, m] = selectedMonthKey.split('-').map(Number);
    const now = new Date();
    return [y || now.getFullYear(), m || now.getMonth() + 1];
  }, [selectedMonthKey]);
  const monthLabel = `${MONTHS[refMonth - 1] || 'Januari'} ${refYear}`;

  const [mode, setMode] = useState<InputMode>('paste');
  const [pasteText, setPasteText] = useState('');
  const [parsing, setParsing] = useState(false);
  const [sourceLabel, setSourceLabel] = useState('');
  const [parsedRows, setParsedRows] = useState<ParsedMpInRow[]>([]);
  const [previewPage, setPreviewPage] = useState(1);
  const [onlyUnmatched, setOnlyUnmatched] = useState(false);
  const [moveType, setMoveType] = useState<
    'growth_hire' | 'replacement_hire' | 'transfer_in' | 'conversion_in'
  >('growth_hire');
  const [batchLabel, setBatchLabel] = useState('');

  const excelFileRef = useRef<HTMLInputElement>(null);
  const pdfFileRef = useRef<HTMLInputElement>(null);

  // Manual 1 MP form
  const [manual, setManual] = useState({
    process: allProcesses[0] || '',
    line: '',
    nik: '',
    name: '',
    gender: '' as GenderCode,
    status: 'karyawan' as StatusKey,
    joinDate: todayStr,
    phone: '',
    email: '',
    actualSkill: '',
    notes: '',
  });

  // Current month MP In arrivals list
  const arrivalsThisMonth = useMemo(
    () =>
      employees
        .filter((e) => e.joinDate.startsWith(selectedMonthKey))
        .sort((a, b) => b.joinDate.localeCompare(a.joinDate)),
    [employees, selectedMonthKey]
  );

  const previewSummary = useMemo(() => {
    const deptCounts = new Map<string, number>();
    let unmatched = 0;
    parsedRows.forEach((r) => {
      deptCounts.set(r.process || '(Kosong)', (deptCounts.get(r.process || '(Kosong)') || 0) + 1);
      if (!allProcesses.includes(r.process)) unmatched++;
    });
    return { deptEntries: Array.from(deptCounts.entries()), unmatched };
  }, [parsedRows, allProcesses]);

  const filteredPreviewRows = useMemo(() => {
    if (!onlyUnmatched) return parsedRows;
    return parsedRows.filter((r) => !allProcesses.includes(r.process));
  }, [parsedRows, onlyUnmatched, allProcesses]);

  const totalPreviewPages = Math.max(
    1,
    Math.ceil(filteredPreviewRows.length / PREVIEW_PAGE_SIZE)
  );
  const safePreviewPage = Math.min(previewPage, totalPreviewPages);
  const visiblePreviewRows = useMemo(() => {
    const start = (safePreviewPage - 1) * PREVIEW_PAGE_SIZE;
    return filteredPreviewRows.slice(start, start + PREVIEW_PAGE_SIZE);
  }, [filteredPreviewRows, safePreviewPage]);

  const handleParsePaste = (textOverride?: string) => {
    const content = (textOverride ?? pasteText).trim();
    if (!content) {
      onNotify('warn', 'Paste baris tabel Excel terlebih dahulu.');
      return;
    }
    try {
      const rows = parseRawEmployeePastedText(content, config);
      setParsedRows(rows);
      setPreviewPage(1);
      setOnlyUnmatched(false);
      setSourceLabel('Paste Raw Excel');
      setBatchLabel(`MP In Paste ${todayStr}`);
      onNotify(
        'good',
        `Berhasil membaca ${rows.length} baris MP dari paste Excel. Periksa tabel pratinjau lalu klik Simpan.`
      );
    } catch (err) {
      onNotify('bad', err instanceof Error ? err.message : 'Gagal membaca teks paste Excel.');
    }
  };

  const handleExcelUpload = async (file: File) => {
    setParsing(true);
    try {
      const rows = await parseRawEmployeeSpreadsheet(file, config);
      setParsedRows(rows);
      setPreviewPage(1);
      setOnlyUnmatched(false);
      setSourceLabel(file.name);
      setBatchLabel(file.name.replace(/\.[^.]+$/, '').slice(0, 80));
      onNotify('good', `Berhasil membaca ${rows.length} MP dari file ${file.name}.`);
    } catch (err) {
      onNotify('bad', err instanceof Error ? err.message : 'Gagal membaca file Excel.');
    } finally {
      setParsing(false);
    }
  };

  const handlePdfUpload = async (file: File) => {
    setParsing(true);
    setSourceLabel(file.name);
    try {
      const token = await getIdToken();
      const rows = await parseRawEmployeePdf(file, config, token);
      setParsedRows(rows);
      setPreviewPage(1);
      setOnlyUnmatched(false);
      setBatchLabel(`LnD PDF ${file.name.replace(/\.[^.]+$/, '').slice(0, 60)}`);
      onNotify(
        'good',
        `Dokumen PDF LnD berhasil diekstrak (${rows.length} MP baru beserta nilai skill). Silakan tinjau sebelum disimpan.`
      );
    } catch (err) {
      onNotify('bad', err instanceof Error ? err.message : 'Gagal memproses PDF LnD.');
    } finally {
      setParsing(false);
    }
  };

  const updateRow = (tempId: string, patch: Partial<ParsedMpInRow>) => {
    setParsedRows((prev) =>
      prev.map((r) => {
        if (r.tempId !== tempId) return r;
        const next = { ...r, ...patch };
        if (patch.process !== undefined) {
          next.matchedProcess = allProcesses.includes(patch.process);
        }
        return next;
      })
    );
  };

  const handleConfirmCommit = async () => {
    const valid = parsedRows.filter((r) => r.name.trim() && r.process.trim());
    if (valid.length === 0) {
      onNotify('warn', 'Minimal 1 baris harus memiliki Nama dan Dept.');
      return;
    }
    await onCommitMpIn(valid, moveType, batchLabel.trim() || `MP In ${todayStr}`);
    setParsedRows([]);
    setPasteText('');
    setSourceLabel('');
    setBatchLabel('');
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manual.name.trim() || !manual.process) return;
    const row: ParsedMpInRow = {
      tempId: 'manual_1',
      nik: manual.nik.trim() || `MP-${Date.now().toString().slice(-5)}`,
      name: manual.name.trim(),
      gender: manual.gender,
      process: manual.process,
      matchedProcess: true,
      status: manual.status,
      position: '',
      line: manual.line.trim(),
      email: manual.email.trim(),
      phone: manual.phone.trim(),
      joinDate: manual.joinDate,
      actualSkill:
        manual.actualSkill.trim() !== ''
          ? Math.max(0, Math.min(100, Math.round(Number(manual.actualSkill))))
          : null,
      notes: manual.notes.trim(),
    };
    await onCommitMpIn([row], moveType, `MP In Manual ${row.joinDate}`);
    setManual((prev) => ({
      ...prev,
      nik: '',
      name: '',
      gender: '',
      line: '',
      email: '',
      phone: '',
      actualSkill: '',
      notes: '',
    }));
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[22px] font-bold text-[#1D1D1F] tracking-tight">
            Input MP In (Kedatangan Manpower)
          </h2>
          <p className="text-xs text-[#6E6E73] mt-1">
            Paste raw tabel Excel atau unggah PDF daftar MP baru + skill buatan LnD · Otomatis masuk ke Database MP tiap departemen dan menambah kedatangan bulan {monthLabel}
          </p>
        </div>

        <button
          type="button"
          onClick={() => downloadRawEmployeeTemplate(config)}
          className="mac-btn-secondary inline-flex h-8 items-center gap-1.5 px-3 text-xs font-medium cursor-pointer whitespace-nowrap"
        >
          <FileSpreadsheet className="w-3.5 h-3.5" />
          Download Template Excel
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiTile
          label={`Kedatangan MP (${monthLabel})`}
          value={`+${fmt(arrivalsThisMonth.length)}`}
          foot="MP baru masuk bulan berjalan"
          tone={arrivalsThisMonth.length > 0 ? 'good' : 'neutral'}
        />
        <KpiTile
          label="Siap Dimasukkan (Pratinjau)"
          value={fmt(parsedRows.length)}
          foot={sourceLabel || 'Belum ada antrean import'}
          tone={parsedRows.length > 0 ? 'warn' : 'neutral'}
        />
        <KpiTile
          label="MP Masuk Terskor LnD"
          value={fmt(arrivalsThisMonth.filter((e) => e.actualSkill >= 0).length)}
          foot={`Dari ${fmt(arrivalsThisMonth.length)} MP bulan ini`}
        />
        <KpiTile
          label="Total Database MP"
          value={fmt(totalDatabaseCount)}
          foot="Seluruh karyawan tercatat"
        />
      </div>

      {saveProgress ? (
        <div className="flex items-center gap-2.5 px-4 py-3 bg-[#007AFF]/[0.08] border border-[#007AFF]/20 rounded-[10px] text-xs text-[#0066D6] font-medium">
          <Loader2 className="w-4 h-4 animate-spin shrink-0" />
          <span>{saveProgress}</span>
        </div>
      ) : null}

      {/* Mode Switcher Panel */}
      <Panel
        title="Sumber Input MP In"
        subtitle="Pilih metode paste raw Excel, upload PDF LnD (MP Baru + Skill), atau input manual"
        action={
          <div className="mac-segmented">
            <button
              type="button"
              onClick={() => setMode('paste')}
              className={`mac-segmented-btn inline-flex items-center gap-1.5 ${
                mode === 'paste' ? 'mac-segmented-btn-active' : ''
              }`}
            >
              <ClipboardPaste className="w-3.5 h-3.5" />
              Paste Raw Excel
            </button>
            <button
              type="button"
              onClick={() => setMode('pdf')}
              className={`mac-segmented-btn inline-flex items-center gap-1.5 ${
                mode === 'pdf' ? 'mac-segmented-btn-active' : ''
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              Upload PDF LnD
            </button>
            <button
              type="button"
              onClick={() => setMode('manual')}
              className={`mac-segmented-btn inline-flex items-center gap-1.5 ${
                mode === 'manual' ? 'mac-segmented-btn-active' : ''
              }`}
            >
              <Plus className="w-3.5 h-3.5" />
              Input 1 MP
            </button>
          </div>
        }
      >
        <input
          ref={excelFileRef}
          type="file"
          accept=".xlsx,.xls,.csv"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void handleExcelUpload(f);
          }}
        />
        <input
          ref={pdfFileRef}
          type="file"
          accept=".pdf,application/pdf"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void handlePdfUpload(f);
          }}
        />

        {mode === 'paste' ? (
          <div className="space-y-3">
            <div className="text-xs text-[#515154] leading-relaxed">
              Copy langsung baris dari Excel / Google Sheets lalu paste di kotak di bawah. Urutan kolom
              (dengan atau tanpa header):{' '}
              <span className="font-mono text-[#1D1D1F]">
                Dept. · Line Detail · NIK · Nama · JK · Status · Join Date · No Telp · Email
              </span>{' '}
              <span className="text-[#8E8E93]">(opsional: Skill %)</span>
            </div>

            <textarea
              rows={6}
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              onPaste={(e) => {
                const pasted = e.clipboardData.getData('text');
                if (pasted && pasted.includes('\t')) {
                  // Auto-parse right after browser pastes tab-separated Excel data
                  window.setTimeout(() => handleParsePaste(pasted), 30);
                }
              }}
              placeholder={`Dept.\tLine Detail\tNIK\tNama\tJK\tStatus\tJoin Date\tNo Telp\tEmail\nAssy Export\tLine 1\tBEI-2601\tBudi Santoso\tL\tKaryawan\t${todayStr}\t08123456789\tbudi@bei.co.id`}
              className="w-full p-3 text-xs font-mono border border-black/[0.12] rounded-[10px] bg-[#F5F5F7]/60 focus:bg-white text-[#1D1D1F]"
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={!pasteText.trim()}
                  onClick={() => handleParsePaste()}
                  className="mac-btn-primary inline-flex h-8 items-center gap-1.5 px-3.5 text-xs font-semibold cursor-pointer disabled:opacity-40 whitespace-nowrap"
                >
                  <ClipboardPaste className="w-3.5 h-3.5" />
                  Baca &amp; Pratinjau Paste
                </button>
                <button
                  type="button"
                  disabled={parsing}
                  onClick={() => excelFileRef.current?.click()}
                  className="mac-btn-secondary inline-flex h-8 items-center gap-1.5 px-3 text-xs font-medium cursor-pointer whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Atau Upload File Excel (.xlsx / .csv)
                </button>
              </div>
              {pasteText ? (
                <button
                  type="button"
                  onClick={() => setPasteText('')}
                  className="text-xs text-[#6E6E73] hover:text-[#1D1D1F] cursor-pointer"
                >
                  Bersihkan kotak paste
                </button>
              ) : null}
            </div>
          </div>
        ) : null}

        {mode === 'pdf' ? (
          <div className="py-9 px-6 border border-dashed border-black/[0.15] rounded-[12px] bg-[#F5F5F7]/60 text-center space-y-3">
            <div className="w-11 h-11 rounded-[12px] bg-[#007AFF]/10 text-[#007AFF] flex items-center justify-center mx-auto">
              <FileText className="w-5 h-5" />
            </div>
            <div>
              <div className="text-sm font-semibold text-[#1D1D1F]">
                Unggah Dokumen PDF Daftar MP Baru &amp; Skill (LnD)
              </div>
              <p className="text-xs text-[#6E6E73] mt-1 max-w-lg mx-auto">
                Sistem akan mengekstrak Dept., Line Detail, NIK, Nama, JK, Status, Join Date,
                No. Telp, Email, serta nilai Skill LnD dari dokumen PDF untuk Anda tinjau sebelum masuk ke Database MP.
              </p>
            </div>
            <button
              type="button"
              disabled={parsing || busy}
              onClick={() => pdfFileRef.current?.click()}
              className="mac-btn-primary inline-flex h-8 items-center gap-1.5 px-4 text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              <Upload className="w-3.5 h-3.5" />
              {parsing ? 'Membaca Dokumen PDF...' : 'Pilih File PDF LnD'}
            </button>
          </div>
        ) : null}

        {mode === 'manual' ? (
          <form onSubmit={handleManualSubmit} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Dept. *
                </label>
                <select
                  value={manual.process}
                  onChange={(e) => setManual({ ...manual, process: e.target.value })}
                  className="w-full h-8 px-2 text-xs border border-slate-300 rounded-md bg-white"
                >
                  {allProcesses.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Line Detail
                </label>
                <input
                  type="text"
                  maxLength={80}
                  value={manual.line}
                  onChange={(e) => setManual({ ...manual, line: e.target.value })}
                  placeholder="Line 1 · Shift A"
                  className="w-full h-8 px-2.5 text-xs border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">NIK *</label>
                <input
                  type="text"
                  required
                  maxLength={60}
                  value={manual.nik}
                  onChange={(e) => setManual({ ...manual, nik: e.target.value })}
                  placeholder="BEI-2026-001"
                  className="w-full h-8 px-2.5 text-xs font-mono border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Nama *</label>
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={manual.name}
                  onChange={(e) => setManual({ ...manual, name: e.target.value })}
                  className="w-full h-8 px-2.5 text-xs border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  JK (Jenis Kelamin)
                </label>
                <select
                  value={manual.gender}
                  onChange={(e) =>
                    setManual({ ...manual, gender: e.target.value as GenderCode })
                  }
                  className="w-full h-8 px-2 text-xs border border-slate-300 rounded-md bg-white"
                >
                  <option value="">— Pilih —</option>
                  <option value="L">L (Laki-laki)</option>
                  <option value="P">P (Perempuan)</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Status Kerja
                </label>
                <select
                  value={manual.status}
                  onChange={(e) =>
                    setManual({ ...manual, status: e.target.value as StatusKey })
                  }
                  className="w-full h-8 px-2 text-xs border border-slate-300 rounded-md bg-white"
                >
                  {STATUS_KEYS.map((k) => (
                    <option key={k} value={k}>
                      {STATUS_LABELS[k]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Join Date *
                </label>
                <input
                  type="date"
                  required
                  value={manual.joinDate}
                  onChange={(e) => setManual({ ...manual, joinDate: e.target.value })}
                  className="w-full h-8 px-2 text-xs font-mono border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  No. Telp
                </label>
                <input
                  type="text"
                  maxLength={40}
                  value={manual.phone}
                  onChange={(e) => setManual({ ...manual, phone: e.target.value })}
                  className="w-full h-8 px-2.5 text-xs font-mono border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Email</label>
                <input
                  type="email"
                  maxLength={160}
                  value={manual.email}
                  onChange={(e) => setManual({ ...manual, email: e.target.value })}
                  className="w-full h-8 px-2.5 text-xs border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Skill LnD (%)
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={manual.actualSkill}
                  onChange={(e) => setManual({ ...manual, actualSkill: e.target.value })}
                  placeholder="0–100"
                  className="w-full h-8 px-2.5 text-xs font-mono border border-slate-300 rounded-md"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Keterangan
                </label>
                <input
                  type="text"
                  maxLength={300}
                  value={manual.notes}
                  onChange={(e) => setManual({ ...manual, notes: e.target.value })}
                  className="w-full h-8 px-2.5 text-xs border border-slate-300 rounded-md"
                />
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={busy}
                className="mac-btn-primary inline-flex h-8 items-center gap-1.5 px-4 text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                {busy ? 'Menyimpan...' : 'Simpan 1 MP In ke Database'}
              </button>
            </div>
          </form>
        ) : null}
      </Panel>

      {/* Editable Preview Table for Paste / Excel / PDF */}
      {parsedRows.length > 0 ? (
        <Panel
          title={`Pratinjau Data MP In (${parsedRows.length} Karyawan)`}
          subtitle={`Sumber: ${sourceLabel} · Verifikasi pemetaan Dept. & Skill LnD lalu simpan untuk menambah kedatangan bulan berjalan`}
          action={
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setParsedRows([])}
                className="mac-btn-secondary h-8 px-3 text-xs font-medium cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleConfirmCommit}
                className="mac-btn-primary h-8 px-4 text-xs font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                {busy
                  ? 'Menyimpan...'
                  : `Simpan ${parsedRows.length} MP In ke Database`}
              </button>
            </div>
          }
        >
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 mb-3 p-3 bg-[#F5F5F7]/80 border border-black/[0.07] rounded-[10px]">
            <div className="md:col-span-4">
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Tipe Kedatangan (MP In)
              </label>
              <select
                value={moveType}
                onChange={(e) =>
                  setMoveType(
                    e.target.value as
                      | 'growth_hire'
                      | 'replacement_hire'
                      | 'transfer_in'
                      | 'conversion_in'
                  )
                }
                className="w-full h-8 px-2 text-xs border border-slate-300 rounded-md bg-white"
              >
                <option value="growth_hire">Growth Hire (Penambahan Baru)</option>
                <option value="replacement_hire">Replacement Hire (Pengganti Exit)</option>
                <option value="transfer_in">Transfer In</option>
                <option value="conversion_in">Conversion In</option>
              </select>
            </div>
            <div className="md:col-span-4">
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Label Batch
              </label>
              <input
                type="text"
                maxLength={100}
                value={batchLabel}
                onChange={(e) => setBatchLabel(e.target.value)}
                className="w-full h-8 px-2.5 text-xs border border-slate-300 rounded-md bg-white"
              />
            </div>
            <div className="md:col-span-4 flex items-center text-xs text-slate-700">
              <span>
                <strong className="text-slate-900">Distribusi: </strong>
                {previewSummary.deptEntries.map(([d, c]) => `${d} (${c})`).join(' · ')}
              </span>
            </div>
          </div>

          {previewSummary.unmatched > 0 ? (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex-1 min-w-[240px]">
                <NoticeRow
                  tone="warn"
                  label="Dept. Perlu Disesuaikan"
                  text={`${previewSummary.unmatched} baris memiliki nama Dept. yang belum persis cocok dengan daftar departemen plant. Pilih Dept. resmi pada dropdown yang disorot kuning.`}
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  setOnlyUnmatched((v) => !v);
                  setPreviewPage(1);
                }}
                className={`h-8 px-3 text-xs font-medium rounded-[8px] border cursor-pointer whitespace-nowrap transition-colors ${
                  onlyUnmatched
                    ? 'bg-[#FF9500]/15 border-[#FF9500]/40 text-[#B25000]'
                    : 'mac-btn-secondary'
                }`}
              >
                {onlyUnmatched
                  ? `Tampilkan Semua (${parsedRows.length})`
                  : `Filter Dept. Belum Cocok (${previewSummary.unmatched})`}
              </button>
            </div>
          ) : null}

          <div className="overflow-x-auto border border-black/[0.08] rounded-[10px] max-h-[420px]">
            <table className="w-full text-xs border-collapse">
              <thead className="sticky top-0 bg-[#F7F7F9]/95 backdrop-blur-sm border-b border-black/[0.07] text-[#6E6E73] z-10">
                <tr>
                  <th className="text-left font-semibold px-2 py-2 whitespace-nowrap">Dept.</th>
                  <th className="text-left font-semibold px-2 py-2 whitespace-nowrap">Line Detail</th>
                  <th className="text-left font-semibold px-2 py-2 whitespace-nowrap">NIK</th>
                  <th className="text-left font-semibold px-2 py-2 whitespace-nowrap">Nama</th>
                  <th className="text-left font-semibold px-2 py-2 whitespace-nowrap">JK</th>
                  <th className="text-left font-semibold px-2 py-2 whitespace-nowrap">Status</th>
                  <th className="text-left font-semibold px-2 py-2 whitespace-nowrap">Join Date</th>
                  <th className="text-left font-semibold px-2 py-2 whitespace-nowrap">No. Telp</th>
                  <th className="text-left font-semibold px-2 py-2 whitespace-nowrap">Email</th>
                  <th className="text-right font-semibold px-2 py-2 whitespace-nowrap">Skill %</th>
                  <th className="text-right font-semibold px-2 py-2 whitespace-nowrap">Hapus</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visiblePreviewRows.map((row) => {
                  const isKnown = allProcesses.includes(row.process);
                  return (
                    <tr
                      key={row.tempId}
                      className={!isKnown ? 'bg-amber-50/70' : 'hover:bg-slate-50/70'}
                    >
                      <td className="px-2 py-1.5">
                        <select
                          value={row.process}
                          onChange={(e) => updateRow(row.tempId, { process: e.target.value })}
                          className={`h-7 px-1.5 text-xs border rounded-sm bg-white ${
                            !isKnown ? 'border-amber-500 text-amber-900' : 'border-slate-300'
                          }`}
                        >
                          {!isKnown ? (
                            <option value={row.process}>
                              {row.process || '(Pilih Dept)'} (Belum Cocok)
                            </option>
                          ) : null}
                          {allProcesses.map((p) => (
                            <option key={p} value={p}>
                              {p}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-2 py-1.5">
                        <input
                          type="text"
                          value={row.line}
                          onChange={(e) => updateRow(row.tempId, { line: e.target.value })}
                          className="w-28 h-7 px-1.5 text-xs border border-slate-300 rounded-sm bg-white"
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <input
                          type="text"
                          value={row.nik}
                          onChange={(e) => updateRow(row.tempId, { nik: e.target.value })}
                          className="w-24 h-7 px-1.5 text-xs font-mono border border-slate-300 rounded-sm bg-white"
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <input
                          type="text"
                          value={row.name}
                          onChange={(e) => updateRow(row.tempId, { name: e.target.value })}
                          className="w-36 h-7 px-1.5 text-xs border border-slate-300 rounded-sm bg-white font-medium"
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <select
                          aria-label="Jenis kelamin"
                          value={row.gender}
                          onChange={(e) =>
                            updateRow(row.tempId, { gender: e.target.value as GenderCode })
                          }
                          className="h-7 px-1 text-xs border border-slate-300 rounded-sm bg-white font-mono"
                        >
                          <option value="">—</option>
                          <option value="L">L</option>
                          <option value="P">P</option>
                        </select>
                      </td>
                      <td className="px-2 py-1.5">
                        <select
                          value={row.status}
                          onChange={(e) =>
                            updateRow(row.tempId, { status: e.target.value as StatusKey })
                          }
                          className="h-7 px-1.5 text-xs border border-slate-300 rounded-sm bg-white"
                        >
                          {STATUS_KEYS.map((k) => (
                            <option key={k} value={k}>
                              {STATUS_LABELS[k]}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-2 py-1.5">
                        <input
                          type="date"
                          value={row.joinDate}
                          onChange={(e) => updateRow(row.tempId, { joinDate: e.target.value })}
                          className="h-7 px-1.5 text-xs font-mono border border-slate-300 rounded-sm bg-white"
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <input
                          type="text"
                          value={row.phone}
                          onChange={(e) => updateRow(row.tempId, { phone: e.target.value })}
                          className="w-28 h-7 px-1.5 text-xs font-mono border border-slate-300 rounded-sm bg-white"
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <input
                          type="text"
                          value={row.email}
                          onChange={(e) => updateRow(row.tempId, { email: e.target.value })}
                          className="w-36 h-7 px-1.5 text-xs border border-slate-300 rounded-sm bg-white"
                        />
                      </td>
                      <td className="px-2 py-1.5 text-right">
                        <input
                          type="number"
                          min={0}
                          max={100}
                          placeholder="—"
                          value={row.actualSkill === null ? '' : row.actualSkill}
                          onChange={(e) =>
                            updateRow(row.tempId, {
                              actualSkill:
                                e.target.value === ''
                                  ? null
                                  : Math.max(0, Math.min(100, Number(e.target.value))),
                            })
                          }
                          className="w-14 h-7 px-1 text-right font-mono text-xs border border-slate-300 rounded-sm bg-white"
                        />
                      </td>
                      <td className="px-2 py-1.5 text-right">
                        <button
                          type="button"
                          onClick={() =>
                            setParsedRows((prev) =>
                              prev.filter((r) => r.tempId !== row.tempId)
                            )
                          }
                          className="p-1 text-[#B91C1C] hover:bg-red-50 rounded-sm cursor-pointer"
                          title="Hapus baris"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {filteredPreviewRows.length > PREVIEW_PAGE_SIZE ? (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[#6E6E73]">
              <span>
                Menampilkan baris{' '}
                <strong className="font-mono text-[#1D1D1F]">
                  {fmt((safePreviewPage - 1) * PREVIEW_PAGE_SIZE + 1)}–
                  {fmt(Math.min(safePreviewPage * PREVIEW_PAGE_SIZE, filteredPreviewRows.length))}
                </strong>{' '}
                dari <strong className="font-mono text-[#1D1D1F]">{fmt(filteredPreviewRows.length)}</strong> baris pratinjau
              </span>
              <div className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={safePreviewPage <= 1}
                  onClick={() => setPreviewPage((p) => Math.max(1, p - 1))}
                  className="mac-btn-secondary inline-flex h-7 items-center gap-1 px-2.5 text-xs font-medium cursor-pointer disabled:opacity-40"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  Sebelumnya
                </button>
                <span className="px-2 font-mono text-[#515154]">
                  Hal {safePreviewPage} / {totalPreviewPages}
                </span>
                <button
                  type="button"
                  disabled={safePreviewPage >= totalPreviewPages}
                  onClick={() => setPreviewPage((p) => Math.min(totalPreviewPages, p + 1))}
                  className="mac-btn-secondary inline-flex h-7 items-center gap-1 px-2.5 text-xs font-medium cursor-pointer disabled:opacity-40"
                >
                  Berikutnya
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ) : null}
        </Panel>
      ) : null}

      {/* Current Month Arrivals Log */}
      <Panel
        title={`Status Kedatangan MP (MP In) — ${monthLabel}`}
        subtitle={`${fmt(arrivalsThisMonth.length)} MP tercatat masuk pada periode ${selectedMonthKey}`}
      >
        {arrivalsThisMonth.length === 0 ? (
          <div className="py-8 text-center text-xs text-[#6E6E73] border border-dashed border-black/[0.12] rounded-[10px] bg-[#F5F5F7]/60">
            Belum ada MP masuk yang tercatat pada bulan {monthLabel}.
          </div>
        ) : (
          <div className="overflow-x-auto border border-black/[0.08] rounded-[10px] max-h-[340px]">
            <table className="w-full text-xs border-collapse">
              <thead className="sticky top-0 bg-[#F7F7F9]/95 backdrop-blur-sm border-b border-black/[0.07] text-[#6E6E73]">
                <tr>
                  <th className="text-left font-semibold px-3 py-2.5">Dept.</th>
                  <th className="text-left font-semibold px-3 py-2.5">Line Detail</th>
                  <th className="text-left font-semibold px-3 py-2.5">NIK</th>
                  <th className="text-left font-semibold px-3 py-2.5">Nama</th>
                  <th className="text-left font-semibold px-3 py-2.5">JK</th>
                  <th className="text-left font-semibold px-3 py-2.5">Status</th>
                  <th className="text-left font-semibold px-3 py-2.5">Join Date</th>
                  <th className="text-right font-semibold px-3 py-2.5">Skill LnD</th>
                  <th className="text-left font-semibold px-3 py-2.5">Batch</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.05]">
                {arrivalsThisMonth.map((emp) => (
                  <tr key={emp.id} className="hover:bg-[#007AFF]/[0.04] transition-colors">
                    <td className="px-3 py-2 font-medium text-[#007AFF] whitespace-nowrap">
                      {emp.process}
                    </td>
                    <td className="px-3 py-2 text-[#515154] whitespace-nowrap">
                      {emp.line || '—'}
                    </td>
                    <td className="px-3 py-2 font-mono text-[#515154] whitespace-nowrap">
                      {emp.nik}
                    </td>
                    <td className="px-3 py-2 font-medium text-[#1D1D1F] whitespace-nowrap">
                      {emp.name}
                    </td>
                    <td className="px-3 py-2 font-mono text-[#515154] whitespace-nowrap">
                      {emp.gender || '—'}
                    </td>
                    <td className="px-3 py-2 text-[#515154] whitespace-nowrap">
                      {STATUS_LABELS[emp.status]}
                    </td>
                    <td className="px-3 py-2 font-mono text-[#515154] whitespace-nowrap">
                      {emp.joinDate}
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-[#1D1D1F] whitespace-nowrap">
                      {emp.actualSkill >= 0 ? `${emp.actualSkill}%` : '—'}
                    </td>
                    <td className="px-3 py-2 text-[#6E6E73] truncate max-w-[200px]">
                      {emp.batchLabel || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
