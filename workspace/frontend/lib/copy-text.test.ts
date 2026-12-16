import { describe, expect, it, vi } from 'vitest';
import { buildMcpInstallPrompt, copyTextSafely } from './copy-text';

describe('copyTextSafely & buildMcpInstallPrompt', () => {
  it('builds complete AI install prompt with origin/mcp, Bearer token, user identity and whoami check', () => {
    const prompt = buildMcpInstallPrompt({
      origin: 'http://192.168.1.10:8420/',
      userName: 'Alex',
      userRole: '后端工程师',
      mcpToken: 'moot_mcp_test_token_123456',
    });

    expect(prompt).toContain('http://192.168.1.10:8420/mcp');
    expect(prompt).toContain('Authorization: Bearer moot_mcp_test_token_123456');
    expect(prompt).toContain('Alex');
    expect(prompt).toContain('claude mcp add');
    expect(prompt).toContain('"mcpServers"');
    expect(prompt).toContain('moot_whoami');
  });

  it('falls back to offscreen textarea + document.execCommand(copy) on plain HTTP', async () => {
    const execSpy = vi.fn().mockReturnValue(true);
    const createdEl = {
      value: '',
      style: {} as Record<string, string>,
      parentNode: { removeChild: vi.fn() },
      setAttribute: vi.fn(),
      focus: vi.fn(),
      select: vi.fn(),
      setSelectionRange: vi.fn(),
    };
    const appendSpy = vi.fn();

    vi.stubGlobal('window', { isSecureContext: false });
    vi.stubGlobal('navigator', {});
    vi.stubGlobal('document', {
      activeElement: null,
      body: { appendChild: appendSpy },
      createElement: vi.fn().mockReturnValue(createdEl),
      execCommand: execSpy,
    });

    const ok = await copyTextSafely('http://192.168.1.10:8420/?invite=moot_inv_abc');
    expect(ok).toBe(true);
    expect(appendSpy).toHaveBeenCalledWith(createdEl);
    expect(createdEl.value).toBe('http://192.168.1.10:8420/?invite=moot_inv_abc');
    expect(createdEl.select).toHaveBeenCalled();
    expect(execSpy).toHaveBeenCalledWith('copy');
    expect(createdEl.parentNode.removeChild).toHaveBeenCalledWith(createdEl);

    vi.unstubAllGlobals();
  });

  it('uses navigator.clipboard.writeText in secure context and falls back if it rejects', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('NotAllowedError'));
    const execSpy = vi.fn().mockReturnValue(true);
    const createdEl = {
      value: '',
      style: {} as Record<string, string>,
      parentNode: { removeChild: vi.fn() },
      setAttribute: vi.fn(),
      focus: vi.fn(),
      select: vi.fn(),
      setSelectionRange: vi.fn(),
    };

    vi.stubGlobal('window', { isSecureContext: true });
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    vi.stubGlobal('document', {
      activeElement: null,
      body: { appendChild: vi.fn() },
      createElement: vi.fn().mockReturnValue(createdEl),
      execCommand: execSpy,
    });

    const ok = await copyTextSafely('hello-moot');
    expect(writeText).toHaveBeenCalledWith('hello-moot');
    expect(execSpy).toHaveBeenCalledWith('copy');
    expect(ok).toBe(true);

    vi.unstubAllGlobals();
  });
});
