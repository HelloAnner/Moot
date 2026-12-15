'use client';

import React, { useMemo } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  ArrowUpRight,
  Clock,
  RefreshCw,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
  ComponentBlueprint,
  MoleculeCardItem,
  MoleculeNodeData,
  NodeRecord,
  SpatialFlowNode,
} from '@/lib/moot-studio-types';
import { studioApi } from '@/lib/moot-studio-api';
import { BlueprintIcon } from '../admin/GlobalConfigStudio';
import {
  SandboxedSpatialRenderer,
  computeRecordStats,
} from './SandboxedSpatialRenderer';

interface SpatialMoleculeSpaceProps {
  slug: string;
  node: SpatialFlowNode | null;
  blueprint: ComponentBlueprint | null;
  records?: NodeRecord[];
  data?: MoleculeNodeData | null;
  connectorCache?: Record<string, any> | null;
  childDagNodes?: SpatialFlowNode[];
  selectedItemId?: string | null;
  working: boolean;
  recentlyUpdated: boolean;
  onEnterItem: (itemId: string) => void;
  onEnterChildNode?: (nodeId: string) => void;
  onRefreshed: () => void;
}

/**
 * Universal Swan-Song Renderer for ANY Custom Molecule Blueprint Instance.
 * Prioritizes Moot's freeform generated `interiorCode` bound to real PostgreSQL `node_records`,
 * with automatic fallback to structured Swan-Song space layouts + nested DAG sub-canvases.
 */
