import React, { useMemo, useState } from 'react';
import { Check, XCircle } from 'lucide-react';
import { MONTHS, MOVE_SHORT_LABELS, STATUS_LABELS } from '../data/baseline';
import type { EmployeeRecord, ExitRequest, ExitRequestStatus } from '../types';
import { fmt } from '../lib/analytics';
import { KpiTile, NoticeRow, Panel } from './UiPrimitives';

interface Props {
  exitRequests: ExitRequest[];
  employees: EmployeeRecord[];
  selectedMonthKey: string;
  isGeneralAdmin: boolean;
  allowedDepartments: string[];
  busy: boolean;
  onApprove: (req: ExitRequest, reviewNotes: string) => Promise<void>;
  onReject: (req: ExitRequest, reviewNotes: string) => Promise<void>;
}

export function ApprovalsView({
  exitRequests,
  employees,
  selectedMonthKey,
  isGeneralAdmin,
  allowedDepartments,
  busy,
  onApprove,
  onReject,
}: Props) {
  const [tab, setTab] = useState<'ALL' | ExitRequestStatus>('pending');
  const [notesByReq, setNotesByReq] = useState<Record<string, string>>({});

  const todayStr = new Date().toISOString().slice(0, 10);
  const [refYear, refMonth] = useMemo(() => {
    const [y, m] = selectedMonthKey.split('-').map(Number);
    const now = new Date();
    return [y || now.getFullYear(), m || now.getMonth() + 1];
  }, [selectedMonthKey]);
  const monthLabel = `${MONTHS[refMonth - 1] || 'Januari'} ${refYear}`;

  const scopedRequests = useMemo(() => {
    const base = isGeneralAdmin
      ? exitRequests
      : exitRequests.filter((r) => allowedDepartments.includes(r.process));
    return base.slice().sort((a, b) => b.exitDate.localeCompare(a.exitDate));
  }, [exitRequests, isGeneralAdmin, allowedDepartments]);

  const counts = useMemo(() => {
    let pending = 0;
    let effectiveOutThisMonth = 0;
    let noticePeriod = 0;
    let rejected = 0;
    scopedRequests.forEach((r) => {
      if (r.requestStatus === 'pending') pending++;
      else if (r.requestStatus === 'approved') {
        if (r.exitDate <= todayStr) {
          if (r.exitDate.startsWith(selectedMonthKey)) {
            effectiveOutThisMonth++;
          }
        } else {
          noticePeriod++;
        }
      } else {
        rejected++;
      }
    });
    return {
      pending,
      effectiveOutThisMonth,
      noticePeriod,
      rejected,
      approvedTotal: scopedRequests.filter((r) => r.requestStatus === 'approved').length,
    };
  }, [scopedRequests, todayStr, selectedMonthKey]);

  const visibleRequests = useMemo(
    () =>
      tab === 'ALL'
        ? scopedRequests
        : scopedRequests.filter((r) => r.requestStatus === tab),
    [scopedRequests, tab]
  );

  const empMap = useMemo(
    () => new Map(employees.map((e) => [e.id, e])),
    [employees]
  );

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-[22px] font-bold text-[#1D1D1F] tracking-tight">
          {isGeneralAdmin
            ? 'Approval Resign (MP Out)'
            : 'Status Pengajuan Resign Departemen'}
        </h2>
        <p className="text-xs text-[#6E6E73] mt-1">
          {isGeneralAdmin
            ? 'Daftar pengajuan resign dari Admin Dept · MP yang disetujui dan telah melewati tanggal akhir masa kerjanya otomatis tercatat sebagai MP Out bulan berjalan'
            : 'Pantau status persetujuan pengajuan resign yang telah Anda kirim ke General Admin'}
        </p>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiTile
          label="Menunggu Approval"
          value={fmt(counts.pending)}
          foot="Perlu ditinjau General Admin"
          tone={counts.pending > 0 ? 'warn' : 'neutral'}
        />
        <KpiTile
          label={`MP Out Efektif (${monthLabel})`}
          value={fmt(counts.effectiveOutThisMonth)}
          foot="Disetujui & lewat masa kerja"
          tone={counts.effectiveOutThisMonth > 0 ? 'bad' : 'neutral'}
        />
        <KpiTile
          label="Approved · Masih Notice Period"
          value={fmt(counts.noticePeriod)}
          foot="Belum melewati Tgl Akhir Kerja"
        />
        <KpiTile
          label="Ditolak"
          value={fmt(counts.rejected)}
          foot="Dikembalikan ke status Aktif"
        />
      </div>

      <Panel
        title="Daftar Pengajuan Resign"
        subtitle={`Acuan tanggal hari ini: ${todayStr} · MP dengan Tgl Akhir Kerja ≤ hari ini otomatis dihitung MP Out`}
        action={
          <div className="mac-segmented">
            {(
              [
                ['pending', `Pending (${counts.pending})`],
                ['approved', `Disetujui (${counts.approvedTotal})`],
                ['rejected', `Ditolak (${counts.rejected})`],
                ['ALL', 'Semua'],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => setTab(val)}
                className={`mac-segmented-btn ${
                  tab === val ? 'mac-segmented-btn-active' : ''
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        }
      >
        {visibleRequests.length === 0 ? (
          <div className="py-12 text-center border border-dashed border-black/[0.12] rounded-[12px] bg-[#F5F5F7]/60">
            <p className="text-sm font-semibold text-[#1D1D1F]">
              Tidak ada pengajuan resign pada kategori ini.
            </p>
            <p className="text-xs text-[#6E6E73] mt-1">
              Pengajuan resign dilakukan dari menu <strong className="text-[#1D1D1F]">Database MP</strong> pada baris karyawan aktif.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-black/[0.06] border border-black/[0.08] rounded-[12px] overflow-hidden">
            {visibleRequests.map((req) => {
              const emp = empMap.get(req.employeeId);
              const noteVal = notesByReq[req.id] || '';
              const passedLastDay = req.exitDate <= todayStr;

              let statusColor = 'text-[#B25000]';
              let statusText = 'Menunggu Approval';
              if (req.requestStatus === 'approved') {
                if (passedLastDay) {
                  statusColor = 'text-[#D70015]';
                  statusText = 'Approved · Efektif MP Out';
                } else {
                  statusColor = 'text-[#1D8348]';
                  statusText = `Approved · Menunggu LWD (${req.exitDate})`;
                }
              } else if (req.requestStatus === 'rejected') {
                statusColor = 'text-[#6E6E73]';
                statusText = 'Ditolak · Kembali Aktif';
              }

              return (
                <div key={req.id} className="p-4 bg-white space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-[#1D1D1F]">
                          {req.employeeName}
                        </span>
                        <span className="text-xs font-mono text-[#6E6E73]">
                          {req.employeeNik}
                        </span>
                        <span className="text-black/20">·</span>
                        <span className="text-xs font-semibold text-[#007AFF]">
                          {req.process}
                        </span>
                        <span className="text-black/20">·</span>
                        <span className="text-xs text-[#515154]">
                          {STATUS_LABELS[req.status]}
                        </span>
                      </div>
                      <div className="text-xs text-[#515154]">
                        Tgl Akhir Masa Kerja:{' '}
                        <span className="font-mono font-semibold text-[#1D1D1F]">
                          {req.exitDate}
                        </span>{' '}
                        · Kategori:{' '}
                        <span className="font-medium text-[#1D1D1F]">
                          {MOVE_SHORT_LABELS[req.exitType]}
                        </span>
                        {emp ? ` · Join: ${emp.joinDate}` : ''} · Diajukan oleh:{' '}
                        <span className="font-medium text-[#1D1D1F]">
                          {req.requestedByName}
                        </span>
                      </div>
                      <div className="text-xs text-[#1D1D1F] pt-0.5">
                        <span className="text-[#6E6E73]">Alasan:</span> {req.reason}
                      </div>
                    </div>

                    <div className={`text-xs font-semibold whitespace-nowrap ${statusColor}`}>
                      {statusText}
                    </div>
                  </div>

                  {req.requestStatus === 'pending' && isGeneralAdmin ? (
                    <div className="pt-2.5 border-t border-black/[0.06] flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        maxLength={300}
                        value={noteVal}
                        onChange={(e) =>
                          setNotesByReq((prev) => ({
                            ...prev,
                            [req.id]: e.target.value,
                          }))
                        }
                        placeholder="Catatan General Admin (opsional)..."
                        className="flex-1 min-w-[220px] h-8 px-2.5 text-xs border border-black/[0.12] rounded-[7px] bg-white"
                      />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void onReject(req, noteVal)}
                        className="mac-btn-secondary inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium text-[#D70015] border-[#D70015]/25 hover:bg-[#D70015]/[0.06] cursor-pointer disabled:opacity-50 whitespace-nowrap"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        Tolak
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void onApprove(req, noteVal)}
                        className="mac-btn-primary inline-flex items-center gap-1.5 h-8 px-3.5 text-xs font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap"
                      >
                        <Check className="w-3.5 h-3.5" />
                        Approve Resign
                      </button>
                    </div>
                  ) : req.requestStatus !== 'pending' ? (
                    <div className="pt-2 border-t border-black/[0.06] text-xs text-[#6E6E73]">
                      Diproses oleh{' '}
                      <span className="font-medium text-[#1D1D1F]">
                        {req.reviewedByName || 'General Admin'}
                      </span>
                      {req.reviewNotes ? ` · Catatan: ${req.reviewNotes}` : ''}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}

        <div className="mt-4">
          <NoticeRow
            tone="neutral"
            label="Aturan Pencatatan MP Out"
            text="Setelah General Admin menyetujui pengajuan resign, MP yang tanggal akhir masa kerjanya (LWD) telah terlewati otomatis tercatat sebagai MP Out bulan berjalan di Overview dan dikeluarkan dari hitungan MP aktif."
          />
        </div>
      </Panel>
    </div>
  );
}
