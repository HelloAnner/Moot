import { afterEach, describe, expect, it } from 'vitest';

import { agentLabel } from './helpers';
import { setActiveLocale } from './i18n/active-locale';

describe('agentLabel', () => {
  afterEach(() => setActiveLocale('en-US'));

  it("leaves a user's own agent called yumi alone", () => {
    expect(agentLabel({ agentName: 'yumi' })).toBe('yumi');
    expect(agentLabel({ agentName: 'yumi' })).toBe('yumi');
  });

  it('prefers a display name someone set', () => {
    expect(agentLabel({ agentName: 'yumi', displayName: 'Helper' })).toBe('Helper');
    expect(agentLabel({ agentName: 'coder', displayName: '  ' })).toBe('coder');
  });
});
