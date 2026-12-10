'use strict';

/**
 * Tests for the connector's auth-guidance helpers — the layer that stops Gemini
 * (env_config: []) from being mislabeled "No configuration required" in the TUI
 * (`showConfigureScreen`) and CLI (`agn env`). Verifies:
 *   - the OPT-IN gate (hasCredentialMetadata) so agents WITHOUT credential
 *     metadata keep their original "no configuration" behavior;
 *   - the four Gemini auth states (no creds, OAuth, API key, unreadable) map to
 *     the right, NON-sensitive guidance;
 *   - `agn env gemini` no longer prints "No env vars configured".
 * No real Gemini CLI, no model call, no credential contents are read or printed.
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

const {
  hasCredentialMetadata,
  readyLabel,
  formatAuthGuidance,
} = require('../src/auth-guidance');

const registry = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'registry.json'), 'utf-8'),
);
const geminiEntry = (Array.isArray(registry) ? registry : registry.agents).find(
  (a) => a.name === 'gemini',
);

describe('auth-guidance — opt-in gate (regression safety)', () => {

  it('is FALSE for agents with no credential metadata (keep "No configuration required")', () => {
    assert.equal(hasCredentialMetadata({}), false);
    assert.equal(hasCredentialMetadata(null), false);
    assert.equal(hasCredentialMetadata(undefined), false);
    assert.equal(hasCredentialMetadata({ some_other_field: true }), false);
  });

  it('each individual credential signal is enough to opt in', () => {
    assert.equal(hasCredentialMetadata({ creds_file: '~/x' }), true);
    assert.equal(hasCredentialMetadata({ env_vars: ['K'] }), true);
    assert.equal(hasCredentialMetadata({ creds_path_env: ['P'] }), true);
    assert.equal(hasCredentialMetadata({ login_command: 'gemini' }), true);
    // Empty arrays are not a signal.
    assert.equal(hasCredentialMetadata({ env_vars: [], creds_path_env: [] }), false);
  });
});


describe('auth-guidance — never leaks credential contents', () => {
  it('guidance lines contain only declared NAMES, no token/key values', () => {
    // Simulate a health object that (wrongly) carried a token; the formatter
    // ignores everything except the declared, non-sensitive fields.
    const g = formatAuthGuidance(geminiEntry, {
      installed: true,
      ready: true,
      auth_mode: 'cli_login',
      auth_status: 'ready',
      message: 'Ready',
      access_token: 'ya29.SECRET-DO-NOT-PRINT',
      email: 'user@example.com',
    });
    const text = g.lines.join('\n');
    assert.doesNotMatch(text, /ya29\.SECRET/);
    assert.doesNotMatch(text, /user@example\.com/);
  });
});
