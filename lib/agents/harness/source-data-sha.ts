/**
 * SBPW v1 — the ONE hash of a source data section body (lowercase hex sha256 of its UTF-8 bytes). Its own tiny module so the client-safe
 * §6 renderer (render-pipeline-context.ts) can use it without importing the renderer's server-side dependencies. source-data.ts re-exports it.
 */
import { createHash } from 'crypto';

export function sourceDataSha256(body: string): string {
  return createHash('sha256').update(Buffer.from(body, 'utf8')).digest('hex');
}
