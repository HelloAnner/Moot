/**
 * Adapter registry — maps agent type names to adapter classes.
 */

'use strict';

const BaseAdapter = require('./base');
const ClaudeAdapter = require('./claude');
const CodexAdapter = require('./codex');
const OpenCodeAdapter = require('./opencode');
const AntigravityAdapter = require('./antigravity');

const ADAPTER_MAP = {
  claude: ClaudeAdapter,
  codex: CodexAdapter,
  opencode: OpenCodeAdapter,
  antigravity: AntigravityAdapter,
};

/**
 * Create an adapter instance for the given agent type.
 * @param {string} type - Agent type from the bundled catalog.
 * @param {object} opts - Adapter constructor options
 * @returns {BaseAdapter}
 */
function createAdapter(type, opts) {
  const AdapterClass = ADAPTER_MAP[type];
  if (!Object.hasOwn(ADAPTER_MAP, type)) {
    throw new Error(`Unknown agent type: ${type}. Supported: ${Object.keys(ADAPTER_MAP).join(', ')}`);
  }
  return new AdapterClass(opts);
}

module.exports = {
  BaseAdapter,
  ClaudeAdapter,
  CodexAdapter,
  OpenCodeAdapter,
  AntigravityAdapter,
  createAdapter,
  ADAPTER_MAP,
};
