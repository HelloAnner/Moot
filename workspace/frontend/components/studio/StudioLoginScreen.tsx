'use client';

import React, { useState } from 'react';
import { ArrowRight, FlaskConical, GitCompareArrows, Loader2, Plug } from 'lucide-react';
import { toast } from 'sonner';
import type { PublicUser } from '@/lib/moot-studio-types';
import { studioApi } from '@/lib/moot-studio-api';

interface StudioLoginScreenProps {
  onSignedIn: (user: PublicUser) => void;
}

export function StudioLoginScreen({ onSignedIn }: StudioLoginScreenProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState('研发工程师');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      if (mode === 'login') {
        const res = await studioApi.login(email.trim(), password);
        onSignedIn(res.user);
      } else {
        const res = await studioApi.register({
          email: email.trim(),
          name: name.trim(),
          password,
          role: role.trim() || '研发工程师',
        });
        toast.success(`欢迎加入 Moot，${res.user.name}`);
        onSignedIn(res.user);
      }
    } catch (err: any) {
      toast.error(err?.message || '登录失败，请检查账号或密码');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="spatial-universe flex min-h-screen items-center justify-center p-6">
      <div className="spatial-card-swan grid w-full max-w-[860px] overflow-hidden rounded-3xl border border-[#e2e8f0]/90 bg-white/95 shadow-[0_24px_64px_-24px_rgba(15,23,42,0.12)] backdrop-blur-xl lg:grid-cols-[1.08fr_0.92fr]">
        {/* Left: Calm Swan Song Value Proposition (Human-First, Zero Jargon) */}
        <div className="flex flex-col justify-between border-b border-[#f1f5f9] bg-[#fafbfc]/70 p-9 lg:border-b-0 lg:border-r">
          <div>
            <div className="inline-flex items-center gap-2.5">
              <span className="flex h-7 w-7 items-center justify-center rounded-xl bg-[#0f172a] text-xs font-semibold text-white">
                M
              </span>
              <span className="text-sm font-semibold tracking-[-0.02em] text-[#0f172a]">Moot</span>
            </div>

            <h1 className="mt-8 text-[23px] font-semibold leading-snug tracking-[-0.03em] text-[#0f172a]">
              多人 + 本机 AI 并行开发的防冲突工作台
            </h1>
            <p className="mt-3 text-[13px] leading-relaxed text-[#64748b]">
              每天打开只需一眼：看清自己手里的任务、谁正在改你旁边的代码文件，以及每个 PR 合并态的自动化测试结果。
            </p>
          </div>

          <div className="mt-9 space-y-2.5">
            <div className="flex items-start gap-3 rounded-2xl border border-[#eef2f6] bg-white/90 px-4 py-3">
              <Plug className="mt-0.5 h-4 w-4 shrink-0 text-[#3f76ff]" strokeWidth={1.7} />
              <div>
                <div className="text-xs font-semibold text-[#0f172a]">本机 AI 实名协同（MCP）</div>
                <div className="mt-0.5 text-[11px] text-[#64748b]">
                  Claude / Cursor / Codex 直接读取任务上下文、流转状态并接收实时推送
                </div>
              </div>
            </div>

            <div className="flex items-start gap-3 rounded-2xl border border-[#eef2f6] bg-white/90 px-4 py-3">
              <GitCompareArrows className="mt-0.5 h-4 w-4 shrink-0 text-[#d97706]" strokeWidth={1.7} />
              <div>
                <div className="text-xs font-semibold text-[#0f172a]">代码路径碰撞预警</div>
                <div className="mt-0.5 text-[11px] text-[#64748b]">
                  自动标记多人同时触碰的热点文件与共享契约改动，开工前避开合并地雷
                </div>
              </div>
            </div>

            <div className="flex items-start gap-3 rounded-2xl border border-[#eef2f6] bg-white/90 px-4 py-3">
              <FlaskConical className="mt-0.5 h-4 w-4 shrink-0 text-[#10b981]" strokeWidth={1.7} />
              <div>
                <div className="text-xs font-semibold text-[#0f172a]">PR 合并态自动 E2E 门禁</div>
                <div className="mt-0.5 text-[11px] text-[#64748b]">
                  每个 PR 自动合成合并态代码并跑通分阶段 DAG 回归，实时亮灯反馈
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Right: Clean Sign-in Form (Zero Pre-filled Production Credentials) */}
        <div className="flex flex-col justify-center bg-white p-9">
          <div className="flex items-center gap-5 border-b border-[#f1f5f9] pb-3 text-[13px] font-medium">
            <button
              type="button"
              onClick={() => setMode('login')}
              className={`pb-1 transition ${
                mode === 'login'
                  ? 'border-b-2 border-[#0f172a] text-[#0f172a]'
                  : 'text-[#94a3b8] hover:text-[#475569]'
              }`}
            >
              成员登录
            </button>
            <button
              type="button"
              onClick={() => setMode('register')}
              className={`pb-1 transition ${
                mode === 'register'
                  ? 'border-b-2 border-[#0f172a] text-[#0f172a]'
                  : 'text-[#94a3b8] hover:text-[#475569]'
              }`}
            >
              注册账号
            </button>
          </div>

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            {mode === 'register' && (
              <>
                <div>
                  <label className="block text-xs font-medium text-[#334155]">姓名 / 昵称</label>
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="例如：张晨"
                    required
                    className="mt-1.5 w-full rounded-xl border border-[#e2e8f0] bg-[#fafbfc] px-3.5 py-2.5 text-sm text-[#0f172a] transition focus:border-[#0f172a] focus:bg-white focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#334155]">研发方向</label>
                  <input
                    value={role}
                    onChange={(e) => setRole(e.target.value)}
                    placeholder="前端 / 后端 / 全栈 / 架构"
                    className="mt-1.5 w-full rounded-xl border border-[#e2e8f0] bg-[#fafbfc] px-3.5 py-2.5 text-sm text-[#0f172a] transition focus:border-[#0f172a] focus:bg-white focus:outline-none"
                  />
                </div>
              </>
            )}

            <div>
              <label className="block text-xs font-medium text-[#334155]">
                {mode === 'login' ? '邮箱或成员姓名' : '邮箱'}
              </label>
              <input
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={mode === 'login' ? '输入成员姓名或邮箱' : 'name@company.com'}
                autoComplete="username"
                required
                className="mt-1.5 w-full rounded-xl border border-[#e2e8f0] bg-[#fafbfc] px-3.5 py-2.5 text-sm text-[#0f172a] transition focus:border-[#0f172a] focus:bg-white focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#334155]">密码</label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="输入登录密码"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                required
                className="mt-1.5 w-full rounded-xl border border-[#e2e8f0] bg-[#fafbfc] px-3.5 py-2.5 text-sm text-[#0f172a] transition focus:border-[#0f172a] focus:bg-white focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="mt-2 flex w-full items-center justify-center gap-2 rounded-full bg-[#0f172a] px-4 py-2.5 text-sm font-medium text-white transition hover:bg-[#1e293b] disabled:opacity-50"
            >
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowRight className="h-4 w-4" />}
              {mode === 'login' ? '进入工作台' : '注册并进入'}
            </button>
          </form>

          <p className="mt-6 border-t border-[#f1f5f9] pt-4 text-[11px] leading-relaxed text-[#94a3b8]">
            团队成员可直接使用管理员分发的专属邀请链接一键实名进入，无需手动记忆密码。
          </p>
        </div>
      </div>
    </div>
  );
}
