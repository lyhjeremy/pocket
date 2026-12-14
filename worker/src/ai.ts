// AI calls: Workers AI by model slot, Gemini as the backup for T1 and T2 only, daily neuron budgets, mock mode for tests.
import { extractJson } from '@pocket/shared';
import { HttpError, type Env } from './env';
import { todayUtc } from './util';

export type Task = 'T1' | 'T2' | 'T3' | 'T4';
export const TASK_GROUP: Record<Task, 'parse' | 'name' | 'explain'> = { T1: 'parse', T2: 'parse', T3: 'name', T4: 'explain' };
export const DAILY_CAP: Record<'parse' | 'name' | 'explain', number> = { parse: 4500, explain: 3500, name: 1500 };
export const MAX_TOKENS: Record<Task, number> = { T1: 300, T2: 600, T3: 2500, T4: 1200 };

// Neurons per million tokens, input and output, from the live catalog on 2026-12-14 ($ per M tokens / $0.011 per 1,000 neurons).
export const PRICES: Record<string, [number, number]> = {
  '@cf/zai-org/glm-4.7-flash': [5500, 36364],
  '@cf/google/gemma-4-26b-a4b-it': [9091, 27273],
  '@cf/qwen/qwen3.8-27b': [40909, 290909],
  '@cf/meta/llama-3.3-70b-instruct-fp8-fast': [26636, 204818],
  '@cf/mistralai/mistral-small-3.1-24b-instruct': [31909, 50455],
  '@cf/openai/gpt-oss-20b': [18182, 27273],
};

export function neurons(model: string, inTok: number, outTok: number): number {
  const [a, b] = PRICES[model] ?? [10000, 50000];
  return (inTok * a + outTok * b) / 1e6;
}

export interface AiResult {
  data: unknown;
  provider: 'cloudflare' | 'gemini' | 'mock';
  model: string;
  in_tokens: number;
  out_tokens: number;
  neurons: number;
  ms: number;
  raw: string;
}

export function slotModel(env: Env, task: Task): string {
  return task === 'T3' ? env.MODEL_NAME : task === 'T4' ? env.MODEL_EXPLAIN : env.MODEL_PARSE;
}

async function usedToday(env: Env, group: string): Promise<number> {
  const r = await env.DB.prepare("SELECT COALESCE(SUM(neurons), 0) AS n FROM usage_daily WHERE day = ? AND task IN (SELECT value FROM json_each(?))")
    .bind(todayUtc(), JSON.stringify(Object.entries(TASK_GROUP).filter(([, g]) => g === group).map(([t]) => t)))
    .first<{ n: number }>();
  return r?.n ?? 0;
}

export async function remaining(env: Env): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const g of ['parse', 'name', 'explain'] as const) out[g] = Math.max(0, DAILY_CAP[g] - (await usedToday(env, g)));
  return out;
}

async function record(env: Env, task: Task, n: number, kind: 'call' | 'fallback' | 'error'): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO usage_daily (day, task, calls, neurons, fallbacks, errors) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(day, task) DO UPDATE SET calls = calls + excluded.calls, neurons = neurons + excluded.neurons, fallbacks = fallbacks + excluded.fallbacks, errors = errors + excluded.errors`,
  )
    .bind(todayUtc(), task, kind === 'call' ? 1 : 0, n, kind === 'fallback' ? 1 : 0, kind === 'error' ? 1 : 0)
    .run();
}

function usesJsonMode(model: string): boolean {
  return /llama-3\.3|glm-4\.7/.test(model);
}

/** One raw call to Workers AI. Returns the text reply and token counts. */
export async function runCloudflare(env: Env, model: string, system: string, user: string, maxTokens: number): Promise<{ text: string; inTok: number; outTok: number }> {
  const isQwen3 = /qwen3/.test(model);
  const input: Record<string, unknown> = {
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: isQwen3 ? `${user}\n/no_think` : user },
    ],
    max_tokens: maxTokens,
    temperature: 0,
  };
  if (usesJsonMode(model)) input.response_format = { type: 'json_object' };
  // Hybrid thinking models: thinking off, so no reasoning tokens are billed.
  if (isQwen3 || /glm-4|gemma-4/.test(model)) input.chat_template_kwargs = { enable_thinking: false };
  const out = (await withTimeout(env.AI.run(model as Parameters<Ai['run']>[0], input as never), timeoutFor(maxTokens))) as Record<string, unknown>;
  let text = '';
  if (typeof out.response === 'string') text = out.response;
  else if (out.response && typeof out.response === 'object') text = JSON.stringify(out.response);
  else if (Array.isArray(out.choices)) {
    const msg = (out.choices[0] as { message?: { content?: unknown } })?.message;
    text = typeof msg?.content === 'string' ? msg.content : JSON.stringify(msg?.content ?? '');
  }
  const usage = (out.usage ?? {}) as { prompt_tokens?: number; completion_tokens?: number };
  return { text, inTok: usage.prompt_tokens ?? Math.ceil((system.length + user.length) / 3), outTok: usage.completion_tokens ?? Math.ceil(text.length / 3) };
}

export async function runGemini(env: Env, system: string, user: string, maxTokens: number): Promise<{ text: string; inTok: number; outTok: number }> {
  if (!env.GEMINI_API_KEY) throw new Error('no_gemini_key');
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${env.GEMINI_MODEL}:generateContent`, {
    signal: AbortSignal.timeout(timeoutFor(maxTokens)),
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: user }] }],
      generationConfig: { temperature: 0, responseMimeType: 'application/json', maxOutputTokens: maxTokens * 4, thinkingConfig: { thinkingBudget: 0 } },
    }),
  });
  if (!res.ok) throw new Error(`gemini_${res.status}`);
  const body = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[]; usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number } };
  const text = body.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
  return { text, inTok: body.usageMetadata?.promptTokenCount ?? 0, outTok: body.usageMetadata?.candidatesTokenCount ?? 0 };
}

