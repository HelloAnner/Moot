'use client';

import React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Check,
  FileCode2,
  Inbox,
  RotateCcw,
} from 'lucide-react';
import type {
  AuditEvent,
  MailboxLetter,
  TaskMemo,
} from '@/lib/moot-studio-types';
import { PlaneStatusIcon } from '../studio/PlaneStatusIcon';

interface SpatialMailboxSpaceProps {
  letters: MailboxLetter[];
  contracts: string;
  recentEvents: AuditEvent[];
  tasks: TaskMemo[];
  currentUserName: string;
  working: boolean;
  recentlyUpdated: boolean;
  onMarkRead: (letterId: string) => Promise<void>;
  onUndoLast: () => Promise<void>;
  onEnterTask: (taskId: string) => void;
}

export function SpatialMailboxSpace({
  letters,
  contracts,
  recentEvents,
  tasks,
  currentUserName,
  working,
  recentlyUpdated,
  onMarkRead,
  onUndoLast,
  onEnterTask,
}: SpatialMailboxSpaceProps) {
  const taskMap = new Map(tasks.map((t) => [t.id, t]));

  return (
    <div className="spatial-universe moot-scroll relative h-full w-full overflow-y-auto px-6 pb-36 pt-20">
      <div className="mx-auto grid max-w-[1160px] grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Left Floating Panel: Moot Coordination Mailbox & Undo */}
        <section
          className={`spatial-card rounded-2xl p-6 ${
            working
              ? 'spatial-node-working'
              : recentlyUpdated
              ? 'spatial-node-updated'
              : ''
          }`}
        >
          <div className="flex items-center justify-between border-b border-[#f1f5f9] pb-4">
            <div className="flex items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#fffbeb] text-[#d97706]">
                <Inbox className="h-4 w-4" />
              </span>
              <div>
                <h2 className="text-sm font-semibold text-[#0f172a]">Moot 协作信箱</h2>
                <p className="text-[11px] text-[#64748b]">
                  定向变更提醒 · 防冲突协调通知 ({letters.length})
                </p>
              </div>
            </div>

            {recentEvents.length > 0 && (
              <button
                type="button"
                onClick={() => void onUndoLast()}
                className="inline-flex items-center gap-1 rounded-lg border border-[#e2e8f0] bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#475569] hover:bg-[#f8fafc] hover:text-[#0f172a]"
              >
                <RotateCcw className="h-3 w-3" />
                撤销上次 Moot 修改
              </button>
            )}
          </div>

          <div className="mt-4 space-y-3">
            {letters.map((letter) => {
              const normName = (v: string) =>
                v.replace(/[（(][^）)]*[）)]/g, '').trim().toLowerCase() || v.trim().toLowerCase();
              const isRead = letter.readBy.some(
                (n) =>
                  n.toLowerCase() === currentUserName.toLowerCase() ||
                  normName(n) === normName(currentUserName)
              );
              const linked = letter.relatedTaskIds
                .map((id) => taskMap.get(id))
                .filter(Boolean) as TaskMemo[];

              return (
                <div
                  key={letter.id}
                  className={`rounded-xl border p-4 transition ${
                    isRead
                      ? 'border-[#f1f5f9] bg-[#f8fafc]/70'
                      : 'border-[#c7d8ff] bg-[#f8faff]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2 text-[11px] text-[#64748b]">
                        <span className="font-medium text-[#0f172a]">
                          {letter.recipient === 'broadcast' ? '全体成员' : `致 ${letter.recipient}`}
                        </span>
                        <span>·</span>
                        <span>{new Date(letter.createdAt).toLocaleString()}</span>
                      </div>
                      <h3 className="mt-1 text-[13.5px] font-semibold text-[#0f172a]">
                        {letter.title}
                      </h3>
                    </div>
                    {!isRead && (
                      <button
                        type="button"
                        onClick={() => void onMarkRead(letter.id)}
                        className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[#c7d8ff] bg-white px-2 py-1 text-[10.5px] font-medium text-[#2557d6] hover:bg-[#eff4ff]"
                      >
                        <Check className="h-3 w-3" />
                        已读
                      </button>
                    )}
                  </div>

                  <p className="mt-2 whitespace-pre-wrap text-xs leading-relaxed text-[#475569]">
                    {letter.body}
                  </p>

                  {linked.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {linked.map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => onEnterTask(t.id)}
                          className="inline-flex items-center gap-1 rounded-md border border-[#e2e8f0] bg-white px-2 py-0.5 text-[10.5px] font-medium text-[#334155] hover:border-[#3f76ff] hover:text-[#3f76ff]"
                        >
                          <PlaneStatusIcon status={t.status} className="h-3 w-3" />
                          <span className="font-studio-mono">{t.id}</span>
                          <span className="max-w-[140px] truncate">{t.handwritten_summary}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}

            {letters.length === 0 && (
              <p className="py-8 text-center text-xs text-[#94a3b8]">暂无协同信件</p>
            )}
          </div>
        </section>

        {/* Right Floating Panel: Shared Contracts Markdown */}
        <section
          className={`spatial-card rounded-2xl p-6 ${
            working
              ? 'spatial-node-working'
              : recentlyUpdated
              ? 'spatial-node-updated'
              : ''
          }`}
        >
          <div className="flex items-center gap-2 border-b border-[#f1f5f9] pb-4">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#eff4ff] text-[#3f76ff]">
              <FileCode2 className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-sm font-semibold text-[#0f172a]">共享接口与数据契约</h2>
              <p className="font-studio-mono text-[10.5px] text-[#94a3b8]">
                architecture/contracts.md
              </p>
            </div>
          </div>

          <div className="moot-prose moot-prose-compact mt-5">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>
              {contracts || '_暂未沉淀共享契约，可在下方对话让 Moot 生成。_'}
            </ReactMarkdown>
          </div>
        </section>
      </div>
    </div>
  );
}
