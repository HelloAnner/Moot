/** The Moot deployment and connector guide. Override at build time to use a local copy. */
export function docsUrl(): string {
  return process.env.NEXT_PUBLIC_DOCS_URL || 'https://github.com/LevyXie/Moot/blob/main/workspace/README.md';
}
