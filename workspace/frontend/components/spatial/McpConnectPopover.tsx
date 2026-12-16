'use client';

import React, { useMemo, useState } from 'react';
import { Check, Copy, Eye, EyeOff, Loader2, Plug, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import type { PublicUser } from '@/lib/moot-studio-types';
import { buildMcpInstallPrompt, copyTextSafely } from '@/lib/copy-text';

interface McpConnectPopoverProps {
  user: PublicUser;
  mcpToken: string | null;
  loading: boolean;
  justCopiedPrompt: boolean;
  onCopyPromptAgain: () => Promise<void>;
  onRotateToken: () => Promise<void>;
}

function maskToken(token: string): string {
  if (token.length <= 16) return '••••••••••••';
  return `${token.slice(0, 11)}••••••••••••${token.slice(-4)}`;
}

export function McpConnectPopover({
  user,
  mcpToken,
  loading,
  justCopiedPrompt,
  onCopyPromptAgain,
  onRotateToken,
}: McpConnectPopoverProps) {
  const [revealToken, setRevealToken] = useState(false);
  const [copiedTokenOnly, setCopiedTokenOnly] = useState(false);
  const [copiedPromptBtn, setCopiedPromptBtn] = useState(false);
  const [rotating, setRotating] = useState(false);

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const endpointUrl = `${origin.replace(/\/+$/, '')}/mcp`;

  const installPrompt = useMemo(() => {
    if (!mcpToken) return '';
    return buildMcpInstallPrompt({
      origin,
      userName: user.name,
      userRole: user.role,
      mcpToken,
    });
  }, [origin, user.name, user.role, mcpToken]);

  const handleCopyTokenOnly = async () => {
    if (!mcpToken) return;
    const ok = await copyTextSafely(mcpToken);
    if (ok) {
      setCopiedTokenOnly(true);
      toast.success('已复制个人 MCP Token');
      window.setTimeout(() => setCopiedTokenOnly(false), 1800);
    } else {
      toast.error('复制 Token 失败');
    }
  };

  const handleCopyPrompt = async () => {
    await onCopyPromptAgain();
    setCopiedPromptBtn(true);
    window.setTimeout(() => setCopiedPromptBtn(false), 2000);
  };

  const handleRotate = async () => {
    if (rotating) return;
    setRotating(true);
    try {
      await onRotateToken();
    } finally {
      setRotating(false);
    }
  };

  return (
    <div
      data-testid="mcp-connect-popover"
      className="absolute right-0 top-[calc(100%+10px)] z-50 w-[400px] overflow-hidden rounded-[20px] border border-[#e2e8f0]/95 bg-white/98 shadow-[0_24px_60px_-24px_rgba(15,23,42,0.22)] backdrop-blur-xl"
    >
      {/* Calm auto-copied confirmation strip */}
      <div className="flex items-start gap-2.5 border-b border-[#f1f5f9] bg-[#f8fafc]/90 px-4 py-3">
        <span
          className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${
            justCopiedPrompt
              ? 'bg-emerald-100 text-emerald-700'
              : 'bg-[#eff4ff] text-[#3f76ff]'
          }`}
        >
          {justCopiedPrompt ? (
            <Check className="h-3 w-3" strokeWidth={2.4} />
          ) : (
            <Plug className="h-3 w-3" strokeWidth={1.9} />
          )}
        </span>
        <div className="min-w-0">
          <div className="text-[12.5px] font-semibold text-[#0f172a]">
            {justCopiedPrompt
              ? '已复制！直接发给你的本地 AI 即可完成全局安装'
              : '一键接入本地 AI（Streamable HTTP MCP）'}
          </div>
          <p className="mt-0.5 text-[11px] leading-relaxed text-[#64748b]">
            支持 Claude Code、Antigravity、Cursor、Codex 等本地客户端，全功能读写并实名审计
          </p>
        </div>
      </div>

      {loading && !mcpToken ? (
        <div className="flex items-center justify-center gap-2 py-10 text-xs text-[#94a3b8]">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          <span>正在准备你的专属 MCP 凭据…</span>
        </div>
      ) : (
        <div className="space-y-3 p-4">
          {/* Bound Identity */}
          <div className="flex items-center justify-between rounded-2xl border border-[#eef2f6] bg-[#fafbfd] px-3 py-2.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <span
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold text-white"
                style={{ backgroundColor: user.avatarColor }}
              >
                {user.name.slice(0, 1).toUpperCase()}
              </span>
              <div className="min-w-0 leading-tight">
                <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#0f172a]">
                  <span data-testid="mcp-bound-user">{user.name}</span>
                  <span className="rounded-full bg-emerald-50 px-1.5 py-0.5 text-[9.5px] font-medium text-emerald-700">
                    实名绑定
                  </span>
                </div>
                <div className="mt-0.5 truncate text-[10.5px] text-[#64748b]">{user.role}</div>
              </div>
            </div>
            <span className="max-w-[165px] truncate font-mono text-[10.5px] text-[#64748b]" title={endpointUrl}>
              {endpointUrl}
            </span>
          </div>

          {/* Personal Fixed MCP Token */}
          {mcpToken && (
            <div>
              <div className="mb-1 flex items-center justify-between text-[11px] text-[#64748b]">
                <span>个人固定 MCP Token</span>
                <button
                  type="button"
                  disabled={rotating}
                  onClick={() => void handleRotate()}
                  className="inline-flex items-center gap-1 text-[10.5px] text-[#64748b] transition hover:text-[#0f172a] disabled:opacity-40"
                >
                  <RefreshCw className={`h-2.5 w-2.5 ${rotating ? 'animate-spin' : ''}`} />
                  <span>重置 Token</span>
                </button>
              </div>
              <div className="flex items-center gap-1.5 rounded-xl border border-[#e2e8f0] bg-white px-2.5 py-1.5">
                <code
                  data-testid="mcp-token-display"
                  className="min-w-0 flex-1 truncate font-mono text-[11px] text-[#334155]"
                >
                  {revealToken ? mcpToken : maskToken(mcpToken)}
                </code>
                <button
                  type="button"
                  onClick={() => setRevealToken((v) => !v)}
                  title={revealToken ? '隐藏 Token' : '显示完整 Token'}
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[#64748b] hover:bg-[#f1f5f9] hover:text-[#0f172a]"
                >
                  {revealToken ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={() => void handleCopyTokenOnly()}
                  title="仅复制 Token"
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[#64748b] hover:bg-[#f1f5f9] hover:text-[#0f172a]"
                >
                  {copiedTokenOnly ? (
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            </div>
          )}

          {/* Compact preview of the prompt */}
          {installPrompt && (
            <div className="rounded-xl border border-[#eef2f6] bg-[#f8fafc] px-3 py-2">
              <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-[#94a3b8]">
                已生成的 AI 安装引导词预览
              </div>
              <pre className="max-h-[96px] overflow-y-auto whitespace-pre-wrap break-all font-mono text-[10.5px] leading-relaxed text-[#475569]">
                {installPrompt}
              </pre>
            </div>
          )}

          {/* Primary action */}
          <button
            type="button"
            disabled={!mcpToken}
            onClick={() => void handleCopyPrompt()}
            data-testid="mcp-recopy-prompt"
            className="flex w-full items-center justify-center gap-1.5 rounded-full bg-[#0f172a] px-4 py-2 text-[12px] font-medium text-white transition hover:bg-[#1e293b] disabled:opacity-40"
          >
            {copiedPromptBtn ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-400" />
                <span>已重新复制到剪贴板</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                <span>重新复制 AI 安装引导词</span>
              </>
            )}
          </button>
        </div>
      )}
    </div>
  );
}