export interface Validator<T> {
  safeParse(x: unknown): { success: true; data: T } | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } };
}

function issuesText(e: { issues: { path: PropertyKey[]; message: string }[] }): string {
  return e.issues.slice(0, 3).map((i) => `${i.path.map(String).join('.') || 'reply'}: ${i.message}`).join('; ');
}

/** Calls a model, validates the JSON, retries once with the validation error. */
async function callValidated<T>(
  call: (user: string) => Promise<{ text: string; inTok: number; outTok: number }>,
  user: string,
  schema: Validator<T>,
  price: (i: number, o: number) => number,
): Promise<{ data: T; inTok: number; outTok: number; neurons: number; raw: string }> {
  let inTok = 0;
  let outTok = 0;
  let lastErr = '';
  let raw = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    const msg = attempt === 0 ? user : `${user}\n\nYour last reply failed: ${lastErr}. Reply again with only the corrected JSON object.`;
    const r = await call(msg);
    inTok += r.inTok;
    outTok += r.outTok;
    raw = r.text;
    try {
      const parsed = schema.safeParse(extractJson(r.text));
      if (parsed.success) return { data: parsed.data, inTok, outTok, neurons: price(inTok, outTok), raw };
      lastErr = issuesText(parsed.error);
    } catch (e) {
      lastErr = (e as Error).message;
    }
  }
  const err = new Error(`invalid_output: ${lastErr}`) as Error & { neurons?: number };
  err.neurons = price(inTok, outTok);
  throw err;
}

export interface RunOpts<T> {
  task: Task;
  system: string;
  user: string;
  schema: Validator<T>;
  mock: () => T;
  model?: string; // bake-off override
  allowGemini?: boolean;
}

/** Runs a task through its provider order: Cloudflare slot, then Gemini (T1 and T2 only). Throws 503 codes when both are unavailable. */
/** How long one model call may take: 20 seconds, or 50 ms per allowed output token if longer (a batch of merchant names needs more). A slower answer counts as a failure. */
function timeoutFor(maxTokens: number): number {
  return Math.max(20000, maxTokens * 50);
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([p, new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error('AI call timed out')), ms)))]).finally(() => clearTimeout(timer));
}

export async function runTask<T>(env: Env, o: RunOpts<T>): Promise<AiResult & { data: T }> {
  const t0 = Date.now();
  if (env.AI_MODE === 'mock') {
    await record(env, o.task, 0, 'call');
    return { data: o.mock(), provider: 'mock', model: 'mock', in_tokens: 0, out_tokens: 0, neurons: 0, ms: Date.now() - t0, raw: '' };
  }
  const group = TASK_GROUP[o.task];
  const geminiOk = (o.allowGemini ?? (o.task === 'T1' || o.task === 'T2')) && !!env.GEMINI_API_KEY;
  const overBudget = (await usedToday(env, group)) >= DAILY_CAP[group];
  const model = o.model ?? slotModel(env, o.task);
  if (!overBudget && env.AI_MODE !== 'down') {
    try {
      const r = await callValidated((u) => runCloudflare(env, model, o.system, u, MAX_TOKENS[o.task]), o.user, o.schema, (i, x) => neurons(model, i, x));
      await record(env, o.task, r.neurons, 'call');
      return { data: r.data, provider: 'cloudflare', model, in_tokens: r.inTok, out_tokens: r.outTok, neurons: r.neurons, ms: Date.now() - t0, raw: r.raw };
    } catch (e) {
      console.log(JSON.stringify({ ai_error: o.task, model, message: String((e as Error)?.message ?? e).slice(0, 300) }));
      await record(env, o.task, (e as { neurons?: number }).neurons ?? 0, 'error');
      // 4006: Cloudflare's own count says the free daily allowance is gone, which the Worker's estimate can miss.
      if (/\b4006\b/.test(String((e as Error)?.message))) { if (!geminiOk) throw new HttpError(503, 'budget_used'); }
      else if (!geminiOk) throw new HttpError(503, 'ai_unavailable', 'The AI could not answer.');
    }
  } else if (!geminiOk) {
    throw new HttpError(503, overBudget ? 'budget_used' : 'ai_unavailable');
  }
  try {
    const r = await callValidated((u) => runGemini(env, o.system, u, MAX_TOKENS[o.task]), o.user, o.schema, () => 0);
    await record(env, o.task, 0, 'fallback');
    return { data: r.data, provider: 'gemini', model: env.GEMINI_MODEL, in_tokens: r.inTok, out_tokens: r.outTok, neurons: 0, ms: Date.now() - t0, raw: r.raw };
  } catch {
    await record(env, o.task, 0, 'error');
    throw new HttpError(503, overBudget ? 'budget_used' : 'ai_unavailable');
  }
}
