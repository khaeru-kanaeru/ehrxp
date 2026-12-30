import React, { useEffect, useState } from 'react';
import { Plus, Save, Trash2 } from 'lucide-react';
import type { DeptAdminAssignment, PlantConfig, ProcessConfig } from '../types';
import { Panel } from './UiPrimitives';

interface Props {
  config: PlantConfig;
  deptAdmins: DeptAdminAssignment[];
  busy: boolean;
  onSaveDeptAdmin: (input: {
    email: string;
    displayName: string;
    departments: string[];
    active: boolean;
    existsAlready?: boolean;
  }) => Promise<void>;
  onDeleteDeptAdmin: (adminKey: string) => Promise<void>;
  onSaveDepartments: (plantName: string, processes: ProcessConfig[]) => Promise<void>;
}

export function AdminAccessView({
  config,
  deptAdmins,
  busy,
  onSaveDeptAdmin,
  onDeleteDeptAdmin,
  onSaveDepartments,
}: Props) {
  const [plantName, setPlantName] = useState(config.plantName);
  const [processes, setProcesses] = useState<ProcessConfig[]>(config.processes);
  const [newDeptName, setNewDeptName] = useState('');

  // Dept Admin form
  const [daEmail, setDaEmail] = useState('');
  const [daName, setDaName] = useState('');
  const [daDepts, setDaDepts] = useState<string[]>([]);
  const [daActive, setDaActive] = useState(true);
  const [daEditing, setDaEditing] = useState(false);

  useEffect(() => {
    setPlantName(config.plantName);
    setProcesses(JSON.parse(JSON.stringify(config.processes)));
  }, [config]);

  const toggleDept = (name: string) => {
    setDaDepts((prev) =>
      prev.includes(name) ? prev.filter((x) => x !== name) : [...prev, name]
    );
  };

  const handleSubmitDeptAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!daEmail.trim() || daDepts.length === 0) return;
    await onSaveDeptAdmin({
      email: daEmail.trim().toLowerCase(),
      displayName: daName.trim() || daEmail.trim().split('@')[0],
      departments: daDepts,
      active: daActive,
      existsAlready: daEditing,
    });
    setDaEmail('');
    setDaName('');
    setDaDepts([]);
    setDaActive(true);
    setDaEditing(false);
  };

  const handleAddDept = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newDeptName.trim().slice(0, 80);
    if (!clean) return;
    if (processes.some((p) => p.name.toLowerCase() === clean.toLowerCase())) return;
    if (processes.length >= 50) return;

    const id = `proc_${clean.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${Date.now().toString(36).slice(-3)}`;
    setProcesses((prev) => [
      ...prev,
      {
        id,
        name: clean,
        group: 'Direct',
        capacityStream: 'None',
        criticality: 3,
        active: true,
      },
    ]);
    setNewDeptName('');
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-[22px] font-bold text-[#1D1D1F] tracking-tight">
          Akses Admin Dept &amp; Master Departemen
        </h2>
        <p className="text-xs text-[#6E6E73] mt-1">
          Kelola akun Google Admin Dept (read-only + ajukan resign sesuai departemennya) dan daftar departemen plant
        </p>
      </div>

      {/* Dept Admin Management */}
      <Panel
        title="Daftar Admin Departemen"
        subtitle="Admin Dept hanya memiliki akses melihat Database MP departemennya dan mengajukan resign ke General Admin"
      >
        <form
          onSubmit={handleSubmitDeptAdmin}
          className="space-y-3 mb-4 pb-4 border-b border-slate-100"
        >
          <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
            <div className="md:col-span-4">
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Email Google Admin Dept *
              </label>
              <input
                type="email"
                required
                disabled={daEditing}
                maxLength={160}
                value={daEmail}
                onChange={(e) => setDaEmail(e.target.value)}
                placeholder="admin.dept@gmail.com"
                className="w-full h-8 px-2.5 text-xs border border-slate-300 rounded-md disabled:bg-slate-100"
              />
            </div>
            <div className="md:col-span-4">
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Nama Admin Dept
              </label>
              <input
                type="text"
                maxLength={120}
                value={daName}
                onChange={(e) => setDaName(e.target.value)}
                placeholder="Mis: Leader Cutting / Spv QC"
                className="w-full h-8 px-2.5 text-xs border border-slate-300 rounded-md"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Status Akses
              </label>
              <select
                value={daActive ? 'active' : 'inactive'}
                onChange={(e) => setDaActive(e.target.value === 'active')}
                className="w-full h-8 px-2 text-xs border border-slate-300 rounded-md bg-white"
              >
                <option value="active">Aktif</option>
                <option value="inactive">Nonaktif</option>
              </select>
            </div>
            <div className="md:col-span-2 flex gap-1.5">
              <button
                type="submit"
                disabled={busy || !daEmail.trim() || daDepts.length === 0}
                className="mac-btn-primary flex-1 h-8 px-3 text-xs font-semibold cursor-pointer disabled:opacity-40"
              >
                {daEditing ? 'Update' : 'Simpan'}
              </button>
              {daEditing ? (
                <button
                  type="button"
                  onClick={() => {
                    setDaEmail('');
                    setDaName('');
                    setDaDepts([]);
                    setDaActive(true);
                    setDaEditing(false);
                  }}
                  className="mac-btn-secondary h-8 px-2.5 text-xs font-medium cursor-pointer"
                >
                  Batal
                </button>
              ) : null}
            </div>
          </div>

          <div>
            <div className="text-[11px] font-medium text-[#515154] mb-1.5">
              Departemen yang Dikelola ({daDepts.length} dipilih):
            </div>
            <div className="flex flex-wrap gap-2">
              {processes.map((proc) => {
                const checked = daDepts.includes(proc.name);
                return (
                  <label
                    key={proc.id}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-[8px] border cursor-pointer select-none transition-colors ${
                      checked
                        ? 'bg-[#007AFF]/[0.1] border-[#007AFF]/45 text-[#007AFF] font-medium'
                        : 'bg-white border-black/[0.1] text-[#515154] hover:bg-black/[0.03]'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleDept(proc.name)}
                      className="rounded accent-[#007AFF]"
                    />
                    <span>{proc.name}</span>
                  </label>
                );
              })}
            </div>
          </div>
        </form>

        {deptAdmins.length === 0 ? (
          <div className="py-6 text-center text-xs text-[#6E6E73] border border-dashed border-black/[0.12] rounded-[10px] bg-[#F5F5F7]/60">
            Belum ada Admin Departemen terdaftar.
          </div>
        ) : (
          <div className="overflow-x-auto border border-black/[0.08] rounded-[10px]">
            <table className="w-full text-xs border-collapse">
              <thead className="bg-[#F7F7F9] border-b border-black/[0.07] text-[#6E6E73]">
                <tr>
                  <th className="text-left font-semibold px-3 py-2.5">Nama</th>
                  <th className="text-left font-semibold px-3 py-2.5">Email Google</th>
                  <th className="text-left font-semibold px-3 py-2.5">Departemen</th>
                  <th className="text-left font-semibold px-3 py-2.5">Status</th>
                  <th className="text-right font-semibold px-3 py-2.5">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.05]">
                {deptAdmins.map((da) => (
                  <tr key={da.id} className="hover:bg-[#007AFF]/[0.04] transition-colors">
                    <td className="px-3 py-2 font-medium text-[#1D1D1F] whitespace-nowrap">
                      {da.displayName}
                    </td>
                    <td className="px-3 py-2 font-mono text-[#515154] whitespace-nowrap">
                      {da.email}
                    </td>
                    <td className="px-3 py-2 text-[#515154]">
                      {da.departments.join(' · ')}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap font-semibold">
                      <span className={da.active ? 'text-[#1D8348]' : 'text-[#8E8E93]'}>
                        {da.active ? 'Aktif' : 'Nonaktif'}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setDaEmail(da.email);
                            setDaName(da.displayName);
                            setDaDepts(da.departments);
                            setDaActive(da.active);
                            setDaEditing(true);
                          }}
                          className="text-xs font-medium text-[#007AFF] hover:underline cursor-pointer"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void onDeleteDeptAdmin(da.id)}
                          className="p-1 text-[#D70015] hover:bg-[#FF3B30]/10 rounded-[6px] cursor-pointer disabled:opacity-40"
                          title="Hapus Admin Dept"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {/* Master Department List */}
      <Panel
        title="Master Daftar Departemen / Section"
        subtitle={`Total ${processes.length} departemen aktif · Digunakan untuk pemetaan Input MP In, Mutasi Section, dan Matrix Overview`}
        action={
          <button
            type="button"
            disabled={busy}
            onClick={() => void onSaveDepartments(plantName, processes)}
            className="mac-btn-primary inline-flex h-8 items-center gap-1.5 px-3.5 text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5" />
            Simpan Daftar Dept
          </button>
        }
      >
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 mb-4 pb-4 border-b border-black/[0.06] items-end">
          <div className="md:col-span-4">
            <label className="block text-[11px] font-medium text-[#515154] mb-1">
              Nama Plant
            </label>
            <input
              type="text"
              maxLength={120}
              value={plantName}
              onChange={(e) => setPlantName(e.target.value)}
              className="w-full h-8 px-2.5 text-xs border border-black/[0.12] rounded-[7px] bg-white"
            />
          </div>
          <form onSubmit={handleAddDept} className="md:col-span-8 flex items-end gap-2">
            <div className="flex-1">
              <label className="block text-[11px] font-medium text-[#515154] mb-1">
                Tambah Departemen Baru
              </label>
              <input
                type="text"
                maxLength={80}
                value={newDeptName}
                onChange={(e) => setNewDeptName(e.target.value)}
                placeholder="Mis: Sub-Assy Export / HRD / Warehouse"
                className="w-full h-8 px-2.5 text-xs border border-black/[0.12] rounded-[7px] bg-white"
              />
            </div>
            <button
              type="submit"
              disabled={!newDeptName.trim()}
              className="mac-btn-primary h-8 inline-flex items-center gap-1 px-3 text-xs font-semibold cursor-pointer disabled:opacity-40"
            >
              <Plus className="w-3.5 h-3.5" />
              Tambah
            </button>
          </form>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
          {processes.map((p, idx) => (
            <div
              key={p.id}
              className="flex items-center justify-between gap-2 px-2.5 py-1.5 border border-black/[0.08] rounded-[9px] bg-[#F5F5F7]/70"
            >
              <input
                type="text"
                maxLength={80}
                value={p.name}
                onChange={(e) =>
                  setProcesses((prev) =>
                    prev.map((item, i) =>
                      i === idx ? { ...item, name: e.target.value } : item
                    )
                  )
                }
                className="flex-1 h-7 px-2 text-xs font-medium bg-white border border-black/[0.09] rounded-[6px]"
              />
              <button
                type="button"
                disabled={processes.length <= 1}
                onClick={() =>
                  setProcesses((prev) => prev.filter((_, i) => i !== idx))
                }
                className="p-1 text-[#D70015] hover:bg-[#FF3B30]/10 rounded-[6px] cursor-pointer disabled:opacity-30"
                title="Hapus departemen"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      </Panel>
    </div>
  );
}
