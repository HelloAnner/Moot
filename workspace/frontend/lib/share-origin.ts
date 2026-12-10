/** Share links and pairing QR codes point at this Moot deployment. */
export function shareOrigin(): string {
  return typeof window === 'undefined' ? '' : window.location.origin;
}
