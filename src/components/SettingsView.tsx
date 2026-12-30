import React, { useEffect, useState } from 'react';
import { Database, Loader2, RefreshCw, RotateCcw, Save, Trash2 } from 'lucide-react';
import { DEFAULT_SETTINGS, STATUS_KEYS, STATUS_LABELS } from '../data/baseline';
import type { PlantConfig, PlantSettings, StatusKey } from '../types';
import { ConfirmDialog, Panel } from './UiPrimitives';

interface Props {
  config: PlantConfig;
  employeeCount: number;
  busy: boolean;
  clearProgress: string | null;
  onSaveSettings: (settings: PlantSettings) => Promise<void>;
  onResetAndSeedSample: () => Promise<void>;
  onClearAllData: () => Promise<void>;
  onForceFullSync: () => Promise<void>;
}

export function SettingsView({
  config,
  employeeCount,
  busy,
  clearProgress,
  onSaveSettings,
  onResetAndSeedSample,
  onClearAllData,
  onForceFullSync,
}: Props) {
  const [draft, setDraft] = useState<PlantSettings>(() =>
    JSON.parse(JSON.stringify(config.settings || DEFAULT_SETTINGS))
  );
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);

  useEffect(() => {
    setDraft(JSON.parse(JSON.stringify(config.settings || DEFAULT_SETTINGS)));
  }, [config.settings]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    await onSaveSettings(draft);
  };

  const updateSalary = (k: StatusKey, val: number) => {
    setDraft((prev) => ({
      ...prev,
      cost: {
        ...prev.cost,
        salary: { ...prev.cost.salary, [k]: Math.max(0, val) },
      },
    }));
  };

  const updateStatusCost = (
    k: StatusKey,
    field: 'recruitment' | 'onboarding' | 'trainingHours' | 'trainingMaterial' | 'separation',
    val: number
  ) => {
    setDraft((prev) => ({
      ...prev,
      cost: {
        ...prev.cost,
        status: {
          ...prev.cost.status,
          [k]: {
            ...prev.cost.status[k],
            [field]: Math.max(0, val),
          },
        },
      },
    }));
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <div className="text-xs font-semibold text-[#007AFF]">
            Administrasi Sistem · Konfigurasi Analitik
          </div>
          <h1 className="text-[22px] font-bold text-[#1D1D1F] tracking-tight mt-0.5">
            Parameter Setting &amp; Sample Data
          </h1>
          <p className="text-xs text-[#6E6E73] mt-1">
            Atur target kurva skill ramp-up, rate kapasitas produksi, struktur gaji &amp; biaya turnover, atau muat ulang sample Database MP.
          </p>
        </div>

        <button
          type="button"
          onClick={handleSave}
          disabled={busy}
          className="mac-btn-primary inline-flex h-8 items-center gap-1.5 px-4 text-xs font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap"
        >
          <Save className="w-3.5 h-3.5" />
          {busy ? 'Menyimpan...' : 'Simpan Semua Parameter'}
        </button>
      </div>

      {/* Database Maintenance: Clear All or Seed Unified Sample */}
      <Panel
        title="Pemeliharaan Database MP Cloud"
        subtitle={`Saat ini tersimpan ${employeeCount} record di Database MP cloud`}
      >
        <div className="space-y-3 text-xs">
          {clearProgress ? (
            <div className="flex items-center gap-2 px-3 py-2.5 bg-[#FF9500]/[0.09] border border-[#FF9500]/25 rounded-[10px] text-[#B25000] font-medium">
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              <span>{clearProgress}</span>
            </div>
          ) : null}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="text-[#515154] leading-relaxed max-w-2xl">
              Anda dapat mengosongkan seluruh data MP yang telah diinput (karyawan, resign, mutasi, log MP In/Out) secara bertahap tanpa freeze, atau memuat ulang{' '}
              <strong className="text-[#1D1D1F]">64 karyawan Database MP sample</strong>.
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={busy}
                onClick={() => void onForceFullSync()}
                className="mac-btn-secondary inline-flex h-8 items-center justify-center gap-1.5 px-3 text-xs font-medium cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Bersihkan Cache &amp; Sync Penuh
              </button>
              {employeeCount > 0 ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmClearOpen(true)}
                  className="mac-btn-secondary inline-flex h-8 items-center justify-center gap-1.5 px-3.5 text-xs font-semibold text-[#D70015] border-[#D70015]/25 hover:bg-[#D70015]/[0.06] cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Kosongkan Semua Data MP
                </button>
              ) : null}
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmResetOpen(true)}
                className="mac-btn-secondary inline-flex h-8 items-center justify-center gap-1.5 px-3.5 text-xs font-semibold text-[#007AFF] cursor-pointer disabled:opacity-50 whitespace-nowrap"
              >
                <Database className="w-3.5 h-3.5" />
                Reset &amp; Muat Sample Database MP
              </button>
            </div>
          </div>
        </div>
      </Panel>

      <form onSubmit={handleSave} className="space-y-6">
        {/* Capacity & Risk Thresholds */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <Panel
            title="Parameter Kapasitas Produksi"
            subtitle="Digunakan pada modul Production Capacity & What-If Simulator"
          >
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block text-slate-600 font-medium mb-1">
                  Output Rate (Circuit / Jam / MP)
                </label>
                <input
                  type="number"
                  step={0.1}
                  min={0.1}
                  value={draft.capacity.ratePerHour}
                  onChange={(e) =>
                    setDraft((p) => ({
                      ...p,
                      capacity: { ...p.capacity, ratePerHour: Number(e.target.value) || 0 },
                    }))
                  }
                  className="w-full h-9 px-2.5 border border-slate-300 rounded-md font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-600 font-medium mb-1">
                  Jam Kerja / Hari
                </label>
                <input
                  type="number"
                  min={1}
                  max={24}
                  value={draft.capacity.hoursPerDay}
                  onChange={(e) =>
                    setDraft((p) => ({
                      ...p,
                      capacity: { ...p.capacity, hoursPerDay: Number(e.target.value) || 8 },
                    }))
                  }
                  className="w-full h-9 px-2.5 border border-slate-300 rounded-md font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-600 font-medium mb-1">
                  Default Hari Kerja / Bulan
                </label>
                <input
                  type="number"
                  min={1}
                  max={31}
                  value={draft.capacity.defaultWorkingDays}
                  onChange={(e) =>
                    setDraft((p) => ({
                      ...p,
                      capacity: {
                        ...p.capacity,
                        defaultWorkingDays: Number(e.target.value) || 21,
                      },
                    }))
                  }
                  className="w-full h-9 px-2.5 border border-slate-300 rounded-md font-mono"
                />
              </div>
              <div className="flex items-end pb-2">
                <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.capacity.linkedToSkillRamp}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        capacity: { ...p.capacity, linkedToSkillRamp: e.target.checked },
                      }))
                    }
                    className="rounded border-slate-300"
                  />
                  Kapasitas mengikuti kurva Skill Ramp
                </label>
              </div>
            </div>
          </Panel>

          <Panel
            title="Target Skill Ramp-Up &amp; Ambang Risiko"
            subtitle="Target skill (%) berdasarkan masa kerja operator"
          >
            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-5 gap-2">
                {draft.skillBands.map((b, idx) => (
                  <div key={b.label}>
                    <label className="block text-[11px] text-slate-500 mb-1 truncate">
                      {b.label}
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={b.target}
                      onChange={(e) => {
                        const val = Math.max(0, Math.min(100, Number(e.target.value) || 0));
                        setDraft((p) => {
                          const nextBands = p.skillBands.slice();
                          nextBands[idx] = { ...nextBands[idx], target: val };
                          return { ...p, skillBands: nextBands };
                        });
                      }}
                      className="w-full h-9 px-2 border border-slate-300 rounded-md font-mono text-right"
                    />
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-3 pt-1">
                <div>
                  <label className="block text-slate-600 font-medium mb-1">
                    Batas Risiko MP &lt;6 Bulan (%)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={draft.thresholdUnder6}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        thresholdUnder6: Number(e.target.value) || 0,
                      }))
                    }
                    className="w-full h-9 px-2.5 border border-slate-300 rounded-md font-mono"
                  />
                </div>
                <div>
                  <label className="block text-slate-600 font-medium mb-1">
                    Batas Alert Gap Skill (%)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={draft.thresholdSkillGap}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        thresholdSkillGap: Number(e.target.value) || 0,
                      }))
                    }
                    className="w-full h-9 px-2.5 border border-slate-300 rounded-md font-mono"
                  />
                </div>
              </div>
            </div>
          </Panel>
        </div>

        {/* Workforce Cost & Salary Structure */}
        <Panel
          title="Struktur Gaji &amp; Biaya Workforce (Rp)"
          subtitle="Digunakan pada modul Workforce Cost & proyeksi payroll What-If"
          action={
            <button
              type="button"
              onClick={() =>
                setDraft((p) => ({
                  ...p,
                  cost: JSON.parse(JSON.stringify(DEFAULT_SETTINGS.cost)),
                }))
              }
              className="mac-btn-secondary inline-flex h-8 items-center gap-1.5 px-2.5 text-xs font-medium cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Isi Default Purwakarta
            </button>
          }
        >
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs mb-5 pb-4 border-b border-slate-100">
            <div>
              <label className="block text-slate-600 font-medium mb-1">
                Nilai / Circuit (Rp)
              </label>
              <input
                type="number"
                min={0}
                value={draft.cost.valuePerCircuit}
                onChange={(e) =>
                  setDraft((p) => ({
                    ...p,
                    cost: { ...p.cost, valuePerCircuit: Number(e.target.value) || 0 },
                  }))
                }
                className="w-full h-9 px-2.5 border border-slate-300 rounded-md font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-600 font-medium mb-1">
                Burden Gaji / BPJS (%)
              </label>
              <input
                type="number"
                min={0}
                max={100}
                value={draft.cost.salaryBurdenPct}
                onChange={(e) =>
                  setDraft((p) => ({
                    ...p,
                    cost: { ...p.cost, salaryBurdenPct: Number(e.target.value) || 0 },
                  }))
                }
                className="w-full h-9 px-2.5 border border-slate-300 rounded-md font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-600 font-medium mb-1">
                Tarif Trainer / Jam (Rp)
              </label>
              <input
                type="number"
                min={0}
                value={draft.cost.trainerCostPerHour}
                onChange={(e) =>
                  setDraft((p) => ({
                    ...p,
                    cost: { ...p.cost, trainerCostPerHour: Number(e.target.value) || 0 },
                  }))
                }
                className="w-full h-9 px-2.5 border border-slate-300 rounded-md font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-600 font-medium mb-1">
                Tarif Lembur / Jam (Rp)
              </label>
              <input
                type="number"
                min={0}
                value={draft.cost.otCostPerHour}
                onChange={(e) =>
                  setDraft((p) => ({
                    ...p,
                    cost: { ...p.cost, otCostPerHour: Number(e.target.value) || 0 },
                  }))
                }
                className="w-full h-9 px-2.5 border border-slate-300 rounded-md font-mono"
              />
            </div>
            <div>
              <label className="block text-slate-600 font-medium mb-1">
                Default Vacancy (Hari)
              </label>
              <input
                type="number"
                min={0}
                value={draft.cost.defaultVacancyDays}
                onChange={(e) =>
                  setDraft((p) => ({
                    ...p,
                    cost: { ...p.cost, defaultVacancyDays: Number(e.target.value) || 0 },
                  }))
                }
                className="w-full h-9 px-2.5 border border-slate-300 rounded-md font-mono"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 text-left">
                  <th className="py-2 pr-3 font-semibold">Status Kerja</th>
                  <th className="py-2 px-2 font-semibold text-right">Gaji Pokok / Bln</th>
                  <th className="py-2 px-2 font-semibold text-right">Rekrutmen</th>
                  <th className="py-2 px-2 font-semibold text-right">Onboarding</th>
                  <th className="py-2 px-2 font-semibold text-right">Jam Training</th>
                  <th className="py-2 pl-2 font-semibold text-right">Separation (Exit)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {STATUS_KEYS.map((k) => (
                  <tr key={k}>
                    <td className="py-1.5 pr-3 font-medium text-slate-900">
                      {STATUS_LABELS[k]}
                    </td>
                    <td className="py-1.5 px-2">
                      <input
                        type="number"
                        min={0}
                        step={50000}
                        value={draft.cost.salary[k]}
                        onChange={(e) => updateSalary(k, Number(e.target.value) || 0)}
                        className="w-full h-8 px-2 border border-slate-300 rounded font-mono text-right"
                      />
                    </td>
                    <td className="py-1.5 px-2">
                      <input
                        type="number"
                        min={0}
                        step={50000}
                        value={draft.cost.status[k].recruitment}
                        onChange={(e) =>
                          updateStatusCost(k, 'recruitment', Number(e.target.value) || 0)
                        }
                        className="w-full h-8 px-2 border border-slate-300 rounded font-mono text-right"
                      />
                    </td>
                    <td className="py-1.5 px-2">
                      <input
                        type="number"
                        min={0}
                        step={50000}
                        value={draft.cost.status[k].onboarding}
                        onChange={(e) =>
                          updateStatusCost(k, 'onboarding', Number(e.target.value) || 0)
                        }
                        className="w-full h-8 px-2 border border-slate-300 rounded font-mono text-right"
                      />
                    </td>
                    <td className="py-1.5 px-2">
                      <input
                        type="number"
                        min={0}
                        value={draft.cost.status[k].trainingHours}
                        onChange={(e) =>
                          updateStatusCost(k, 'trainingHours', Number(e.target.value) || 0)
                        }
                        className="w-full h-8 px-2 border border-slate-300 rounded font-mono text-right"
                      />
                    </td>
                    <td className="py-1.5 pl-2">
                      <input
                        type="number"
                        min={0}
                        step={50000}
                        value={draft.cost.status[k].separation}
                        onChange={(e) =>
                          updateStatusCost(k, 'separation', Number(e.target.value) || 0)
                        }
                        className="w-full h-8 px-2 border border-slate-300 rounded font-mono text-right"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      </form>

      <ConfirmDialog
        open={confirmResetOpen}
        title="Hapus Data Lama & Muat Sample Database MP?"
        message="Seluruh data karyawan, resign, mutasi, dan log lama akan dihapus lalu diganti dengan 64 data sample Database MP baru yang realistis."
        confirmLabel="Ya, Reset & Muat Sample Baru"
        danger={true}
        onCancel={() => setConfirmResetOpen(false)}
        onConfirm={() => {
          setConfirmResetOpen(false);
          void onResetAndSeedSample();
        }}
      />

      <ConfirmDialog
        open={confirmClearOpen}
        title="Kosongkan Seluruh Data MP dari Database?"
        message={`Semua ${employeeCount} data karyawan, pengajuan resign, riwayat mutasi, log MP In/Out, dan kohort akan dihapus permanen dalam batch aman. Daftar departemen, parameter setting, dan Admin Dept tetap tersimpan.`}
        confirmLabel="Ya, Hapus Semua Data MP"
        danger={true}
        onCancel={() => setConfirmClearOpen(false)}
        onConfirm={() => {
          setConfirmClearOpen(false);
          void onClearAllData();
        }}
      />
    </div>
  );
}
