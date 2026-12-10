import { afterEach, expect, it, vi } from 'vitest';
import { docsUrl } from './docs-links';

afterEach(() => vi.unstubAllEnvs());

it('links to the Moot deployment guide by default', () => {
  vi.stubEnv('NEXT_PUBLIC_DOCS_URL', '');
  expect(docsUrl()).toBe('https://github.com/LevyXie/Moot/blob/main/workspace/README.md');
});

it('accepts a private guide configured by the deployment', () => {
  vi.stubEnv('NEXT_PUBLIC_DOCS_URL', '/help');
  expect(docsUrl()).toBe('/help');
});
