import { describe, it, expect } from 'vitest';
import { curatedModelsFitEndpoint, hostOf } from './model-picker';

describe('hostOf', () => {
  it('keeps only the lowercased hostname', () => {
    expect(hostOf('https://user:secret@Relay.Example.com:8443/v1')).toBe('relay.example.com');
  });

  it('reads a URL written without a scheme', () => {
    expect(hostOf('api.deepseek.com/v1')).toBe('api.deepseek.com');
  });

  it('is null for nothing', () => {
    expect(hostOf('')).toBeNull();
    expect(hostOf(null)).toBeNull();
  });
});

describe('curatedModelsFitEndpoint', () => {
  it('keeps the list when the node reports no endpoint', () => {
    expect(curatedModelsFitEndpoint({ baseUrlHost: null, modelsProvider: 'openai' })).toBe(true);
    expect(curatedModelsFitEndpoint({ baseUrlHost: undefined, modelsProvider: null })).toBe(true);
  });

  it('drops the list for a relay', () => {
    expect(
      curatedModelsFitEndpoint({ baseUrlHost: 'relay.example.com', modelsProvider: 'openai' }),
    ).toBe(false);
  });

  it("keeps it for the provider's own endpoint", () => {
    expect(
      curatedModelsFitEndpoint({
        baseUrlHost: 'generativelanguage.googleapis.com',
        modelsProvider: 'google',
        providerBaseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/',
      }),
    ).toBe(true);
  });

  it('knows the SDK default host of a provider with no base_url', () => {
    expect(curatedModelsFitEndpoint({ baseUrlHost: 'api.openai.com', modelsProvider: 'openai' })).toBe(true);
  });

  it("drops it when another vendor's endpoint drives the agent", () => {
    expect(
      curatedModelsFitEndpoint({ baseUrlHost: 'api.anthropic.com', modelsProvider: 'openai' }),
    ).toBe(false);
  });

  it('drops a vendor-curated list once any endpoint is set', () => {
    expect(curatedModelsFitEndpoint({ baseUrlHost: 'api.moonshot.cn', modelsProvider: null })).toBe(false);
  });
});
