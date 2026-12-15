'use client';

import React from 'react';

const TONE_BADGE: Record<string, string> = {
  blue: 'bg-blue-50/90 text-blue-700 border-blue-200/70',
  emerald: 'bg-emerald-50/90 text-emerald-700 border-emerald-200/70',
  amber: 'bg-amber-50/90 text-amber-700 border-amber-200/70',
  violet: 'bg-violet-50/90 text-violet-700 border-violet-200/70',
  cyan: 'bg-cyan-50/90 text-cyan-700 border-cyan-200/70',
  rose: 'bg-rose-50/90 text-rose-700 border-rose-200/70',
  slate: 'bg-slate-100/80 text-slate-600 border-slate-200/70',
};

const TONE_DOT: Record<string, string> = {
  blue: 'bg-blue-500',
  emerald: 'bg-emerald-500',
  amber: 'bg-amber-500',
  violet: 'bg-violet-500',
  cyan: 'bg-cyan-500',
  rose: 'bg-rose-500',
  slate: 'bg-slate-400',
};

const TONE_STROKE: Record<string, string> = {
  blue: '#3B82F6',
  emerald: '#10B981',
  amber: '#F59E0B',
  violet: '#8B5CF6',
  cyan: '#06B6D4',
  rose: '#F43F5E',
  slate: '#64748B',
};

export const SwanUI = {
  Card: ({
    children,
    className = '',
    onClick,
  }: {
    children?: React.ReactNode;
    className?: string;
    onClick?: () => void;
  }) => (
    <div
      onClick={onClick}
      className={`rounded-[20px] border border-slate-200/75 bg-white/92 shadow-[0_12px_36px_-20px_rgba(15,23,42,0.12)] backdrop-blur-md transition-all ${
        onClick ? 'cursor-pointer hover:-translate-y-0.5 hover:shadow-[0_18px_40px_-18px_rgba(15,23,42,0.16)]' : ''
      } ${className}`}
    >
      {children}
    </div>
  ),

  Badge: ({
    children,
    tone = 'slate',
    className = '',
  }: {
    children?: React.ReactNode;
    tone?: string;
    className?: string;
  }) => (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${
        TONE_BADGE[tone] || TONE_BADGE.slate
      } ${className}`}
    >
      {children}
    </span>
  ),

  StatusDot: ({
    tone = 'emerald',
    pulse = false,
  }: {
    tone?: string;
    pulse?: boolean;
  }) => (
    <span className="relative inline-flex h-2 w-2 shrink-0">
      {pulse && (
        <span
          className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-50 ${
            TONE_DOT[tone] || TONE_DOT.emerald
          }`}
        />
      )}
      <span
        className={`relative inline-flex h-2 w-2 rounded-full ${
          TONE_DOT[tone] || TONE_DOT.emerald
        }`}
      />
    </span>
  ),

  Metric: ({
    label,
    value,
    sub,
    tone = 'slate',
  }: {
    label: string;
    value: string | number;
    sub?: string;
    tone?: string;
  }) => (
    <div className="flex flex-col gap-0.5">
      <span className="text-[11px] tracking-wide text-slate-400">{label}</span>
      <span className="text-[28px] font-light tracking-tight text-slate-800 tabular-nums leading-none">
        {value}
      </span>
      {sub && (
        <span className="mt-1 flex items-center gap-1.5 text-[11px] text-slate-500">
          <SwanUI.StatusDot tone={tone} />
          {sub}
        </span>
      )}
    </div>
  ),

  ProgressBar: ({
    percent = 0,
    tone = 'blue',
    className = '',
  }: {
    percent?: number;
    tone?: string;
    className?: string;
  }) => {
    const clamped = Math.max(0, Math.min(100, Number(percent) || 0));
    return (
      <div className={`h-[3px] w-full overflow-hidden rounded-full bg-slate-100 ${className}`}>
        <div
          className="h-full rounded-full transition-all duration-500"
          style={{
            width: `${clamped}%`,
            backgroundColor: TONE_STROKE[tone] || TONE_STROKE.blue,
          }}
        />
      </div>
    );
  },

  ProgressRing: ({
    percent,
    value,
    size = 44,
    tone = 'emerald',
    label,
    showLabel = true,
  }: {
    percent?: number;
    value?: number;
    size?: number;
    tone?: string;
    label?: string;
    showLabel?: boolean;
  }) => {
    const raw = percent ?? value ?? 0;
    const clamped = Math.max(0, Math.min(100, Number(raw) || 0));
    const r = (size - 6) / 2;
    const c = 2 * Math.PI * r;
    const offset = c - (clamped / 100) * c;
    return (
      <div className="relative inline-flex items-center justify-center" style={{ width: size, height: size }}>
        <svg width={size} height={size} className="-rotate-90">
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke="#E2E8F0"
            strokeWidth={2.5}
          />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={TONE_STROKE[tone] || TONE_STROKE.emerald}
            strokeWidth={2.5}
            strokeLinecap="round"
            strokeDasharray={c}
            strokeDashoffset={offset}
          />
        </svg>
        {showLabel && label !== '' && (
          <span className="absolute text-[10px] font-medium text-slate-700 tabular-nums">
            {label ?? `${Math.round(clamped)}%`}
          </span>
        )}
      </div>
    );
  },

  Pill: ({
    children,
    active = false,
    onClick,
  }: {
    children?: React.ReactNode;
    active?: boolean;
    onClick?: () => void;
  }) => (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-full border px-3 py-1 text-[11.5px] transition-all ${
        active
          ? 'border-slate-900 bg-slate-900 text-white shadow-sm'
          : 'border-slate-200/80 bg-white/85 text-slate-600 hover:border-slate-300 hover:bg-white'
      }`}
    >
      {children}
    </button>
  ),

  Empty: ({ title, hint }: { title: string; hint?: string }) => (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-200/90 bg-white/60 px-6 py-10 text-center">
      <div className="text-[13px] font-medium text-slate-600">{title}</div>
      {hint && <div className="mt-1 text-[11.5px] text-slate-400">{hint}</div>}
    </div>
  ),
};
