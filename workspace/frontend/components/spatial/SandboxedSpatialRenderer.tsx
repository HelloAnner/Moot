'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { transform } from 'sucrase';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  BookOpen,
  Boxes,
  Bug,
  Check,
  CheckCircle2,
  Clock,
  Compass,
  Cpu,
  Database,
  FileText,
  Filter,
  Flame,
  Gauge,
  GitBranch,
  GitCommitHorizontal,
  GitPullRequest,
  Inbox,
  Kanban,
  Layers,
  Lock,
  Radio,
  RefreshCw,
  Rocket,
  Search,
  ShieldCheck,
  Sparkles,
  Tag,
  Terminal,
  User,
  Webhook,
  XCircle,
  Zap,
} from 'lucide-react';
import type { ComponentBlueprint, NodeRecord } from '@/lib/moot-studio-types';
import { SwanUI } from './SwanUI';

const BASE_ICONS: Record<string, React.ComponentType<any>> = {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  BookOpen,
  Boxes,
  Bug,
  Check,
  CheckCircle2,
  Clock,
  Compass,
  Cpu,
  Database,
  FileText,
  Filter,
  Flame,
  Gauge,
  GitBranch,
  GitCommitHorizontal,
  GitPullRequest,
  Inbox,
  Kanban,
  Layers,
  Lock,
  Radio,
  RefreshCw,
  Rocket,
  Search,
  ShieldCheck,
  Sparkles,
  Tag,
  Terminal,
  User,
  Webhook,
  XCircle,
  Zap,
};

// Proxy so any unknown Lucide icon name gracefully falls back to Sparkles instead of crashing
const SAFE_ICONS = new Proxy(BASE_ICONS, {
  get(target, prop: string) {
    return target[prop] || Sparkles;
  },
});

