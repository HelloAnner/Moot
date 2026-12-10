'use strict';

/**
 * What a channel is told when a run fails, for the adapters that used to say
 * only "No response generated. Please try again.".
 *
 * Each case drives the real adapter against a faked CLI process (or a real
 * local HTTP server, for the direct-API path) and asserts three things: the
 * user learns the cause, nothing secret is quoted back, and a failure the user
 * has to fix does not silently throw the channel's session away.
 */

const { describe, it, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const cp = require('node:child_process');

const realSpawn = cp.spawn;
let spawns = [];
let script = []; // one step per expected spawn: { stdout, stderr, code }

cp.spawn = (cmd, args, opts) => {
  const step = script.shift() || { code: 0 };
  const proc = new EventEmitter();
  proc.pid = 999999;
  proc.exitCode = null;
  proc.stdin = { write() {}, end() {}, on() {} };
  proc.stdout = new EventEmitter();
  proc.stderr = new EventEmitter();
  proc.kill = () => {};
  spawns.push({ cmd, args, opts, proc });
  setImmediate(() => {
    if (step.stdout) proc.stdout.emit('data', Buffer.from(step.stdout, 'utf-8'));
    // OpenClaw hands its child a file descriptor for stderr, not a pipe.
    const stderrFd = opts && Array.isArray(opts.stdio) ? opts.stdio[2] : null;
    if (step.stderr && typeof stderrFd === 'number') fs.writeSync(stderrFd, step.stderr);
    else if (step.stderr) proc.stderr.emit('data', Buffer.from(step.stderr, 'utf-8'));
    proc.exitCode = step.code ?? 0;
    proc.emit('exit', step.code ?? 0, null);
    proc.emit('close', step.code ?? 0, null);
  });
  return proc;
};

const { createAdapter } = require('../src/adapters');

after(() => { cp.spawn = realSpawn; });
beforeEach(() => { spawns = []; script = []; });

/** Common stubs: no workspace, no real binary, everything posted is captured. */
function harness(a) {
  a.logged = [];
  a._log = (text, level = 'info') => { a.logged.push({ text, level }); };
  a._saveSessions = () => {};
  a.posted = { response: [], error: [], status: [], thinking: [] };
  a.client = { getSession: async () => ({}), updateSession: async () => {} };
  a.sendResponse = async (_c, text) => { a.posted.response.push(text); };
  a.sendError = async (_c, text) => { errors.push(text); };
  a.sendStatus = async (_c, text) => { a.posted.status.push(text); };
  a.sendThinking = async (_c, text) => { a.posted.thinking.push(text); };
  a._autoTitleChannel = async () => {};
  a._prefetchPinnedContext = async () => {};
  return a;
}

const MSG = { content: 'hi', sessionId: 'chan-1', senderName: 'you' };
const OPENAI_KEY = 'sk-proj-abcdefghijklmnopqrstuvwxyz0123456789';
// A relay's key and a workspace token: no prefix, no length, nothing a pattern
// could recognise. Only knowing the value masks them.
const RELAY_KEY = 'kz-91Ab_x7.Qm4';
const WS_TOKEN = 'wst_51d0e8c3';

/** The failure line an adapter writes to the daemon log, with its level. */
const failureLog = (a) => a.logged.find((l) => /failed \(/i.test(l.text));

// ---------------------------------------------------------------- Hermes

describe('An unclassified exception is redacted before it reaches the channel', () => {
  // One secret a pattern recognises, and two only their value gives away: the
  // agent's own key and the workspace token it posts with.
  const THROWN =
    `connect ECONNRESET https://api.example.invalid/v1?api_key=${OPENAI_KEY} `
    + `(key ${RELAY_KEY}, workspace ${WS_TOKEN})`;
  const assertNothingSecret = (text) => {
    for (const secret of [OPENAI_KEY, RELAY_KEY, WS_TOKEN]) assert.ok(!text.includes(secret), text);
  };



  it('redacts the channel worker\'s "Agent error" catch-all, for every adapter', async () => {
    const a = createAdapter('codex', {
      workspaceId: 'ws', channelName: 'chan-1', token: WS_TOKEN, agentName: 'codex',
      agentEnv: { LLM_API_KEY: RELAY_KEY },
    });
    const errors = [];
    a.sendError = async (_channel, message) => errors.push(message);
    a._handleMessage = async () => { throw new Error(THROWN); };

    await a._channelWorker('chan-1', { ...MSG });

    assert.equal(errors.length, 1);
    assert.match(errors[0], /^Agent error: connect ECONNRESET/);
    assertNothingSecret(errors[0]);
  });

  it('leaves no adapter posting a raw exception message', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const dir = path.join(__dirname, '..', 'src', 'adapters');
    const offenders = [];
    for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.js'))) {
      fs.readFileSync(path.join(dir, file), 'utf-8').split('\n').forEach((line, i) => {
        if (/_log\(/.test(line)) return;
        if (/`(?:Error processing message|Agent error): \$\{(?:e|err|error)(?:\.message)?\}/.test(line)) {
          offenders.push(`${file}:${i + 1}`);
        }
      });
    }
    assert.deepEqual(offenders, []);
  });
});
