import { HttpError, type Env } from './env';
import { sha256Hex } from '@pocket/shared';

export function nowIso(): string {
  return new Date().toISOString();
}

export function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

export function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });
}

export function corsHeaders(req: Request, env: Env): Record<string, string> {
  const origin = req.headers.get('origin') ?? '';
  const allowed = env.ALLOWED_ORIGINS.split(',').map((s) => s.trim());
  const ok = allowed.includes(origin);
  return ok
    ? {
        'access-control-allow-origin': origin,
        'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
        'access-control-allow-headers': 'authorization, content-type',
        'access-control-max-age': '86400',
        vary: 'origin',
      }
    : { vary: 'origin' };
}

export async function readJson(req: Request, max = 32 * 1024): Promise<unknown> {
  const len = Number(req.headers.get('content-length') ?? '0');
  if (len > max) throw new HttpError(413, 'too_large');
  const text = await req.text();
  if (text.length > max) throw new HttpError(413, 'too_large');
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, 'bad_json');
  }
}

export function bearer(req: Request): string | null {
  const h = req.headers.get('authorization') ?? '';
  const m = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(h);
  return m ? m[1] : null;
}

export async function visitorHash(req: Request, env: Env): Promise<string> {
  const ip = req.headers.get('cf-connecting-ip') ?? 'local';
  return (await sha256Hex(`${env.IP_SALT_SEED ?? 'dev-salt'}|${todayUtc()}|${ip}`)).slice(0, 32);
}

export async function bump(env: Env, metric: string, n = 1): Promise<void> {
  await env.DB.prepare('INSERT INTO counts_daily (day, metric, n) VALUES (?, ?, ?) ON CONFLICT(day, metric) DO UPDATE SET n = n + excluded.n')
    .bind(todayUtc(), metric, n)
    .run();
}

/** Counts a hit in a fixed window and throws 429 when over the cap. */
/** Browser tests run every request from one address; they may turn limits off, but only with the AI mocked. */
export function limitsOffForTest(env: Env): boolean {
  return limitsOff(env);
}

function limitsOff(env: Env): boolean {
  return env.AI_MODE === 'mock' && env.TEST_NO_LIMITS === '1';
}

export async function windowLimit(env: Env, bucket: string, windowKey: string, cap: number): Promise<void> {
  if (limitsOff(env)) return;
  const row = await env.DB.prepare(
    'INSERT INTO limits_window (bucket, window, n) VALUES (?, ?, 1) ON CONFLICT(bucket, window) DO UPDATE SET n = n + 1 RETURNING n',
  )
    .bind(bucket, windowKey)
    .first<{ n: number }>();
  if ((row?.n ?? 0) > cap) throw new HttpError(429, 'rate_limited', 'Too many requests. Try again later.');
}

export function hourKey(): string {
  return new Date().toISOString().slice(0, 13);
}

export async function burst(env: Env, key: string): Promise<void> {
  if (!env.BURST || limitsOff(env)) return;
  try {
    const r = await env.BURST.limit({ key });
    if (!r.success) throw new HttpError(429, 'rate_limited', 'Too many requests. Wait a minute.');
  } catch (e) {
    if (e instanceof HttpError) throw e;
  }
}
