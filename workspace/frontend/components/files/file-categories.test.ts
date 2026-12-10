import { expect, it } from 'vitest';
import { getFileFilterGroup } from './file-utils';
it('separates PDFs, images, and documents', () => {
  expect(getFileFilterGroup('application/octet-stream','notes.md')).toBe('documents');
  expect(getFileFilterGroup('application/pdf','notes.pdf')).toBe('pdf');
  expect(getFileFilterGroup('image/png','image.png')).toBe('images');
});
