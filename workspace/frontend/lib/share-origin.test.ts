import { afterEach, expect, it, vi } from 'vitest';
import { shareOrigin } from './share-origin';

afterEach(() => vi.unstubAllGlobals());

it.each(['https://moot.example.com', 'http://localhost:3001'])('uses the Moot origin %s', (origin) => {
  vi.stubGlobal('window', { location: new URL(origin + '/team') });
  expect(shareOrigin()).toBe(origin);
});