const FORBIDDEN_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /\bwindow\b/, label: 'window' },
  { re: /\bdocument\b/, label: 'document' },
  { re: /\bglobalThis\b/, label: 'globalThis' },
  { re: /\bfetch\s*\(/, label: 'fetch' },
  { re: /\bXMLHttpRequest\b/, label: 'XMLHttpRequest' },
  { re: /\bWebSocket\b/, label: 'WebSocket' },
  { re: /\blocalStorage\b/, label: 'localStorage' },
  { re: /\bsessionStorage\b/, label: 'sessionStorage' },
  { re: /\beval\s*\(/, label: 'eval' },
  { re: /\bnew\s+Function\b/, label: 'Function' },
  { re: /\bimport\s*\(/, label: 'dynamic import' },
];

type CompiledComponent = React.ComponentType<SpatialSandboxProps>;

const COMPILE_CACHE = new Map<string, { component?: CompiledComponent; error?: string }>();

export interface SpatialSandboxProps {
  node: {
    id: string;
    title: string;
    subtitle?: string;
    accent?: string;
    config?: Record<string, any>;
  };
  blueprint: ComponentBlueprint;
  records: NodeRecord[];
  connector?: Record<string, any>;
  stats: {
    total: number;
    byStatus: Record<string, number>;
    byGroup: Record<string, number>;
  };
  mode: 'surface' | 'interior';
  isPreview?: boolean;
  onEnter?: () => void;
  onSelectRecord?: (record: NodeRecord) => void;
  onSyncConnector?: () => void;
}

function hashCode(str: string): string {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function compileSandboxedJsx(
  cacheKey: string,
  rawCode: string,
  mode: 'surface' | 'interior'
): { component?: CompiledComponent; error?: string } {
  const cached = COMPILE_CACHE.get(cacheKey);
  if (cached) return cached;

  const trimmed = rawCode.trim();
  if (!trimmed) {
    return { error: 'empty' };
  }

  for (const rule of FORBIDDEN_PATTERNS) {
    if (rule.re.test(trimmed)) {
      const result = { error: `沙箱安全护栏已拦截受限标识符：${rule.label}` };
      COMPILE_CACHE.set(cacheKey, result);
      return result;
    }
  }

  // Strip accidental markdown fences or import/export keywords from LLM output
  const cleaned = trimmed
    .replace(/^```(?:tsx|jsx|ts|js)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .replace(/^\s*import\s+[\s\S]*?;\s*$/gm, '')
    .replace(/\bexport\s+default\s+/g, '')
    .replace(/\bexport\s+(?=function|const|let)/g, '')
    .trim();

  try {
    const preferredName = mode === 'surface' ? 'Surface' : 'Interior';
    const hasNamedFn = new RegExp(`\\bfunction\\s+${preferredName}\\b`).test(cleaned);
    const anyNamedFnMatch = cleaned.match(/\bfunction\s+([A-Z][A-Za-z0-9_]*)\s*\(/);
    const constFnMatch = cleaned.match(/\bconst\s+([A-Z][A-Za-z0-9_]*)\s*=/);

    let wrappedSource = '';
    if (hasNamedFn) {
      wrappedSource = `${cleaned}\nreturn ${preferredName};`;
    } else if (anyNamedFnMatch) {
      wrappedSource = `${cleaned}\nreturn ${anyNamedFnMatch[1]};`;
    } else if (constFnMatch) {
      wrappedSource = `${cleaned}\nreturn ${constFnMatch[1]};`;
    } else if (cleaned.startsWith('(') || cleaned.startsWith('<')) {
      wrappedSource = `const __Gen = (props) => (${cleaned});\nreturn __Gen;`;
    } else {
      wrappedSource = `const __Gen = ${cleaned};\nreturn __Gen;`;
    }

    const { code } = transform(wrappedSource, {
      transforms: ['jsx', 'typescript'],
      jsxRuntime: 'classic',
      jsxPragma: 'React.createElement',
      jsxFragmentPragma: 'React.Fragment',
    });

    const factory = new Function(
      'React',
      'useState',
      'useMemo',
      'useEffect',
      'useCallback',
      'SwanUI',
      'Icons',
      `"use strict";\n${code}`
    );

    const fn = factory(
      React,
      useState,
      useMemo,
      useEffect,
      useCallback,
      SwanUI,
      SAFE_ICONS
    );

    if (typeof fn !== 'function') {
      const result = { error: '生成代码未导出有效的 React 组件函数' };
      COMPILE_CACHE.set(cacheKey, result);
      return result;
    }

    const Wrapped: CompiledComponent = (props) =>
      React.createElement(fn, {
        ...props,
        SwanUI,
        Icons: SAFE_ICONS,
      });

    const result = { component: Wrapped };
    COMPILE_CACHE.set(cacheKey, result);
    return result;
  } catch (err: any) {
    const result = { error: err?.message || String(err) };
    COMPILE_CACHE.set(cacheKey, result);
    return result;
  }
}

class SpatialErrorBoundary extends React.Component<
  { fallback: React.ReactNode; children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { fallback: React.ReactNode; children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error?.message || '组件渲染异常' };
  }

  componentDidUpdate(prevProps: { children: React.ReactNode }) {
    if (prevProps.children !== this.props.children && this.state.hasError) {
      this.setState({ hasError: false, message: '' });
    }
  }

  render() {
    if (this.state.hasError) {
      return this.props.fallback;
    }
    return this.props.children;
  }
}

export function computeRecordStats(records: NodeRecord[]) {
  const byStatus: Record<string, number> = {};
  const byGroup: Record<string, number> = {};
  for (const r of records) {
    const st = r.status || 'open';
    const gr = r.groupKey || 'default';
    byStatus[st] = (byStatus[st] || 0) + 1;
    byGroup[gr] = (byGroup[gr] || 0) + 1;
  }
  return { total: records.length, byStatus, byGroup };
}

export function normalizeMockRecords(blueprint: ComponentBlueprint): NodeRecord[] {
  const raw = blueprint.previewMock?.records;
  if (!Array.isArray(raw)) return [];
  return raw.map((r: any, idx: number) => ({
    id: String(r.id || `mock-${idx + 1}`),
    projectId: 'preview',
    nodeId: `preview-${blueprint.id}`,
    recordKind: r.recordKind || r.record_kind || 'card',
    groupKey: String(r.groupKey || r.group_key || r.group || '默认'),
    title: String(r.title || `条目 ${idx + 1}`),
    status: String(r.status || 'open'),
    ownerName: r.ownerName || r.owner_name || r.owner,
    summary: String(r.summary || ''),
    bodyMd: String(r.bodyMd || r.body_md || r.body || ''),
    tags: Array.isArray(r.tags) ? r.tags : [],
    payload: r.payload && typeof r.payload === 'object' ? r.payload : r.fields || {},
    ord: idx,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }));
}

export const SandboxedSpatialRenderer: React.FC<{
  code?: string;
  props: SpatialSandboxProps;
  fallback: React.ReactNode;
}> = ({ code, props, fallback }) => {
  const compiled = useMemo(() => {
    if (!code || !code.trim()) return { error: 'empty' };
    const key = `${props.blueprint.id}@${props.blueprint.version || 1}:${props.mode}:${hashCode(code)}`;
    return compileSandboxedJsx(key, code, props.mode);
  }, [code, props.blueprint.id, props.blueprint.version, props.mode]);

  if (!compiled.component) {
    return <>{fallback}</>;
  }

  const DynamicComp = compiled.component;
  return (
    <SpatialErrorBoundary fallback={fallback}>
      <DynamicComp {...props} />
    </SpatialErrorBoundary>
  );
};
