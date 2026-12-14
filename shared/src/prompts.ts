// Prompts for the four AI tasks (specs/ai-and-evals.md). Version numbers are logged with every call.
import type { Lang } from './schemas';
import { SUB_CATEGORIES } from './schemas';
import { DOC_KINDS, SCAM_SIGNALS } from './paper';

export const PROMPT_VERSION = { T1: 't1.v2', T2: 't2.v2', T3: 't3.v1', T4: 't4.v2' } as const;

export interface TripContext {
  members: { name: string; aliases: string[] }[];
  me: string | null; // member name
  place: string;
  default_currency: string;
  today: string;
}

const CURRENCY_HINTS =
  'Infer the currency from symbols, words and the trip place: 蚊 or 文 in Hong Kong is HKD; 块, 塊 or 元 in mainland China is CNY; 元 in Taiwan is TWD; 円, 円 or yen is JPY; 원 or won is KRW; baht or ฿ is THB; ¥ in Japan is JPY and in China is CNY; $ alone uses the default currency unless the place says otherwise. ' +
  'If nothing in the message or place points to a currency, use the default currency.';

export const T1_SYSTEM = `You turn one message about a shared expense into JSON. The group's members are listed with their aliases. "me" is the member who wrote the message; words like I, me, my, 我, 我哋, 我們, 我们 mean them; "we", "us", "all of us", "大家", "我哋", "我們" with no names mean every member.
Return only one JSON object with these keys:
payer: the member name who paid,
amount: the total paid as a number (multiply per-person prices by the number of people; ignore currency symbols),
currency: ISO 4217 code,
date: YYYY-MM-DD (today unless the message says another day, such as yesterday),
description: a short description in the message's language,
split_mode: "equal", "shares" or "exact",
split: an object from member name to weight (equal and shares) or to their exact amount (exact),
unsure: a list of key names you had to guess.
${CURRENCY_HINTS}
Leave out anyone the message excludes. When someone covers another person's share, add that share's weight to the person covering it and leave out the covered person.
If the payer or any split member is not clearly one of the members, put that key in unsure.
Use member names exactly as listed. No text outside the JSON.`;

export function t1User(ctx: TripContext, sentence: string): string {
  return JSON.stringify({
    members: ctx.members.map((m) => (m.aliases.length ? { name: m.name, aliases: m.aliases } : { name: m.name })),
    me: ctx.me,
    trip_place: ctx.place || null,
    default_currency: ctx.default_currency,
    today: ctx.today,
    message: sentence,
  });
}

export const T2_SYSTEM = `You read OCR text from a photo of a receipt and return JSON. The text may contain OCR errors, such as a colon or comma in place of a decimal point, or a letter in place of a digit.
Return only one JSON object with these keys:
merchant: the shop or restaurant name as printed,
total: the final amount paid as a number, including tax, tip and service charge,
currency: ISO 4217 code,
date: YYYY-MM-DD or null,
items: a list of {name, amount} for the line items you can read (amounts are line totals),
unsure: a list of key names you had to guess.
${CURRENCY_HINTS}
Do not invent items that are not in the text. No text outside the JSON.`;

export function t2User(ctx: TripContext, text: string): string {
  return JSON.stringify({ trip_place: ctx.place || null, default_currency: ctx.default_currency, today: ctx.today, ocr_text: text });
}

export const T3_SYSTEM = `For each merchant descriptor from a bank or card statement, say which company or service it most likely is, as people know it.
Return only JSON: {"results": [{"key": the descriptor exactly as given, "name": the clean name, "category": one of ${JSON.stringify(SUB_CATEGORIES)}, "confidence": "high", "medium" or "low"}]}.
If you do not recognize a descriptor, return it tidied up in normal capitalization with confidence "low". Return one result per descriptor, in the same order.`;

export function t3User(keys: string[]): string {
  return JSON.stringify({ descriptors: keys });
}

const LANG_NAME: Record<Lang, string> = {
  en: 'plain English',
  'zh-Hant': 'Traditional Chinese (繁體中文, as used in Hong Kong and Taiwan)',
  'zh-Hans': 'Simplified Chinese (简体中文)',
};

export function t4System(lang: Lang): string {
  return `You explain a letter, bill, notice or message that someone received, for a family member who may read Chinese more easily than English. Some numbers are hidden as [ACCOUNT-1], [CARD-1] and similar; leave them as they are.
Return only one JSON object with these keys:
kind: one of ${JSON.stringify(DOC_KINDS)},
sender_as_written: who the document says it is from, quoted,
scam_judgment: "likely_scam", "unclear" or "looks_real",
scam_signals: a list from ${JSON.stringify(SCAM_SIGNALS)} (empty when it looks real),
amount_due: the amount this person may need to pay, as a number, or null,
currency: ISO 4217 code or null,
act_by: null, or {"type": "fixed", "date": "YYYY-MM-DD"} when the document states a date to act by, or {"type": "relative", "days": N, "business_days": true or false, "from": "receipt" or "document_date", "document_date": "YYYY-MM-DD" or null} when it gives a rule such as "within 5 days of receipt" or "within 180 days of this notice",
act_by_quote: the exact words the date or rule came from,
what_it_is: one sentence in ${LANG_NAME[lang]},
next_steps: 1 to 4 short steps in ${LANG_NAME[lang]},
contacts_used: every phone number, website or email your answer mentions.
Rules:
- Only mention phone numbers, websites or emails that appear in the document. If you judge it a likely scam, mention none from the document and tell the person not to reply, click or pay.
- For act_by, never compute a date yourself from a rule; return the rule. If there is a reply deadline and a later appearance date, act_by is the earlier one.
- amount_due is null for scams and for documents that say they are not a bill; for an explanation of benefits it is what the person may owe the provider.
- Write the sentences in ${LANG_NAME[lang]} even when the document is in another language. No text outside the JSON.`;
}

export function t4User(maskedText: string, receiptDate: string): string {
  return JSON.stringify({ received_on: receiptDate, document: maskedText });
}
