// Random ids and keys with Web Crypto, available in browsers, Workers and Node 20+.

const B32 = 'abcdefghijklmnopqrstuvwxyz234567';

export function randomId(len = 16): string {
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  return Array.from(bytes, (b) => B32[b & 31]).join('');
}

export function base64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** 32 random bytes, base64url: 43 characters. */
export function randomKey(): string {
  return base64url(crypto.getRandomValues(new Uint8Array(32)));
}

export async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Compares two equal-length hex strings without an early exit. */
export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Parses "#t={id}.{key}" or "#v={id}.{key}". */
export function parseTripHash(hash: string): { kind: 'edit' | 'view'; id: string; key: string } | null {
  const m = /^#?([tv])=([a-z2-7]{16})\.([A-Za-z0-9_-]{43})$/.exec(hash);
  if (!m) return null;
  return { kind: m[1] === 't' ? 'edit' : 'view', id: m[2], key: m[3] };
}

/**
 * The view key that goes with an edit key. Anyone who can edit a trip can make its view link, and a view key
 * cannot be turned back into the edit key.
 */
export async function viewKeyFor(editKey: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`pocket-view:${editKey}`));
  return base64url(new Uint8Array(buf));
}
