// Calls to the Pocket Worker. The page talks to no other origin.
import type { Lang } from '@pocket/shared';

export const API = (import.meta.env.VITE_API as string | undefined) ?? 'http://127.0.0.1:8787';

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export async function call<T>(path: string, opts: { method?: string; body?: unknown; key?: string | null; signal?: AbortSignal } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  if (opts.key) headers.authorization = `Bearer ${opts.key}`;
  let res: Response;
  try {
    res = await fetch(API + path, { method: opts.method ?? 'GET', headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body), signal: opts.signal });
  } catch (e) {
    if ((e as Error).name === 'TimeoutError') throw new ApiError(0, 'timeout', 'timeout');
    if ((e as Error).name === 'AbortError') throw e;
    throw new ApiError(0, 'offline', 'offline');
  }
  let text = '';
  try {
    text = await res.text();
  } catch (e) {
    if ((e as Error).name === 'TimeoutError') throw new ApiError(0, 'timeout', 'timeout');
    throw new ApiError(0, 'offline', 'offline');
  }
  let body: { error?: string; message?: string } | null = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    throw new ApiError(res.status || 502, 'bad_response', '');
  }
  if (!res.ok) throw new ApiError(res.status, body?.error ?? 'error', body?.message ?? '');
  return body as T;
}

export interface Member {
  id: string;
  name: string;
  aliases: string[];
}

export interface Expense {
  id: string;
  kind: 'expense' | 'transfer';
  date: string;
  description: string;
  payer_id: string;
  amount_minor: number;
  currency: string;
  rate: string;
  rate_date: string;
  rate_source: 'ecb' | 'manual' | 'same';
  rate_entered_by: string | null;
  settle_minor: number;
  split_mode: 'equal' | 'shares' | 'exact';
  split: { member_id: string; weight?: number; amount_minor?: number }[];
  shares_minor: { member_id: string; settle_minor: number }[];
  source: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  version: number;
}

export interface TripData {
  trip: { id: string; name: string; place: string; settle_currency: string; default_currency: string; created_at: string; last_changed_at: string; version: number; delete_on: string };
  members: Member[];
  expenses: Expense[];
  role: 'edit' | 'view';
}

export interface DraftResponse {
  draft: import('@pocket/shared').Draft;
  provider: string;
  model: string;
}

export interface ExplainResponse {
  answer: import('@pocket/shared').Explanation;
  judgment: 'likely_scam' | 'unclear' | 'looks_real';
  signals: string[];
  rule_hits: string[];
  act_by: import('@pocket/shared').ActByResult;
  amount_confirmed: boolean;
  removed_count: number;
  routes: { kind: string; text: string; source_url: string }[];
  provider: string;
}

export type { Lang };
