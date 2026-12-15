'use client';

import React, { useState } from 'react';
import { ArrowRight, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import type { PublicUser } from '@/lib/moot-studio-types';
import { studioApi } from '@/lib/moot-studio-api';
import { PlaneStatusIcon } from './PlaneStatusIcon';

interface StudioLoginScreenProps {
  onSignedIn: (user: PublicUser) => void;
}

const QUICK_ACCOUNTS = [
  { name: 'Anner', email: 'anner@moot.studio', role: '架构与全栈', color: '#3f76ff' },
  { name: 'Levy', email: 'levy@moot.studio', role: '后端工程师', color: '#16a34a' },
  { name: '林溪', email: 'linxi@moot.studio', role: '前端与交互', color: '#d97706' },
];

export function StudioLoginScreen({ onSignedIn }: StudioLoginScreenProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('anner@moot.studio');
  const [name, setName] = useState('');
  const [role, setRole] = useState('研发工程师');
  const [password, setPassword] = useState('moot1234');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      if (mode === 'login') {
        const res = await studioApi.login(email, password);
        onSignedIn(res.user);
      } else {
        const res = await studioApi.register({ email, name, password, role });
        toast.success(`欢迎加入 Moot，${res.user.name}！`);
        onSignedIn(res.user);
      }
    } catch (err: any) {
      toast.error(err?.message || '登录失败');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#f7f8fa] p-4">
      <div className="grid w-full max-w-[900px] overflow-hidden rounded-2xl border border-[#e4e4e7] bg-white shadow-[0_20px_50px_-20px_rgba(16,24,40,0.14)] lg:grid-cols-[1.05fr_0.95fr]">
        {/* Left Plane Clean Product Intro */}
        <div className="flex flex-col justify-between border-b border-[#e4e4e7] bg-[#fafafa] p-9 lg:border-b-0 lg:border-r">
          <div>
            <div className="inline-flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#3f76ff] text-xs font-bold text-white">
                M
              </span>
              <span className="text-sm font-semibold tracking-tight text-[#18181b]">
                Moot 产研协作工作台
              </span>
            </div>

            <h1 className="mt-6 text-2xl font-bold tracking-tight text-[#09090b]">
              协调多人快速实现一个系统
            </h1>
            <p className="mt-3 text-xs leading-relaxed text-[#52525b]">
              纯文件架构（一个项目一个文件夹），无需数据库与本机 Agent 接入。基于外部 PRD 与人类架构内容，由全局架构助手 <strong>Moot</strong> 统一可视化领域边界、切分无冲突工作项并分发至个人信箱。
            </p>
          </div>

          {/* Crisp Plane-style mini issue card preview */}
          <div className="mt-8 space-y-2">
            <div className="flex items-center justify-between rounded-lg border border-[#e4e4e7] bg-white px-3.5 py-2.5 text-xs">
              <div className="flex items-center gap-2">
                <PlaneStatusIcon status="ready" />
                <span className="font-studio-mono text-[11px] text-[#71717a]">T-004</span>
                <span className="font-medium text-[#18181b]">实现订单有界状态机与幂等取消</span>
              </div>
              <span className="rounded bg-[#eff4ff] px-1.5 py-0.5 text-[10px] font-medium text-[#2557d6]">
                Anner
              </span>
            </div>
            <div className="flex items-center justify-between rounded-lg border border-[#e4e4e7] bg-white px-3.5 py-2.5 text-xs">
              <div className="flex items-center gap-2">
                <PlaneStatusIcon status="in_progress" />
                <span className="font-studio-mono text-[11px] text-[#71717a]">T-002</span>
                <span className="font-medium text-[#18181b]">实现支付回调 HMAC 验签与防重放</span>
              </div>
              <span className="rounded bg-[#f0fdf4] px-1.5 py-0.5 text-[10px] font-medium text-[#15803d]">
                Levy
              </span>
            </div>
          </div>
        </div>

        {/* Right Sign-in Form */}
        <div className="flex flex-col justify-center bg-white p-9">
          <div className="flex items-center gap-5 border-b border-[#e4e4e7] pb-3 text-sm font-medium">
            <button
              type="button"
              onClick={() => setMode('login')}
              className={`pb-1 transition ${
                mode === 'login'
                  ? 'border-b-2 border-[#3f76ff] text-[#18181b]'
                  : 'text-[#71717a] hover:text-[#18181b]'
              }`}
            >
              成员登录
            </button>
            <button
              type="button"
              onClick={() => setMode('register')}
              className={`pb-1 transition ${
                mode === 'register'
                  ? 'border-b-2 border-[#3f76ff] text-[#18181b]'
                  : 'text-[#71717a] hover:text-[#18181b]'
              }`}
            >
              注册成员
            </button>
          </div>

          <form onSubmit={handleSubmit} className="mt-5 space-y-3.5">
            {mode === 'register' && (
              <>
                <div>
                  <label className="block text-xs font-medium text-[#3f3f46]">姓名 / 昵称</label>
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="例如：小王"
                    required
                    className="mt-1 w-full rounded-md border border-[#d4d4d8] px-3 py-2 text-sm focus:border-[#3f76ff] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#3f3f46]">角色方向</label>
                  <input
                    value={role}
                    onChange={(e) => setRole(e.target.value)}
                    placeholder="前端 / 后端 / 全栈"
                    className="mt-1 w-full rounded-md border border-[#d4d4d8] px-3 py-2 text-sm focus:border-[#3f76ff] focus:outline-none"
                  />
                </div>
              </>
            )}

            <div>
              <label className="block text-xs font-medium text-[#3f3f46]">
                {mode === 'login' ? '邮箱或昵称' : '邮箱'}
              </label>
              <input
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                className="mt-1 w-full rounded-md border border-[#d4d4d8] px-3 py-2 text-sm focus:border-[#3f76ff] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#3f3f46]">密码</label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                className="mt-1 w-full rounded-md border border-[#d4d4d8] px-3 py-2 text-sm focus:border-[#3f76ff] focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="mt-2 flex w-full items-center justify-center gap-2 rounded-md bg-[#3f76ff] px-4 py-2.5 text-sm font-medium text-white transition hover:bg-[#2d63eb] disabled:opacity-50"
            >
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowRight className="h-4 w-4" />}
              {mode === 'login' ? '进入工作台' : '注册并进入'}
            </button>
          </form>

          {mode === 'login' && (
            <div className="mt-6 border-t border-[#e4e4e7] pt-4">
              <p className="text-[11px] text-[#71717a]">演示团队账号（默认密码 moot1234）：</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {QUICK_ACCOUNTS.map((acc) => (
                  <button
                    key={acc.email}
                    type="button"
                    onClick={() => {
                      setEmail(acc.email);
                      setPassword('moot1234');
                    }}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#e4e4e7] bg-[#fafafa] px-2.5 py-1 text-[11px] font-medium text-[#3f3f46] hover:border-[#3f76ff]"
                  >
                    <span className="h-2 w-2 rounded-full" style={{ backgroundColor: acc.color }} />
                    {acc.name}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
