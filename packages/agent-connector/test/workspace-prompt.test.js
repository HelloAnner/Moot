'use strict';

/**
 * Workspace-prompt identity tests.
 *
 * Guards the per-agent skill naming that fixes cross-agent identity clobbering:
 * two agents sharing a working directory used to overwrite one shared
 * `openagents-workspace.md`, so the `source: openagents:<name>` embedded in
 * its curl commands belonged to whichever agent wrote last — and files one
 * agent uploaded were attributed to the other in the workspace Files list.
 */

const { describe, it } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  workspaceSkillName,
  buildClaudeSkillMd,
  buildOpenCodeSkillMd,
  buildClaudeSystemPrompt,
} = require('../src/adapters/workspace-prompt');

const COMMON = {
  endpoint: 'https://example.test',
  workspaceId: 'ws-1',
  token: 'tok',
  channelName: 'general',
  disabledModules: new Set(),
};

// Agent Skills spec: lowercase kebab-case, no leading/trailing/consecutive
// hyphens, at most 64 characters (https://agentskills.io/specification).
const SPEC_NAME_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

describe('workspaceSkillName', () => {
  it('namespaces the skill by agent, keeping already-valid names readable', () => {
    assert.strictEqual(workspaceSkillName('qiyue-bot'), 'openagents-workspace-qiyue-bot');
  });

  it('falls back to a stable default for empty names', () => {
    assert.strictEqual(workspaceSkillName(''), 'openagents-workspace-agent');
    assert.strictEqual(workspaceSkillName(undefined), 'openagents-workspace-agent');
  });

  it('always emits a spec-compliant name, whatever the agent name', () => {
    const hostile = [
      'My_Agent', 'UPPER', 'my agent/№1', '---a__B---', '.dots.everywhere.',
      '中文名字', 'a'.repeat(64), `X${'-'.repeat(30)}y`, '🤖',
    ];
    for (const name of hostile) {
      const skill = workspaceSkillName(name);
      assert.ok(skill.length <= 64, `${skill} exceeds 64 chars`);
      assert.match(skill, SPEC_NAME_RE, `${skill} is not lowercase kebab-case`);
    }
  });

  it('is deterministic', () => {
    assert.strictEqual(workspaceSkillName('My_Agent'), workspaceSkillName('My_Agent'));
  });

  it('keeps agents distinct when normalization would make their names collide', () => {
    // Case/underscore folding maps both to "my-agent" — converging would
    // silently reintroduce the shared-identity clobbering.
    assert.notStrictEqual(workspaceSkillName('My_Agent'), workspaceSkillName('my-agent'));
    // Truncation of long names must not collide either.
    const stem = 'a'.repeat(60);
    assert.notStrictEqual(workspaceSkillName(`${stem}x`), workspaceSkillName(`${stem}y`));
  });
});

describe('skill markdown identity', () => {
  for (const [label, build] of [
    ['claude', buildClaudeSkillMd],
    ['opencode', buildOpenCodeSkillMd],
  ]) {
    it(`${label}: frontmatter name and curl source both carry the agent identity`, () => {
      const md = build({ ...COMMON, agentName: 'qiyue-bot' });
      assert.match(md, /^---\nname: openagents-workspace-qiyue-bot\n/);
      assert.ok(md.includes('openagents:qiyue-bot'), 'curl commands must embed the agent identity');
      assert.ok(!md.includes('\nname: openagents-workspace\n'), 'must not use the shared legacy skill name');
    });
  }

  it('two agents produce distinctly named skills (no last-writer-wins)', () => {
    const a = buildClaudeSkillMd({ ...COMMON, agentName: 'qiyue-bot' });
    const b = buildClaudeSkillMd({ ...COMMON, agentName: 'cherie-bot' });
    assert.match(a, /name: openagents-workspace-qiyue-bot/);
    assert.match(b, /name: openagents-workspace-cherie-bot/);
    assert.ok(!a.includes('cherie-bot'));
    assert.ok(!b.includes('qiyue-bot'));
  });
});

describe('claude system prompt (skills mode)', () => {
  it('points the model at its own per-agent skill', () => {
    const prompt = buildClaudeSystemPrompt({
      agentName: 'qiyue-bot',
      workspaceId: 'ws-1',
      channelName: 'general',
      toolMode: 'skills',
    });
    assert.ok(prompt.includes('openagents-workspace-qiyue-bot skill'));
    assert.ok(prompt.includes('.claude/skills/openagents-workspace-qiyue-bot/SKILL.md'));
    assert.ok(!/openagents-workspace skill/.test(prompt), 'must not reference the shared legacy skill name');
  });
});





describe('ClaudeAdapter._buildSkillsCmd', () => {
  it('writes a per-agent skill file and removes the legacy shared one', () => {
    const ClaudeAdapter = require('../src/adapters/claude');
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oa-skill-test-'));
    try {
      const skillDir = path.join(workDir, '.claude', 'skills');
      fs.mkdirSync(skillDir, { recursive: true });
      // Simulate a stale shared file written by ANOTHER agent (pre-fix layout).
      const legacy = path.join(skillDir, 'openagents-workspace.md');
      fs.writeFileSync(legacy, 'source: openagents:cherie-bot');
      const flat = path.join(skillDir, 'openagents-workspace-qiyue-bot.md');
      fs.writeFileSync(flat, 'obsolete skill');
      fs.mkdirSync(path.join(skillDir, 'openagents-workspace-cherie-bot'));
      fs.writeFileSync(path.join(skillDir, 'openagents-workspace-cherie-bot', 'SKILL.md'), 'other agent');

      const adapter = new ClaudeAdapter({
        workspaceId: 'ws-1',
        channelName: 'general',
        token: 'tok',
        agentName: 'qiyue-bot',
        workingDir: workDir,
        toolMode: 'skills',
      });
      adapter._log = () => {};

      const { skillFile } = adapter._buildSkillsCmd(['claude'], 'general');

      assert.strictEqual(skillFile, path.join(skillDir, 'openagents-workspace-qiyue-bot', 'SKILL.md'));
      if (process.platform !== 'win32') assert.equal(fs.statSync(skillFile).mode & 0o777, 0o600);
      assert.ok(!fs.existsSync(flat));
      assert.equal(fs.readFileSync(path.join(skillDir, 'openagents-workspace-cherie-bot', 'SKILL.md'), 'utf8'), 'other agent');
      const content = fs.readFileSync(skillFile, 'utf-8');
      assert.ok(content.includes('openagents:qiyue-bot'));
      assert.ok(!content.includes('cherie-bot'));
      assert.ok(!fs.existsSync(legacy), 'legacy shared skill file must be deleted');
    } finally {
      fs.rmSync(workDir, { recursive: true, force: true });
    }
  });
});
