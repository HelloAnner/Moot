'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Registry } = require('../src/registry');

test('loads the four bundled runtimes without an external service', async () => {
  const registry = new Registry();
  const catalog = await registry.getCatalog();
  assert.deepEqual(catalog.map((entry) => entry.name).sort(), ['antigravity', 'claude', 'codex', 'opencode']);
  assert.equal(registry.getCatalogSync(), catalog);
  assert.equal(registry.getEntry('unknown'), null);
  assert.ok(registry.getEnvFields('codex').length > 0);
  assert.ok(registry.getResolveRules('codex').length > 0);
});
