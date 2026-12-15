'use client';

import React from 'react';
import type { TaskStatus } from '@/lib/moot-studio-types';

export const PLANE_STATUS_META: Record<
  TaskStatus,
  { label: string; shortLabel: string; color: string; bg: string; border: string }
> = {
  backlog: {
    label: '待对齐 · Backlog',
    shortLabel: '待对齐',
    color: '#71717a',
    bg: '#f4f4f5',
    border: '#e4e4e7',
  },
  ready: {
    label: '可认领 · Todo',
    shortLabel: '可认领',
    color: '#3f76ff',
    bg: '#eff4ff',
    border: '#c7d8ff',
  },
  in_progress: {
    label: '进行中 · In Progress',
    shortLabel: '进行中',
    color: '#d97706',
    bg: '#fef3c7',
    border: '#fde68a',
  },
  review_or_blocked: {
    label: '阻塞 · 验收',
    shortLabel: '阻塞·验收',
    color: '#dc2626',
    bg: '#fef2f2',
    border: '#fecaca',
  },
  done: {
    label: '已完成 · Done',
    shortLabel: '已完成',
    color: '#16a34a',
    bg: '#f0fdf4',
    border: '#bbf7d0',
  },
};

export function PlaneStatusIcon({
  status,
  className = 'h-3.5 w-3.5 shrink-0',
}: {
  status: TaskStatus;
  className?: string;
}) {
  if (status === 'backlog') {
    return (
      <svg viewBox="0 0 16 16" fill="none" className={className}>
        <circle
          cx="8"
          cy="8"
          r="6"
          stroke="#a1a1aa"
          strokeWidth="1.5"
          strokeDasharray="2.5 2.5"
        />
      </svg>
    );
  }
  if (status === 'ready') {
    return (
      <svg viewBox="0 0 16 16" fill="none" className={className}>
        <circle cx="8" cy="8" r="6" stroke="#3f76ff" strokeWidth="1.6" />
      </svg>
    );
  }
  if (status === 'in_progress') {
    return (
      <svg viewBox="0 0 16 16" fill="none" className={className}>
        <circle cx="8" cy="8" r="6" stroke="#f59e0b" strokeWidth="1.5" />
        <path d="M8 3.2A4.8 4.8 0 0 1 12.8 8H8V3.2Z" fill="#f59e0b" />
        <path d="M8 12.8A4.8 4.8 0 0 1 3.2 8H8v4.8Z" fill="#f59e0b" fillOpacity="0.35" />
      </svg>
    );
  }
  if (status === 'review_or_blocked') {
    return (
      <svg viewBox="0 0 16 16" fill="none" className={className}>
        <circle cx="8" cy="8" r="6" stroke="#ef4444" strokeWidth="1.5" />
        <path d="M8 5v3.4" stroke="#ef4444" strokeWidth="1.6" strokeLinecap="round" />
        <circle cx="8" cy="10.9" r="0.9" fill="#ef4444" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className}>
      <circle cx="8" cy="8" r="6.5" fill="#16a34a" />
      <path
        d="M5.2 8.2L7.1 10.1L10.9 6.1"
        stroke="#ffffff"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