export function SpatialMoleculeSpace({
  slug,
  node,
  blueprint,
  records = [],
  data,
  connectorCache,
  childDagNodes = [],
  selectedItemId,
  working,
  recentlyUpdated,
  onEnterItem,
  onEnterChildNode,
  onRefreshed,
}: SpatialMoleculeSpaceProps) {
  const items = useMemo<MoleculeCardItem[]>(() => data?.items || [], [data?.items]);
  const stats = useMemo(() => computeRecordStats(records), [records]);

  if (!node || !blueprint) {
    return (
      <div className="spatial-universe flex h-full items-center justify-center text-sm text-[#64748b]">
        未找到该分子组件，点击左上角返回箭头退回全景。
      </div>
    );
  }

  const ringClass = working
    ? 'spatial-node-working'
    : recentlyUpdated
    ? 'spatial-node-updated'
    : '';

  // Priority 0: Moot Freeform Sandboxed Interior UI bound to real PostgreSQL records!
  if (!selectedItemId && blueprint.interiorCode) {
    const fallbackView = (
      <div className="mx-auto max-w-[1100px] grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {records.map((r) => (
          <div
            key={r.id}
            onClick={() => onEnterItem(r.id)}
            className="spatial-card cursor-pointer rounded-2xl p-4"
          >
            <div className="flex items-center justify-between text-[11px] text-[#64748b]">
              <span>{r.groupKey}</span>
              <span className="font-medium text-[#3f76ff]">{r.status}</span>
            </div>
            <div className="mt-1.5 text-[13.5px] font-semibold text-[#0f172a]">{r.title}</div>
            {r.summary && <p className="mt-1 text-[11.5px] text-[#64748b]">{r.summary}</p>}
          </div>
        ))}
      </div>
    );

    return (
      <div className="spatial-universe moot-scroll relative h-full w-full overflow-y-auto px-8 pb-44 pt-24">
        <div
          data-working={working ? 'true' : 'false'}
          className={`mx-auto max-w-[1180px] rounded-[28px] transition-all ${
            working ? 'spatial-node-working p-4' : recentlyUpdated ? 'spatial-node-updated p-2' : ''
          }`}
        >
          <SandboxedSpatialRenderer
            code={blueprint.interiorCode}
            props={{
              node,
              blueprint,
              records,
              connector: connectorCache || undefined,
              stats,
              mode: 'interior',
              onSelectRecord: (rec) => onEnterItem(rec.id),
              onSyncConnector: async () => {
                try {
                  await studioApi.syncConnector(slug, node.id);
                  onRefreshed();
                  toast.success('已同步外部数据');
                } catch (err: any) {
                  toast.error(err?.message || '同步失败');
                }
              },
            }}
            fallback={fallbackView}
          />
          {childDagNodes.length > 0 && (
            <div className="mt-8 border-t border-slate-200/70 pt-6">
              <div className="mb-3 px-1 text-[11.5px] font-medium tracking-wide text-slate-400">
                下级子画布（DAG 下一层 · 双击继续深入）
              </div>
              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
                {childDagNodes.map((child) => (
                  <button
                    key={child.id}
                    type="button"
                    onClick={() => onEnterChildNode?.(child.id)}
                    onDoubleClick={() => onEnterChildNode?.(child.id)}
                    className="spatial-card group flex items-center justify-between rounded-2xl p-4 text-left transition hover:-translate-y-0.5"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-[13.5px] font-semibold text-slate-900">
                        {child.title}
                      </div>
                      <div className="mt-0.5 truncate font-mono text-[11px] text-slate-400">
                        {child.subtitle || child.type}
                      </div>
                    </div>
                    <ArrowUpRight className="h-4 w-4 shrink-0 text-blue-500 opacity-60 transition group-hover:opacity-100" />
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  // Child Item Focus Space (when double-clicked into a floating-cluster card item!)
  if (selectedItemId) {
    const item = items.find((i) => i.id === selectedItemId);
    if (!item) {
      return (
        <div className="spatial-universe flex h-full items-center justify-center text-sm text-[#64748b]">
          未找到该子项卡片。
        </div>
      );
    }
    return (
      <div className="spatial-universe moot-scroll relative h-full w-full overflow-y-auto px-6 pb-40 pt-24">
        <article
          data-working={working ? 'true' : 'false'}
          className={`spatial-card relative mx-auto max-w-[680px] rounded-3xl px-9 py-8 ${ringClass}`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#f1f5f9] pb-4 text-xs text-[#64748b]">
            <div className="flex items-center gap-2">
              <span className="font-studio-mono font-semibold text-[#0f172a]">{item.id}</span>
              <span>·</span>
              <span className="rounded-full bg-[#eff4ff] px-2.5 py-0.5 text-[11px] font-medium text-[#2557d6]">
                {item.status}
              </span>
              {item.owner && (
                <>
                  <span>·</span>
                  <span>{item.owner}</span>
                </>
              )}
            </div>
            <span className="font-studio-mono text-[10.5px] text-[#94a3b8]">
              {blueprint.name}
            </span>
          </div>

          <h1 className="mt-5 text-xl font-semibold tracking-tight text-[#0f172a]">{item.title}</h1>
          {item.summary && (
            <p className="mt-2 text-sm leading-relaxed text-[#475569]">{item.summary}</p>
          )}

          {item.fields && Object.keys(item.fields).length > 0 && (
            <div className="mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
              {Object.entries(item.fields).map(([k, v]) => (
                <div key={k} className="rounded-xl bg-[#f8fafc] px-3 py-2 text-xs">
                  <div className="text-[10px] text-[#94a3b8]">{k}</div>
                  <div className="mt-0.5 font-medium text-[#0f172a]">{v}</div>
                </div>
              ))}
            </div>
          )}

          <div className="moot-prose moot-prose-compact mt-6">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>
              {item.body || '_可在底部输入框直接让 Moot 补充详述、检查结果或修改状态。_'}
            </ReactMarkdown>
          </div>
        </article>
      </div>
    );
  }

  // 1. Atomic View Primitive: gallery-doc
  if (blueprint.viewPrimitive === 'gallery-doc' || blueprint.viewPrimitive === 'focus-card') {
    return (
      <div className="spatial-universe moot-scroll relative h-full w-full overflow-y-auto px-6 pb-44 pt-20">
        <article
          data-working={working ? 'true' : 'false'}
          className={`relative mx-auto max-w-[720px] rounded-[28px] bg-white/95 px-10 py-11 shadow-[0_32px_90px_-34px_rgba(15,23,42,0.12)] backdrop-blur-md sm:px-14 sm:py-13 ${ringClass}`}
        >
          <div className="mb-7 flex items-center gap-2 text-[11px] text-[#94a3b8]">
            <BlueprintIcon name={blueprint.icon} className="h-3.5 w-3.5 text-[#3f76ff]" />
            <span>{node.title}</span>
            <span>·</span>
            <span>{blueprint.viewPrimitive}</span>
          </div>

          <div className="moot-prose">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>
              {data?.markdown ||
                `# ${node.title}\n\n${blueprint.description}\n\n在底部正中输入框直接告诉 Moot 补充或演进本空间内容。`}
            </ReactMarkdown>
          </div>
        </article>
      </div>
    );
  }

  // 2. Atomic View Primitive: stream-split
  if (blueprint.viewPrimitive === 'stream-split') {
    const entries = data?.stream?.entries || [];
    return (
      <div className="spatial-universe moot-scroll relative h-full w-full overflow-y-auto px-6 pb-40 pt-20">
        <div className="mx-auto grid max-w-[1120px] grid-cols-1 gap-6 lg:grid-cols-2">
          <section className={`spatial-card relative rounded-2xl p-6 ${ringClass}`}>
            <div className="flex items-center justify-between border-b border-[#f1f5f9] pb-3.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#0f172a]">
                <BlueprintIcon name={blueprint.icon} className="h-4 w-4 text-[#d97706]" />
                {node.title}
              </div>
              <span className="font-studio-mono text-[11px] text-[#94a3b8]">{entries.length}</span>
            </div>
            <div className="mt-4 space-y-3">
              {entries.map((entry) => (
                <div key={entry.id} className="rounded-xl bg-[#f8fafc] p-4">
                  <div className="flex items-center justify-between gap-2 text-[11px] text-[#94a3b8]">
                    <span>{entry.author || 'Moot'}</span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3 w-3" />
                      {new Date(entry.createdAt).toLocaleString()}
                    </span>
                  </div>
                  <h3 className="mt-1 text-xs font-semibold text-[#0f172a]">{entry.title}</h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-[#475569]">{entry.body}</p>
                </div>
              ))}
              {entries.length === 0 && (
                <p className="py-10 text-center text-xs text-[#94a3b8]">
                  在底部直接输入即可追加动态记录
                </p>
              )}
            </div>
          </section>

          <section className="spatial-card rounded-2xl p-6">
            <div className="border-b border-[#f1f5f9] pb-3.5 text-sm font-semibold text-[#0f172a]">
              约束与说明
            </div>
            <div className="moot-prose moot-prose-compact mt-4">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>
                {data?.stream?.sideMarkdown || blueprint.description}
              </ReactMarkdown>
            </div>
          </section>
        </div>
      </div>
    );
  }

  // 3. Atomic View Primitive: connector-hub
  if (blueprint.viewPrimitive === 'connector-hub') {
    const status = connectorCache?.status || 'awaiting_config';
    return (
      <div className="spatial-universe moot-scroll relative h-full w-full overflow-y-auto px-6 pb-40 pt-20">
        <div className="mx-auto max-w-[820px] space-y-6">
          <section className={`spatial-card relative rounded-2xl p-6 ${ringClass}`}>
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#ecfeff] text-[#0891b2]">
                  <BlueprintIcon name={blueprint.icon} className="h-5 w-5" />
                </span>
                <div>
                  <h1 className="text-base font-semibold text-[#0f172a]">{node.title}</h1>
                  <p className="text-xs text-[#64748b]">
                    {connectorCache?.message || blueprint.description}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await studioApi.syncConnector(slug, node.id);
                    onRefreshed();
                    toast.success('同步完成');
                  } catch (err: any) {
                    toast.error(err?.message || '同步失败');
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#0891b2] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#0e7490]"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                同步 ({status})
              </button>
            </div>
          </section>
        </div>
      </div>
    );
  }

  // 4. Atomic View Primitive: spatial-graph
  if (blueprint.viewPrimitive === 'spatial-graph') {
    const gNodes = data?.graph?.nodes || [];
    return (
      <div className="spatial-universe moot-scroll relative h-full w-full overflow-y-auto px-6 pb-40 pt-24">
        <div className="mx-auto max-w-[1060px]">
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {gNodes.map((gn) => (
              <div key={gn.id} className={`spatial-card relative rounded-2xl p-5 ${ringClass}`}>
                <div className="text-sm font-semibold text-[#0f172a]">{gn.title}</div>
                {gn.subtitle && (
                  <p className="mt-1.5 text-xs leading-relaxed text-[#64748b]">{gn.subtitle}</p>
                )}
              </div>
            ))}
          </div>
          {gNodes.length === 0 && (
            <div className={`spatial-card mx-auto max-w-md rounded-2xl p-8 text-center ${ringClass}`}>
              <h2 className="text-sm font-semibold text-[#0f172a]">{node.title}</h2>
              <p className="mt-2 text-xs leading-relaxed text-[#64748b]">
                {blueprint.description} — 在底部直接告诉 Moot 生成内部拓扑节点与流动连线。
              </p>
            </div>
          )}
        </div>
      </div>
    );
  }

  // 5. Default Atomic View Primitive: floating-cluster (open suspended floating cards!)
  const grouped = new Map<string, MoleculeCardItem[]>();
  for (const item of items) {
    const k = item.status || '待处理';
    grouped.set(k, [...(grouped.get(k) || []), item]);
  }
  const columns = Array.from(grouped.entries());

  return (
    <div className="spatial-universe moot-scroll relative h-full w-full overflow-y-auto px-8 pb-40 pt-24">
      <div className="mx-auto max-w-[1160px]">
        {columns.length > 0 ? (
          <div className="flex flex-wrap items-start justify-center gap-8">
            {columns.map(([statusName, groupItems]) => (
              <div key={statusName} className="w-[276px] space-y-3.5">
                <div className="flex items-center gap-2 px-1 text-xs font-semibold text-[#334155]">
                  <span>{statusName}</span>
                  <span className="font-studio-mono rounded-full bg-white/90 px-2 py-0.5 text-[10.5px] text-[#64748b] ring-1 ring-[#e2e8f0]">
                    {groupItems.length}
                  </span>
                </div>

                {groupItems.map((item) => (
                  <div
                    key={item.id}
                    role="button"
                    tabIndex={0}
                    onDoubleClick={() => onEnterItem(item.id)}
                    onClick={() => onEnterItem(item.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') onEnterItem(item.id);
                    }}
                    className={`spatial-card group relative cursor-pointer rounded-2xl p-4 text-left ${ringClass}`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] text-[#64748b]">
                      <span className="font-studio-mono font-semibold">{item.id}</span>
                      <ArrowUpRight className="h-3.5 w-3.5 text-[#3f76ff] opacity-0 transition group-hover:opacity-100" />
                    </div>
                    <h3 className="mt-1.5 text-[13.5px] font-semibold leading-snug text-[#0f172a]">
                      {item.title}
                    </h3>
                    {item.summary && (
                      <p className="mt-1 line-clamp-2 text-[11.5px] leading-relaxed text-[#64748b]">
                        {item.summary}
                      </p>
                    )}
                    <div className="mt-3 flex items-center justify-between border-t border-[#f1f5f9] pt-2.5 text-[10.5px] text-[#64748b]">
                      <span>{item.owner || '待指定'}</span>
                      <span className="rounded-full bg-[#f8fafc] px-2 py-0.5 text-[#475569]">
                        {item.status}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            ))}
          </div>
        ) : (
          <div className={`spatial-card mx-auto mt-10 max-w-md rounded-2xl p-8 text-center ${ringClass}`}>
            <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-2xl bg-[#eff4ff] text-[#3f76ff]">
              <BlueprintIcon name={blueprint.icon} className="h-5 w-5" />
            </div>
            <h2 className="mt-3.5 text-sm font-semibold text-[#0f172a]">{node.title}</h2>
            <p className="mt-1.5 text-xs leading-relaxed text-[#64748b]">
              {blueprint.description}
            </p>
            <p className="mt-3 text-[11px] text-[#94a3b8]">
              直接在底部输入框向 Moot 描述要新增的悬浮卡片即可
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
