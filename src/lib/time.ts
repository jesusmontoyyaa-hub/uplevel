/** Time helpers for server queries (kept out of components so renders stay pure). */
export function isoNow(): string {
  return new Date().toISOString();
}

export function isoDaysAgo(days: number): string {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
}
