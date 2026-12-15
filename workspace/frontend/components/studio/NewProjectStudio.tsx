'use client';

import React, { useRef, useState } from 'react';
import { Compass, FileText, FileUp, Loader2, Sparkles, Users, X } from 'lucide-react';
import { toast } from 'sonner';
import type { ProjectMeta, ProjectSnapshot, PublicUser } from '@/lib/moot-studio-types';
import { studioApi } from '@/lib/moot-studio-api';

interface NewProjectStudioProps {
  members: PublicUser[];
  onClose: () => void;
  onCreated: (project: ProjectMeta, snapshot: ProjectSnapshot, autoTriggered: boolean) => void;
}

export function NewProjectStudio({ members, onClose, onCreated }: NewProjectStudioProps) {
  const [name, setName] = useState('');
  const [tagline, setTagline] = useState('');
  const [techStack, setTechStack] = useState('TypeScript, Next.js, Node.js');
  const [prdContent, setPrdContent] = useState('');
  const [prdFileName, setPrdFileName] = useState<string | null>(null);
  const [architectureNotes, setArchitectureNotes] = useState('');
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>(
    members.map((m) => m.id)
  );
  const [submitting, setSubmitting] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileChange = async (file: File | undefined) => {
    if (!file) return;
    const text = await file.text();
    setPrdContent(text);
    setPrdFileName(file.name);
    if (!name.trim()) {
      const heading = text.match(/^#\s+(.+)$/m)?.[1]?.trim();
      setName(heading ? heading.replace(/\s*·.*$/, '').slice(0, 32) : file.name.replace(/\.(md|txt)$/i, ''));
    }
    toast.success(`已读取外部 PRD：${file.name}`);
  };

  const toggleMember = (id: string) => {
    setSelectedMemberIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleCreate = async (autoDesignWithMoot: boolean) => {
    if (!name.trim()) {
      toast.error('请填写项目名称');
      return;
    }
    setSubmitting(true);
    try {
      const chosenMembers = members
        .filter((m) => selectedMemberIds.includes(m.id))
        .map((m) => ({
          id: m.id,
          name: m.name,
          role: m.role,
          avatarColor: m.avatarColor,
        }));

      const res = await studioApi.createProject({
        name: name.trim(),
        tagline: tagline.trim() || `${name.trim()} 多人协作系统`,
        techStack: techStack
          .split(/[,，/\s]+/)
          .map((s) => s.trim())
          .filter(Boolean),
        members: chosenMembers,
        prdContent: prdContent.trim() || undefined,
        architectureNotes: architectureNotes.trim() || undefined,
        autoDesignWithMoot,
      });

      toast.success(
        autoDesignWithMoot && (prdContent.trim() || architectureNotes.trim())
          ? '项目文件夹已建立，Moot 正在研读 PRD 并绘制领域架构与工作项…'
          : `项目「${res.project.name}」已建立`
      );
      onCreated(res.project, res.snapshot, autoDesignWithMoot);
    } catch (err: any) {
      toast.error(err?.message || '新建项目失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#09090b]/45 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-[960px] flex-col overflow-hidden rounded-xl border border-[#e4e4e7] bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-center justify-between border-b border-[#e4e4e7] px-6 py-4">
          <div>
            <h2 className="text-base font-semibold text-[#18181b]">新建协作项目</h2>
            <p className="mt-0.5 text-xs text-[#71717a]">
              导入外部 PRD 与人类架构内容，由 Moot 统筹生成领域架构图、共享契约与无冲突工作项
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-[#71717a] hover:bg-[#f4f4f5] hover:text-[#18181b]"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="moot-scroll flex-1 overflow-y-auto p-6">
          <div className="grid gap-6 lg:grid-cols-[1.25fr_0.75fr]">
            <div className="space-y-4">
              <div className="grid gap-3.5 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-[#3f3f46]">项目名称 *</label>
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="例如：星火客服工单系统"
                    className="mt-1 w-full rounded-md border border-[#d4d4d8] px-3 py-2 text-sm text-[#18181b] focus:border-[#3f76ff] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#3f3f46]">主要技术栈</label>
                  <input
                    value={techStack}
                    onChange={(e) => setTechStack(e.target.value)}
                    placeholder="TypeScript, Next.js, Go"
                    className="mt-1 w-full rounded-md border border-[#d4d4d8] px-3 py-2 text-sm text-[#18181b] focus:border-[#3f76ff] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#3f3f46]">一句话系统目标</label>
                <input
                  value={tagline}
                  onChange={(e) => setTagline(e.target.value)}
                  placeholder="例如：3 名研发 1 周内并行交付工单流转、知识检索与 SLA 告警"
                  className="mt-1 w-full rounded-md border border-[#d4d4d8] px-3 py-2 text-sm text-[#18181b] focus:border-[#3f76ff] focus:outline-none"
                />
              </div>

              <div>
                <div className="flex items-center justify-between">
                  <label className="flex items-center gap-1.5 text-xs font-medium text-[#3f3f46]">
                    <FileText className="h-3.5 w-3.5 text-[#3f76ff]" />
                    外部 PRD 文档（上传 `.md` / `.txt` 或直接粘贴全文）
                  </label>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".md,.markdown,.txt"
                    onChange={(e) => void handleFileChange(e.target.files?.[0])}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1 rounded-md border border-[#e4e4e7] bg-[#fafafa] px-2.5 py-1 text-[11px] font-medium text-[#27272a] hover:border-[#3f76ff]"
                  >
                    <FileUp className="h-3 w-3 text-[#3f76ff]" />
                    {prdFileName ? `已选：${prdFileName}` : '上传 PRD 文件'}
                  </button>
                </div>
                <textarea
                  value={prdContent}
                  onChange={(e) => setPrdContent(e.target.value)}
                  rows={7}
                  placeholder="粘贴外部提供的 PRD Markdown 原文……（也可先留空，稍后与 Moot 对话导入）"
                  className="font-studio-mono mt-1.5 w-full rounded-md border border-[#d4d4d8] p-3 text-xs leading-relaxed text-[#18181b] focus:border-[#3f76ff] focus:outline-none"
                />
              </div>

              <div>
                <label className="flex items-center gap-1.5 text-xs font-medium text-[#3f3f46]">
                  <Compass className="h-3.5 w-3.5 text-[#16a34a]" />
                  人类架构思路与边界约定（可选）
                </label>
                <textarea
                  value={architectureNotes}
                  onChange={(e) => setArchitectureNotes(e.target.value)}
                  rows={4}
                  placeholder="例如：单体仓库分 apps/web 和 services/api；用户鉴权、核心业务、通知拆成 3 个独立域……"
                  className="mt-1.5 w-full rounded-md border border-[#d4d4d8] p-3 text-xs leading-relaxed text-[#18181b] focus:border-[#3f76ff] focus:outline-none"
                />
              </div>
            </div>

            <div className="flex flex-col justify-between space-y-5 rounded-lg border border-[#e4e4e7] bg-[#fafafa] p-5">
              <div>
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#27272a]">
                  <Users className="h-3.5 w-3.5 text-[#3f76ff]" />
                  协作成员名册
                </div>
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {members.map((m) => {
                    const checked = selectedMemberIds.includes(m.id);
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => toggleMember(m.id)}
                        className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs transition ${
                          checked
                            ? 'border-[#3f76ff] bg-[#eff4ff] font-medium text-[#2557d6]'
                            : 'border-[#e4e4e7] bg-white text-[#52525b] hover:border-[#a1a1aa]'
                        }`}
                      >
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: m.avatarColor }}
                        />
                        {m.name}
                      </button>
                    );
                  })}
                </div>

                <div className="mt-5 rounded-lg border border-[#c7d8ff] bg-[#f4f7ff] p-3.5 text-xs leading-relaxed text-[#3f3f46]">
                  <div className="flex items-center gap-1.5 font-semibold text-[#2557d6]">
                    <Sparkles className="h-3.5 w-3.5" />
                    Moot 自动统筹流程
                  </div>
                  <ol className="mt-2 list-decimal space-y-1 pl-4 text-[11.5px]">
                    <li>在服务端创建纯文件目录 <code className="font-studio-mono">data/projects/&lt;slug&gt;/</code></li>
                    <li>完整保留外部 PRD 并补齐稳定章节锚点</li>
                    <li>调用内置软件架构师技能绘出可交互领域架构图与契约</li>
                    <li>按依赖波次生成无冲突任务文件并向成员信箱发开工信</li>
                  </ol>
                </div>
              </div>

              <div className="space-y-2">
                <button
                  type="button"
                  disabled={submitting || !name.trim()}
                  onClick={() => void handleCreate(true)}
                  className="flex w-full items-center justify-center gap-1.5 rounded-md bg-[#3f76ff] px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-[#2d63eb] disabled:opacity-45"
                >
                  {submitting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  建立项目并由 Moot 自动设计架构与任务
                </button>
                <button
                  type="button"
                  disabled={submitting || !name.trim()}
                  onClick={() => void handleCreate(false)}
                  className="flex w-full items-center justify-center rounded-md border border-[#e4e4e7] bg-white px-4 py-2 text-xs font-medium text-[#3f3f46] hover:bg-[#f4f4f5] disabled:opacity-45"
                >
                  先建空项目，进入后再和 Moot 梳理
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
