/**
 * Poll-cursor persistence: a restarted adapter resumes where it left off
 * instead of jumping to the head of the stream (which silently dropped every
 * message that arrived while it was down). Replay is bounded by age.
 */
const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const BaseAdapter = require('../src/adapters/base');
const { STALE_MESSAGE_MAX_AGE_MS, CURSOR_RESUME_MAX_AGE_MS } = BaseAdapter;

class StubAdapter extends BaseAdapter {
  constructor(opts) {
    super({ workspaceId: 'ws-1', channelName: 'general', token: 't', agentName: 'stub', ...opts });
    this._log = () => {};
    this.handled = [];
    this.statuses = [];
  }
  async _handleMessage(msg) { this.handled.push(msg); }
  async sendStatus(channel, text) { this.statuses.push({ channel, text }); }
}

function makeAdapter(tmp, opts = {}) {
  const a = new StubAdapter(opts);
  a._cursorFile = path.join(tmp, 'cursor.json');
  a.client = {
    getHeadEventId: async () => 'head-1',
    pollPending: async () => ({ messages: [], cursor: null }),
  };
  return a;
}

/** Run exactly one iteration of the poll loop. */
async function pollOnce(adapter) {
  adapter._running = true;
  adapter._sleep = async () => { adapter._running = false; };
  await adapter._pollLoop();
}

function msg(id, ageMs, extra = {}) {
  return {
    messageId: id, sessionId: 'general', senderType: 'human', senderName: 'user',
    content: `m-${id}`, messageType: 'chat', metadata: {},
    createdAt: new Date(Date.now() - ageMs).toISOString(), ...extra,
  };
}
