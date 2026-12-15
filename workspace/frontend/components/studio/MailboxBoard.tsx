'use client';

import React, { useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  FileCode2,
  History,
  Inbox,
  MailOpen,
  MessageSquare,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import type {
  AuditEvent,
  MailboxLetter,
  MailboxLetterKind,
  TaskMemo,
} from '@/lib/moot-studio-types';
import { PlaneStatusIcon } from './PlaneStatusIcon';

interface MailboxBoardProps {
  letters: MailboxLetter[];
  contracts: string;
  recentEvents: AuditEvent[];
  tasks: TaskMemo[];
  currentUserName: string;
  initialTab?: 'mailbox' | 'contracts';
  onMarkRead: (letterId: string) => void;
  onSelectTask: (task: TaskMemo) => void;
  onUndoLast: () => void;
  onAskMoot: (prompt: string) => void;
}

const KIND_META: Record<MailboxLetterKind, { label: string; color: string; bg: string; border: string }> = {
  task_ready: { label: '工作项就绪', color: '#15803d', bg: '#f0fdf4', border: '#bbf7d0' },
  contract_or_prd_delta: { label: '契约 · PRD 变更', color: '#b45309', bg: '#fffbeb', border: '#fde68a' },
  scope_conflict: { label: '路径边界预警', color: '#dc2626', bg: '#fef2f2', border: '#fecaca' },
  handoff_note: { label: '交接便笺', color: '#2557d6', bg: '#eff4ff', border: '#c7d8ff' },
  system_welcome: { label: '全局公告', color: '#52525b', bg: '#f4f4f5', border: '#e4e4e7' },
};

export function MailboxBoard({
  letters,
  contracts,
  recentEvents,
  tasks,
  currentUserName,
  initialTab = 'mailbox',
  onMarkRead,
  onSelectTask,
  onUndoLast,
  onAskMoot,
}: MailboxBoardProps) {
  const [tab, setTab] = useState<'mailbox' | 'contracts'>(initialTab);
  const [onlyMine, setOnlyMine] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const taskMap = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);

  const filteredLetters = useMemo(() => {
    if (!onlyMine) return letters;
    const me = currentUserName.toLowerCase();
    return letters.filter(
      (l) => l.recipient.toLowerCase() === me || l.recipient.toLowerCase() === 'broadcast'
    );
  }, [letters, onlyMine, currentUserName]);

  const selected =
    filteredLetters.find((l) => l.id === selectedId) || filteredLetters[0] || null;

  const handleOpenLetter = (letter: MailboxLetter) => {
    setSelectedId(letter.id);
    const isRead = letter.readBy
      .map((r) => r.toLowerCase())
      .includes(currentUserName.toLowerCase());
    if (!isRead) onMarkRead(letter.id);
  };

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-white">
      {/* Plane Sub-Navigation Tabs Bar */}
      <div className="flex shrink-0 items-center justify-between border-b border-[#e4e4e7] bg-[#fafafa] px-5 py-2">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setTab('mailbox')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
              tab === 'mailbox'
                ? 'bg-white text-[#18181b] shadow-2xs ring-1 ring-[#e4e4e7]'
                : 'text-[#71717a] hover:text-[#18181b]'
            }`}
          >
            <Inbox className="h-3.5 w-3.5 text-[#3f76ff]" />
            协作信箱 ({filteredLetters.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('contracts')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
              tab === 'contracts'
                ? 'bg-white text-[#18181b] shadow-2xs ring-1 ring-[#e4e4e7]'
                : 'text-[#71717a] hover:text-[#18181b]'
            }`}
          >
            <FileCode2 className="h-3.5 w-3.5 text-[#71717a]" />
            共享契约与操作日志
          </button>
        </div>

        {tab === 'mailbox' ? (
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[#52525b]">
            <input
              type="checkbox"
              checked={onlyMine}
              onChange={(e) => setOnlyMine(e.target.checked)}
              className="h-3.5 w-3.5 rounded accent-[#3f76ff]"
            />
            只看发给 {currentUserName} 与全员公告
          </label>
        ) : (
          <button
            type="button"
            onClick={onUndoLast}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#e4e4e7] bg-white px-3 py-1.5 text-xs font-medium text-[#3f3f46] hover:bg-[#f4f4f5]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            撤销 Moot 上一次写操作
          </button>
        )}
      </div>

      {tab === 'mailbox' ? (
        <div className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden lg:grid-cols-[360px_1fr]">
          {/* Plane Intake/Inbox Left List */}
          <div className="moot-scroll divide-y divide-[#e4e4e7] overflow-y-auto border-r border-[#e4e4e7] bg-[#fafafa]">
            {filteredLetters.map((letter) => {
              const meta = KIND_META[letter.kind] || KIND_META.system_welcome;
              const isRead = letter.readBy
                .map((r) => r.toLowerCase())
                .includes(currentUserName.toLowerCase());
              const active = selected?.id === letter.id;

              return (
                <button
                  key={letter.id}
                  type="button"
                  onClick={() => handleOpenLetter(letter)}
                  className={`block w-full px-4 py-3.5 text-left transition ${
                    active ? 'bg-white shadow-[inset_3px_0_0_#3f76ff]' : 'hover:bg-[#f4f5f7]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="rounded border px-1.5 py-0.5 text-[10px] font-medium"
                      style={{
                        backgroundColor: meta.bg,
                        color: meta.color,
                        borderColor: meta.border,
                      }}
                    >
                      {meta.label}
                    </span>
                    <div className="flex items-center gap-1.5 text-[10.5px] text-[#71717a]">
                      {!isRead && <span className="h-2 w-2 rounded-full bg-[#3f76ff]" />}
                      <span>{letter.recipient === 'broadcast' ? '全员' : `致 ${letter.recipient}`}</span>
                    </div>
                  </div>
                  <h3 className="mt-1.5 line-clamp-1 text-[13px] font-semibold text-[#18181b]">
                    {letter.title}
                  </h3>
                  <p className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-[#71717a]">
                    {letter.summary}
                  </p>
                </button>
              );
            })}

            {filteredLetters.length === 0 && (
              <div className="px-6 py-16 text-center">
                <MailOpen className="mx-auto h-7 w-7 text-[#a1a1aa]" />
                <p className="mt-3 text-sm font-medium text-[#52525b]">信箱已清空</p>
                <p className="mt-1 text-xs text-[#a1a1aa]">
                  上游工作项解锁、接口契约变化或发生路径碰撞时，Moot 会第一时间寄信给你。
                </p>
              </div>
            )}
          </div>

          {/* Right White Reading Pane */}
          <div className="moot-scroll overflow-y-auto bg-white p-8">
            {selected ? (
              <div className="mx-auto max-w-[700px]">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#e4e4e7] pb-4">
                  <div>
                    <div className="flex items-center gap-2 text-xs text-[#71717a]">
                      <Sparkles className="h-3.5 w-3.5 text-[#3f76ff]" />
                      <span>发件人：{selected.from}</span>
                      <span>·</span>
                      <span>
                        收件人：{selected.recipient === 'broadcast' ? '全体成员' : selected.recipient}
                      </span>
                    </div>
                    <h2 className="mt-1.5 text-lg font-semibold text-[#09090b]">{selected.title}</h2>
                  </div>
                  <span className="font-studio-mono text-[11px] text-[#a1a1aa]">
                    {new Date(selected.createdAt).toLocaleString('zh-CN', {
                      month: '2-digit',
                      day: '2-digit',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>

                {selected.relatedTaskIds.length > 0 && (
                  <div className="mt-4 flex flex-wrap items-center gap-1.5">
                    {selected.relatedTaskIds.map((tid) => {
                      const t = taskMap.get(tid);
                      return (
                        <button
                          key={tid}
                          type="button"
                          onClick={() => t && onSelectTask(t)}
                          className="inline-flex items-center gap-1.5 rounded-md border border-[#e4e4e7] bg-[#fafafa] px-2.5 py-1 text-[11px] font-medium text-[#27272a] hover:border-[#3f76ff] hover:text-[#3f76ff]"
                        >
                          {t && <PlaneStatusIcon status={t.status} className="h-3 w-3" />}
                          <span className="font-studio-mono">{tid}</span>
                          {t ? t.handwritten_summary.slice(0, 14) : ''}
                        </button>
                      );
                    })}
                  </div>
                )}

                <div className="moot-prose mt-5">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>{selected.body}</ReactMarkdown>
                </div>

                <div className="mt-8 flex items-center justify-end border-t border-[#e4e4e7] pt-4">
                  <button
                    type="button"
                    onClick={() => onAskMoot(`关于信件「${selected.title}」，我想跟进处理：`)}
                    className="inline-flex items-center gap-1.5 rounded-md bg-[#3f76ff] px-4 py-2 text-xs font-medium text-white hover:bg-[#2d63eb]"
                  >
                    <MessageSquare className="h-3.5 w-3.5" />
                    回复 Moot 处理此信
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex h-full items-center justify-center text-sm text-[#a1a1aa]">
                选择左侧信件查看详情
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden lg:grid-cols-[1fr_340px]">
          <article className="moot-scroll overflow-y-auto px-8 pb-24 pt-7">
            <div className="mx-auto max-w-[760px]">
              <div className="mb-4 flex items-center justify-between border-b border-[#e4e4e7] pb-3">
                <span className="font-studio-mono text-xs text-[#71717a]">
                  architecture/contracts.md
                </span>
                <button
                  type="button"
                  onClick={() => onAskMoot('我想修改或新增一条跨模块共享接口契约：')}
                  className="text-xs font-medium text-[#3f76ff] hover:underline"
                >
                  找 Moot 修订契约 →
                </button>
              </div>
              <div className="moot-prose">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{contracts}</ReactMarkdown>
              </div>
            </div>
          </article>

          <aside className="moot-scroll overflow-y-auto border-l border-[#e4e4e7] bg-[#fafafa] p-5">
            <div className="flex items-center gap-1.5 border-b border-[#e4e4e7] pb-3 text-xs font-semibold text-[#27272a]">
              <History className="h-3.5 w-3.5 text-[#3f76ff]" />
              Moot 单写者变更日志 (events.jsonl)
            </div>
            <div className="mt-3 space-y-2.5">
              {recentEvents.map((ev) => (
                <div
                  key={ev.id}
                  className="rounded-lg border border-[#e4e4e7] bg-white p-3 text-xs"
                >
                  <div className="flex items-center justify-between text-[10.5px] text-[#71717a]">
                    <span className="font-medium text-[#3f3f46]">{ev.actor} → Moot</span>
                    <span className="font-studio-mono">
                      {new Date(ev.timestamp).toLocaleTimeString('zh-CN', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                  <p className="mt-1 leading-relaxed text-[#18181b]">{ev.summary}</p>
                  <span className="font-studio-mono mt-1.5 inline-block rounded bg-[#f4f4f5] px-1.5 py-0.5 text-[10px] text-[#52525b]">
                    {ev.tool}
                  </span>
                </div>
              ))}
              {recentEvents.length === 0 && (
                <p className="py-8 text-center text-xs text-[#a1a1aa]">暂无对话写操作记录</p>
              )}
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
