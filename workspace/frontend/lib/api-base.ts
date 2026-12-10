/** Leave the base empty to use the same-origin workspace API proxy. */
export function getApiBaseUrl(configured = process.env.NEXT_PUBLIC_API_URL): string {
  return (configured || '').replace(/\/+$/, '');
}
