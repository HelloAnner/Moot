import { expect, it } from 'vitest';
import { getApiBaseUrl } from './api-base';

it('uses the current origin when no explicit endpoint is configured', () => {
  expect(getApiBaseUrl('')).toBe('');
  expect(getApiBaseUrl('/')).toBe('');
});

it('keeps an explicitly configured backend endpoint', () => {
  expect(getApiBaseUrl('https://moot.example/')).toBe('https://moot.example');
  expect(getApiBaseUrl('https://moot.example/api')).toBe('https://moot.example/api');
});
