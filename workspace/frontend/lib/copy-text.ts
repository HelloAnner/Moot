/**
 * Reliable clipboard copy helper that works over BOTH HTTPS and plain HTTP
 * (e.g. self-hosted LAN/IP HTTP endpoints where browsers disable navigator.clipboard).
 */
export async function copyTextSafely(text: string): Promise<boolean> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return false;
  }

  // 1. Modern Clipboard API when available in a secure context
  if (
    typeof navigator !== 'undefined' &&
    navigator.clipboard &&
    typeof navigator.clipboard.writeText === 'function' &&
    window.isSecureContext
  ) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback
    }
  }

  // 2. Plain HTTP & legacy fallback via off-screen textarea + document.execCommand('copy')
  let textarea: HTMLTextAreaElement | null = null;
  try {
    textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', 'true');
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    textarea.style.top = '0';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea);

    const activeEl = document.activeElement as HTMLElement | null;
    textarea.focus({ preventScroll: true });
    textarea.select();
    textarea.setSelectionRange(0, text.length);

    const copied = document.execCommand('copy');
    if (activeEl && typeof activeEl.focus === 'function') {
      try {
        activeEl.focus({ preventScroll: true });
      } catch {
        // ignore focus restore failure
      }
    }
    return Boolean(copied);
  } catch {
    return false;
  } finally {
    if (textarea && textarea.parentNode) {
      textarea.parentNode.removeChild(textarea);
    }
  }
}

export function buildMcpInstallPrompt(input: {
  origin: string;
  userName: string;
  userRole: string;
  mcpToken: string;
}): string {
  const endpoint = `${input.origin.replace(/\/+$/, '')}/mcp`;
  return [
    `请帮我把 Moot 产研协同空间配置为全局 MCP 服务（Streamable HTTP），配置完成后立刻调用 \`moot_whoami\` 验证身份连通性。`,
    '',
    `- **MCP 服务名**：\`moot\``,
    `- **传输协议**：Streamable HTTP (\`http\`)`,
    `- **MCP 端点**：\`${endpoint}\``,
    `- **绑定成员身份**：${input.userName}（${input.userRole}）`,
    `- **鉴权请求头**：\`Authorization: Bearer ${input.mcpToken}\``,
    '',
    '### 请按你所在的本地 AI 客户端写入全局配置',
    '',
    '1. **Claude Code CLI**：',
    '```bash',
    `claude mcp add --scope user --transport http moot ${endpoint} --header "Authorization: Bearer ${input.mcpToken}"`,
    '```',
    '',
    '2. **Antigravity / Cursor / 通用 `mcpServers` JSON 配置**：',
    '```json',
    JSON.stringify(
      {
        mcpServers: {
          moot: {
            type: 'http',
            url: endpoint,
            headers: {
              Authorization: `Bearer ${input.mcpToken}`,
            },
          },
        },
      },
      null,
      2
    ),
    '```',
    '',
    '3. **Codex (`~/.codex/config.toml`)**：',
    '```toml',
    '[mcp_servers.moot]',
    `url = "${endpoint}"`,
    `http_headers = { Authorization = "Bearer ${input.mcpToken}" }`,
    '```',
    '',
    `配置完成后，请直接调用 \`moot_whoami\` 和 \`moot_list_projects\`，确认已绑定为「${input.userName}」并返回项目清单。`,
  ].join('\n');
}
