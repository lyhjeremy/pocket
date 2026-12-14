// Schemas shared by the Worker and the app: API payloads and AI task outputs.
import { z } from 'zod';
import { isCurrency } from './currencies';
import { DOC_KINDS, SCAM_SIGNALS } from './paper';
import { isValidIso } from './dates';

export const isoDate = z.string().refine(isValidIso, 'Must be a real date as YYYY-MM-DD');
export const currencyCode = z.string().refine(isCurrency, 'Unknown currency code');
export const memberId = z.string().regex(/^[a-z0-9]{1,12}$/);

export const LIMITS = {
  members: 20,
  expenses: 1000,
  sentence: 300,
  ocrText: 4000,
  docText: 6000,
  // Masking swaps numbers for placeholders such as [CARD_1], so the text sent can be longer than what was typed.
  docTextMasked: 9000,
  nameLen: 40,
  memberName: 24,
  description: 120,
  aliases: 5,
  merchantKeys: 100,
} as const;

export const memberSchema = z.object({
  id: memberId,
  name: z.string().trim().min(1).max(LIMITS.memberName),
  aliases: z.array(z.string().trim().min(1).max(24)).max(LIMITS.aliases).default([]),
});

export const createTripSchema = z.object({
  name: z.string().trim().min(1).max(LIMITS.nameLen),
  place: z.string().trim().max(LIMITS.nameLen).default(''),
  settle_currency: currencyCode,
  default_currency: currencyCode,
  members: z.array(memberSchema).min(2).max(LIMITS.members),
});

export const patchTripSchema = z.object({
  name: z.string().trim().min(1).max(LIMITS.nameLen).optional(),
  place: z.string().trim().max(LIMITS.nameLen).optional(),
  default_currency: currencyCode.optional(),
  settle_currency: currencyCode.optional(),
  members: z.array(memberSchema).min(2).max(LIMITS.members).optional(),
  version: z.number().int(),
});

export const splitEntrySchema = z.object({
  member_id: memberId,
  weight: z.number().int().positive().optional(),
  amount_minor: z.number().int().nonnegative().optional(),
});

export const expenseInputSchema = z.object({
  kind: z.enum(['expense', 'transfer']),
  date: isoDate,
  description: z.string().trim().min(1).max(LIMITS.description),
  payer_id: memberId,
  amount_minor: z.number().int().positive(),
  currency: currencyCode,
  rate: z.string().regex(/^\d+(\.\d+)?$/),
  rate_date: isoDate,
  rate_source: z.enum(['ecb', 'manual', 'same']),
  rate_entered_by: z.string().max(LIMITS.memberName).optional(),
  settle_minor: z.number().int(),
  split_mode: z.enum(['equal', 'shares', 'exact']),
  split: z.array(splitEntrySchema).min(1).max(LIMITS.members),
  shares_minor: z.array(z.object({ member_id: memberId, settle_minor: z.number().int() })).min(1).max(LIMITS.members),
  source: z.enum(['sentence', 'receipt', 'form', 'settle']),
  version: z.number().int().optional(),
});
export type ExpenseInput = z.infer<typeof expenseInputSchema>;

// ---------- AI task outputs ----------

const looseNumber = z.preprocess((v) => (typeof v === 'string' ? Number(v.replace(/[^\d.-]/g, '')) : v), z.number());

export const t1OutputSchema = z.object({
  payer: z.string().nullable(),
  amount: looseNumber.nullable(),
  currency: z.string().nullable(),
  date: z.string().nullable().optional(),
  description: z.string().nullable().optional(),
  split_mode: z.enum(['equal', 'shares', 'exact']).nullable().optional(),
  split: z.record(z.string(), looseNumber).nullable().optional(),
  unsure: z.array(z.string()).default([]),
});
export type T1Output = z.infer<typeof t1OutputSchema>;

export const t2OutputSchema = z.object({
  merchant: z.string().nullable(),
  total: looseNumber.nullable(),
  currency: z.string().nullable(),
  date: z.string().nullable().optional(),
  items: z.array(z.object({ name: z.string(), amount: looseNumber })).default([]),
  unsure: z.array(z.string()).default([]),
});
export type T2Output = z.infer<typeof t2OutputSchema>;

export const SUB_CATEGORIES = [
  'video', 'music', 'books', 'software', 'storage', 'news', 'fitness', 'wellness', 'food', 'shopping', 'gaming', 'education',
  'phone', 'internet', 'utilities', 'insurance', 'home', 'transport', 'groceries', 'restaurants', 'retail', 'other',
] as const;

export const t3OutputSchema = z.object({
  results: z.array(
    z.object({
      key: z.string(),
      name: z.string(),
      category: z.string().transform((x) => ((SUB_CATEGORIES as readonly string[]).includes(x) ? x : 'other')),
      confidence: z.enum(['high', 'medium', 'low']),
    }),
  ),
});
export type T3Output = z.infer<typeof t3OutputSchema>;

const actBySchema = z
  .union([
    z.object({ type: z.literal('fixed'), date: z.string() }),
    z.object({
      type: z.literal('relative'),
      days: z.number().int(),
      business_days: z.boolean().default(false),
      from: z.enum(['receipt', 'document_date']).default('receipt'),
      document_date: z.string().nullable().optional(),
    }),
  ])
  .nullable();

export const t4OutputSchema = z.object({
  kind: z.string().transform((k) => ((DOC_KINDS as readonly string[]).includes(k) ? k : 'other') as (typeof DOC_KINDS)[number]),
  sender_as_written: z.string().default(''),
  scam_judgment: z.enum(['likely_scam', 'unclear', 'looks_real']),
  scam_signals: z.array(z.string()).default([]).transform((xs) => xs.filter((x) => (SCAM_SIGNALS as readonly string[]).includes(x)) as (typeof SCAM_SIGNALS)[number][]),
  amount_due: looseNumber.nullable(),
  currency: z.string().nullable().default(null),
  act_by: actBySchema.default(null),
  act_by_quote: z.string().default(''),
  what_it_is: z.string(),
  next_steps: z.array(z.string()).max(6).transform((xs) => xs.slice(0, 4)),
  contacts_used: z.array(z.string()).default([]),
});
export type T4Output = z.infer<typeof t4OutputSchema>;

// ---------- API request bodies for AI routes ----------

export const lang = z.enum(['en', 'zh-Hant', 'zh-Hans']);
export type Lang = z.infer<typeof lang>;

export const parseExpenseReq = z.object({
  sentence: z.string().trim().min(1).max(LIMITS.sentence),
  me: memberId.nullable(),
  today: isoDate,
  lang,
});

export const parseReceiptReq = z.object({
  text: z.string().trim().min(1).max(LIMITS.ocrText),
  me: memberId.nullable(),
  today: isoDate,
  lang,
});

export const nameMerchantsReq = z.object({
  keys: z.array(z.string().min(1).max(80)).min(1).max(LIMITS.merchantKeys),
});

export const explainReq = z.object({
  text: z.string().trim().min(1).max(LIMITS.docTextMasked),
  receipt_date: isoDate,
  lang,
});
