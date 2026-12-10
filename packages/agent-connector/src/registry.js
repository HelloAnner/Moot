'use strict';

const bundled = require('../registry.json');

/**
 * Default support status — install only.
 */
const DEFAULT_SUPPORT = { install: true, workspace: false, collaboration: false };

/**
 * Sort catalog: featured entries first (by order), then the rest alphabetically.
 * Also ensures every entry has a support field.
 */
function _sortCatalog(catalog) {
  for (const entry of catalog) {
    if (!entry.support) entry.support = { ...DEFAULT_SUPPORT };
  }
  return catalog.sort((a, b) => {
    const af = a.featured ? 1 : 0;
    const bf = b.featured ? 1 : 0;
    if (af !== bf) return bf - af; // featured first
    if (af && bf) return (a.order || 999) - (b.order || 999); // by order within featured
    return (a.label || a.name).localeCompare(b.label || b.name); // alphabetical for the rest
  });
}

/** The agent catalog ships with the runtimes that implement it. */
class Registry {
  constructor() {
    this.catalog = _sortCatalog(structuredClone(bundled));
  }

  async getCatalog() {
    return this.getCatalogSync();
  }

  getCatalogSync() {
    return this.catalog;
  }

  /**
   * Get env field definitions for an agent type.
   */
  getEnvFields(agentType) {
    const catalog = this.getCatalogSync();
    const entry = catalog.find((e) => e.name === agentType);
    return entry ? (entry.env_config || []) : [];
  }

  /**
   * Get resolve_env rules for an agent type.
   */
  getResolveRules(agentType) {
    const catalog = this.getCatalogSync();
    const entry = catalog.find((e) => e.name === agentType);
    if (!entry || !entry.resolve_env) return [];
    return entry.resolve_env.rules || [];
  }

  /**
   * Get a single catalog entry by name.
   */
  getEntry(agentType) {
    return this.catalog.find((entry) => entry.name === agentType) || null;
  }
}

module.exports = { Registry };
