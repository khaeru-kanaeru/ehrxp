import React from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

export type Tone = 'neutral' | 'good' | 'warn' | 'bad';

export function KpiTile({
  label,
  value,
  foot,
  tone = 'neutral',
}: {
  label: string;
  value: string;
  foot?: string;
  tone?: Tone;
}) {
  const toneColor =
    tone === 'good'
      ? 'text-[#1D8348]'
      : tone === 'warn'
        ? 'text-[#B25000]'
        : tone === 'bad'
          ? 'text-[#D70015]'
          : 'text-[#1D1D1F]';

  return (
    <div className="mac-tile px-4 py-3.5 flex flex-col justify-between min-h-[98px]">
      <div className="text-xs font-medium text-[#6E6E73] leading-snug">{label}</div>
      <div
        className={`mt-1.5 text-[26px] font-semibold font-mono tabular-nums tracking-tight leading-none ${toneColor}`}
      >
        {value}
      </div>
      {foot ? (
        <div className="mt-2 text-[11px] text-[#6E6E73] leading-snug truncate" title={foot}>
          {foot}
        </div>
      ) : null}
    </div>
  );
}

export function Panel({
  title,
  subtitle,
  action,
  children,
  className = '',
}: {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`mac-window-card p-5 print-avoid-break ${className}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3 mb-4 pb-3.5 border-b border-black/[0.06]">
        <div>
          <h3 className="text-[15px] font-semibold text-[#1D1D1F] tracking-tight">{title}</h3>
          {subtitle ? (
            <p className="text-xs text-[#6E6E73] mt-0.5 leading-relaxed">{subtitle}</p>
          ) : null}
        </div>
        {action ? <div className="flex items-center gap-2 shrink-0">{action}</div> : null}
      </div>
      {children}
    </section>
  );
}

export function NoticeRow({
  tone = 'neutral',
  label,
  text,
}: {
  tone?: Tone;
  label: string;
  text: string;
}) {
  const styles =
    tone === 'good'
      ? 'border-[#34C759]/25 bg-[#34C759]/[0.07] text-[#1D1D1F]'
      : tone === 'warn'
        ? 'border-[#FF9500]/30 bg-[#FF9500]/[0.08] text-[#1D1D1F]'
        : tone === 'bad'
          ? 'border-[#FF3B30]/25 bg-[#FF3B30]/[0.07] text-[#1D1D1F]'
          : 'border-black/[0.08] bg-black/[0.025] text-[#515154]';

  const labelTone =
    tone === 'good'
      ? 'text-[#1D8348]'
      : tone === 'warn'
        ? 'text-[#B25000]'
        : tone === 'bad'
          ? 'text-[#D70015]'
          : 'text-[#1D1D1F]';

  return (
    <div className={`border rounded-[10px] px-3.5 py-2.5 text-xs leading-relaxed ${styles}`}>
      <span className={`font-semibold mr-1.5 ${labelTone}`}>{label} ·</span>
      <span>{text}</span>
    </div>
  );
}

export interface ToastItem {
  id: number;
  tone: Tone;
  message: string;
}

export function ToastStack({
  toasts,
  onDismiss,
}: {
  toasts: ToastItem[];
  onDismiss: (id: number) => void;
}) {
  if (toasts.length === 0) return null;
  return (
    <div className="fixed top-[68px] right-5 z-50 flex flex-col gap-2.5 max-w-sm w-full no-print">
      {toasts.map((t) => (
        <div
          key={t.id}
          role="status"
          className="bg-white/88 backdrop-blur-2xl border border-black/[0.08] shadow-[0_12px_36px_rgba(0,0,0,0.12),0_2px_6px_rgba(0,0,0,0.06)] rounded-2xl px-4 py-3 flex items-start gap-3 text-sm text-[#1D1D1F]"
        >
          {t.tone === 'good' ? (
            <CheckCircle2 className="w-4 h-4 text-[#1D8348] shrink-0 mt-0.5" />
          ) : t.tone === 'bad' || t.tone === 'warn' ? (
            <AlertCircle
              className={`w-4 h-4 shrink-0 mt-0.5 ${
                t.tone === 'bad' ? 'text-[#D70015]' : 'text-[#B25000]'
              }`}
            />
          ) : (
            <Info className="w-4 h-4 text-[#007AFF] shrink-0 mt-0.5" />
          )}
          <span className="flex-1 leading-snug text-xs font-medium text-[#1D1D1F]">
            {t.message}
          </span>
          <button
            type="button"
            onClick={() => onDismiss(t.id)}
            aria-label="Tutup notifikasi"
            className="text-black/35 hover:text-black/70 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      ))}
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Konfirmasi',
  danger = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 bg-black/25 backdrop-blur-[6px] flex items-center justify-center p-4 no-print"
      role="dialog"
      aria-modal="true"
    >
      <div className="mac-sheet max-w-md w-full p-6">
        <h3 className="text-base font-semibold text-[#1D1D1F] tracking-tight">{title}</h3>
        <p className="mt-2 text-[13px] text-[#515154] leading-relaxed">{message}</p>
        <div className="mt-6 flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onCancel}
            className="mac-btn-secondary px-4 py-2 text-xs font-medium cursor-pointer"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`px-4 py-2 text-xs font-semibold cursor-pointer ${
              danger ? 'mac-btn-danger' : 'mac-btn-primary'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
