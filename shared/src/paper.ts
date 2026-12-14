// Code rules applied after the AI explains a document: scam rules, contact filter, amount check (specs/paperwork.md).
import { computeActBy, type ActBy, type ActByResult } from './dates';
import { normalizeText, findLinks, findPhones, phoneDigits, hostOf, EMAIL_SRC } from './text';

export const DOC_KINDS = [
  'utility_bill', 'medical_bill', 'insurance_eob', 'tax_notice', 'jury_summons', 'housing_notice', 'traffic_or_parking_ticket',
  'bank_or_card_notice', 'government_benefits', 'school_notice', 'delivery_message', 'debt_collection', 'other',
] as const;
export type DocKind = (typeof DOC_KINDS)[number];

export const SCAM_SIGNALS = [
  'gift_cards_or_crypto', 'threat_of_arrest_or_deportation', 'extreme_urgency', 'secrecy', 'asks_for_codes_or_passwords',
  'link_not_official_domain', 'pay_a_person_or_wire', 'sender_mismatch', 'too_good_to_be_true', 'unexpected_small_fee',
] as const;
export type ScamSignal = (typeof SCAM_SIGNALS)[number];

export type Judgment = 'likely_scam' | 'unclear' | 'looks_real';

export interface Explanation {
  kind: DocKind;
  sender_as_written: string;
  scam_judgment: Judgment;
  scam_signals: ScamSignal[];
  amount_due: number | null;
  currency: string | null;
  act_by: ActBy | null;
  act_by_quote: string;
  what_it_is: string;
  next_steps: string[];
  contacts_used: string[];
}

export interface OfficialOrg {
  id: string;
  names: string[]; // words that show a document claims to be from this organization
  domains: string[];
}

export interface OfficialContact {
  kind: DocKind | 'scam_report' | 'usps' | 'irs' | 'ssa' | 'bank';
  route: Record<'en' | 'zh-Hant' | 'zh-Hans', string>;
  contacts: string[]; // phone numbers or URLs that the route may mention
  source_url: string;
  checked_on: string;
}

// ---------- Scam rules (can only add a warning) ----------

export interface RuleHit {
  signal: ScamSignal;
  quote: string;
}

const PAY_WORDS = /\b(?:pay|paying|payment|buy|purchase|send|get|pick up|scratch|read (?:me|us)|fine|owe|bail|tax(?:es)?|fee|settle)\b|付款|支付|購買|购买|買|买|發給|发给|繳|缴/i;
const NEGATED = /\b(?:never|not|don't|dont|do not|won't|will not|no one should)\b[^.\n]{0,25}$/i;

/** Each rule returns the quoted words that triggered it, or null. Rules can only add a warning. */
const RULES: { signal: ScamSignal; test: (t: string) => string | null }[] = [
  {
    signal: 'gift_cards_or_crypto',
    test: (t) => {
      const crypto = /\b(?:bitcoin(?: atm)?|btc|usdt|tether|crypto(?:currency)? (?:atm|kiosk|wallet|machine)|crypto kiosk)\b|比特幣|比特币|加密貨幣|加密货币|泰達幣|泰达币|虛擬貨幣|虚拟货币/i.exec(t);
      if (crypto) return crypto[0];
      const card = /\b(?:gift ?cards?|itunes(?: gift)? cards?|steam(?: gift)? cards?|google play(?: gift)? cards?|apple gift cards?|ebay gift cards?)\b|禮品卡|礼品卡|購物卡|购物卡|(?:itunes|steam|google play|apple) ?卡/i.exec(t);
      if (!card) return null;
      // A gift card is a scam signal when someone asks for payment with it, not when a store mentions a balance.
      const around = t.slice(Math.max(0, card.index - 60), card.index + card[0].length + 60);
      return PAY_WORDS.test(around) && !/\bbalance\b|餘額|余额/i.test(around) ? card[0] : null;
    },
  },
  {
    signal: 'secrecy',
    test: (t) => /\b(?:do not|don't|dont) (?:tell|inform|contact|talk to|call) (?:your )?(?:bank|family|anyone|police|relatives|children|kids|spouse)\b|\bkeep (?:this|it) (?:a secret|secret|confidential)\b|不要告訴|不要告诉|不要跟(?:家人|銀行|银行)|保密(?!協議|协议|條款|条款)/i.exec(t)?.[0] ?? null,
  },
  {
    signal: 'threat_of_arrest_or_deportation',
    test: (t) =>
      /\b(?:face|be|get|placed under|issued for your|warrant for your|subject to) (?:an? )?(?:immediate )?(?:arrest(?:ed)?|deport(?:ation|ed)?|jail(?:ed)?)\b|\b(?:arrest|deportation) warrant (?:has been|is|will be)\b|\b(?:police|officers|sheriff|marshals?) (?:will|are going to) (?:come|arrive|be sent|visit)\b|\blawsuit (?:has been|is being|will be) filed against you\b|逮捕|拘捕|通緝|通缉|遣返|驅逐出境|驱逐出境|抓捕/i.exec(t)?.[0] ?? null,
  },
  {
    signal: 'threat_of_arrest_or_deportation',
    test: (t) =>
      /\b(?:ssn|social security(?: number)?)\b[^.\n]{0,30}?\b(?:suspend(?:ed)?|blocked|frozen|locked|cancell?ed|deactivated|compromised)\b|\b(?:suspend(?:ed)?|block(?:ed)?|freez(?:e|ing)) (?:your )?(?:ssn|social security number)\b|社(?:會|会)安全[^。\n]{0,10}(?:凍結|冻结|暫停|暂停|停用|註銷|注销)/i.exec(t)?.[0] ?? null,
  },
  {
    signal: 'asks_for_codes_or_passwords',
    test: (t) => {
      const re = /\b(?:send|give|tell|read|share|provide|forward|reply with|text|confirm)(?: (?:it|them))?(?: (?:to )?(?:me|us|back))?(?: (?:the|your|that|this))?(?: \d-digit| six-digit| 6 digit)?(?: (?:verification|security|one-time|otp|access|login|sign-in))? (?:code|passcode|password|pin)\b|(?:把|將|将)?(?:驗證碼|验证码|密碼|密码)(?:發|发|告訴|告诉|給|给|提供|念)|(?:提供|告訴|告诉|發送|发送|給我|给我|報|报)[^。\n]{0,6}(?:驗證碼|验证码|密碼|密码)/gi;
      for (const m of t.matchAll(re)) {
        if (!NEGATED.test(t.slice(Math.max(0, m.index! - 40), m.index!))) return m[0];
      }
      return null;
    },
  },
  {
    signal: 'pay_a_person_or_wire',
    test: (t) =>
      /\bwire (?:the )?(?:money|funds|payment|amount)\b|\bwire \$?\d[\d,]*|\bwestern union\b|\bmoneygram\b|\b(?:zelle|venmo|cash ?app)\b[^.\n]{0,30}?\bto (?!your\b|our\b|us\b|the bank\b)(?:agent|officer|this person|him|her|me|[A-Z][a-z]+)\b|\bzelle (?:the )?(?:officer|agent)\b|匯款到|汇款到|轉賬到個人|转账到个人|(?:給|给|到)(?:個人|个人)(?:帳戶|账户)|(?:微信|支付寶|支付宝)?(?:轉賬|转账|匯款|汇款)(?:給|给)[^。\n]{0,4}(?:警官|警察|官員|官员|探員|探员|專員|专员)|安全帳戶|安全账户/i.exec(t)?.[0] ?? null,
  },
];

export function extractLinks(text: string): string[] {
  return findLinks(text);
}

export function extractPhones(text: string): string[] {
  return findPhones(text);
}

export function digitsOf(phone: string): string {
  return phoneDigits(phone);
}

function domainOk(h: string, domains: string[]): boolean {
  return domains.some((d) => h === d || h.endsWith('.' + d));
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Applies the hard scam rules to the original text. */
export function scamRuleHits(raw: string, orgs: OfficialOrg[], isTextMessage: boolean): RuleHit[] {
  const text = normalizeText(raw);
  const hits: RuleHit[] = [];
  for (const r of RULES) {
    const q = r.test(text);
    if (q && !hits.some((h) => h.signal === r.signal)) hits.push({ signal: r.signal, quote: q });
  }
  // A link whose domain is not official while the text claims to be from that organization.
  // Latin names need word boundaries; Chinese names are matched as written.
  const lower = text.toLowerCase();
  const claimed = orgs.filter((o) =>
    o.names.some((n) => (/^[\x00-\x7f]+$/.test(n) ? new RegExp(`\\b${escapeRe(n.toLowerCase())}\\b`).test(lower) : text.includes(n))),
  );
  if (claimed.length) {
    for (const link of extractLinks(text)) {
      const h = hostOf(link);
      if (!h || h.endsWith('.gov') || h.endsWith('.mil')) continue; // any .gov host is run by a US government body
      if (claimed.some((o) => !domainOk(h, o.domains))) {
        hits.push({ signal: 'link_not_official_domain', quote: link });
        break;
      }
    }
  }
  // A payment or verification request with under 24 hours, or minutes.
  const hours = /\bwithin (\d{1,2}) ?(hours?|hrs?)\b|(\d{1,2}) ?小時內|(\d{1,2}) ?小时内/i.exec(text);
  const minutes = /\b(?:within|in) (\d{1,3}) ?(?:minutes?|mins?)\b|(\d{1,3}) ?分鐘內|(\d{1,3}) ?分钟内/i.exec(text);
  const payWords = /\b(pay|payment|fee|owe|verify|fine|penalty|closed|suspended|locked)\b|付款|繳費|缴费|罰款|罚款|驗證|验证|凍結|冻结/i.test(text);
  if (minutes && payWords) hits.push({ signal: 'extreme_urgency', quote: minutes[0] });
  else if (hours && payWords) {
    const h = Number(hours[1] ?? hours[3] ?? hours[4]);
    if (h > 0 && h < 24 && (isTextMessage || h <= 12)) hits.push({ signal: 'extreme_urgency', quote: hours[0] });
  }
  return hits;
}

/** Heuristic: short text with no letterhead lines reads as a text message or chat. */
export function looksLikeTextMessage(text: string): boolean {
  return text.length < 400 && text.split('\n').filter((l) => l.trim()).length <= 3;
}

// ---------- Contact filter ----------

export interface FilterOutcome {
  removed: string[];
}

const EMAIL_RE = new RegExp(EMAIL_SRC, 'g');

function contactsIn(raw: string): { raw: string; norm: string; type: 'phone' | 'link' | 'email' }[] {
  const s = normalizeText(raw);
  const out: { raw: string; norm: string; type: 'phone' | 'link' | 'email' }[] = [];
  for (const m of s.matchAll(EMAIL_RE)) out.push({ raw: m[0], norm: m[0].toLowerCase(), type: 'email' });
  const noEmails = s.replace(EMAIL_RE, ' ');
  for (const p of findPhones(noEmails)) out.push({ raw: p, norm: phoneDigits(p), type: 'phone' });
  for (const l of findLinks(noEmails)) {
    const h = hostOf(l);
    if (h) out.push({ raw: l, norm: h, type: 'link' });
  }
  return out;
}

function allowedSet(sourceText: string): { phones: Set<string>; hosts: Set<string>; emails: Set<string> } {
  const phones = new Set<string>();
  const hosts = new Set<string>();
  const emails = new Set<string>();
  for (const c of contactsIn(sourceText)) {
    if (c.type === 'phone') phones.add(c.norm);
    else if (c.type === 'link') hosts.add(c.norm);
    else emails.add(c.norm);
  }
  return { phones, hosts, emails };
}

function allowed(c: { norm: string; type: 'phone' | 'link' | 'email' }, set: ReturnType<typeof allowedSet>): boolean {
  if (c.type === 'phone') return set.phones.has(c.norm);
  if (c.type === 'email') return set.emails.has(c.norm);
  return [...set.hosts].some((h) => c.norm === h || c.norm.endsWith('.' + h));
}

/**
 * Removes any phone number, link or email not found in the document or the checked directory.
 * When the document is judged a likely scam, every contact from the document is removed too.
 * A sentence that held a removed contact is dropped.
 */
export function filterContacts(
  sentences: string[],
  documentText: string,
  directoryContacts: string[],
  scam: boolean,
): { sentences: string[]; removed: string[] } {
  return contactFilter(documentText, directoryContacts, scam)(sentences);
}

/** The same filter with the document's contacts read once, for several fields of one answer. */
export function contactFilter(documentText: string, directoryContacts: string[], scam: boolean): (sentences: string[]) => { sentences: string[]; removed: string[] } {
  const fromDoc = allowedSet(scam ? '' : documentText);
  const fromDir = allowedSet(directoryContacts.join('\n'));
  return (sentences) => filterWith(sentences, fromDoc, fromDir);
}

function filterWith(sentences: string[], fromDoc: ReturnType<typeof allowedSet>, fromDir: ReturnType<typeof allowedSet>): { sentences: string[]; removed: string[] } {
  const removed: string[] = [];
  const kept: string[] = [];
  for (const s of sentences) {
    const bad = contactsIn(s).filter((c) => !allowed(c, fromDoc) && !allowed(c, fromDir));
    if (bad.length) removed.push(...bad.map((b) => b.raw));
    else kept.push(s);
  }
  return { sentences: kept, removed };
}

// ---------- Amount check ----------

/**
 * True when the amount is written in the text as money: with a currency sign or code, with cents,
 * or with a word such as "due", "total" or "amount" nearby. A date's day, a ZIP code or an hour count does not count.
 */
export function amountAppearsIn(amount: number, raw: string): boolean {
  const text = normalizeText(raw).replace(/\s+/g, ' ');
  const fixed = amount.toFixed(2);
  const [w, f] = fixed.split('.');
  const withCommas = Number(w).toLocaleString('en-US');
  const cents = new Set([fixed, `${withCommas}.${f}`]);
  const whole = f === '00' ? new Set([w, withCommas]) : new Set<string>();
  const num = (v: string) => new RegExp(`(?<![\\d.,/-])${escapeRe(v)}(?![\\d]|[.,]\\d|[/-]\\d)`, 'g');
  for (const v of cents) if (num(v).test(text)) return true;
  for (const v of whole) {
    for (const m of text.matchAll(num(v))) {
      const before = text.slice(Math.max(0, m.index! - 24), m.index!);
      const after = text.slice(m.index! + v.length, m.index! + v.length + 12);
      if (/^\s?(?:hours?|hrs?|days?|minutes?|mins?|weeks?|months?|years?|business|calendar|%|percent|am\b|pm\b|:|個|个|天|日|小時|小时|分鐘|分钟)/i.test(after)) continue;
      if (/(?:[$€£¥]|US\$|HK\$|NT\$|\b(?:USD|HKD|TWD|CNY|RMB|EUR|GBP|JPY|KRW))\s?$/i.test(before)) return true;
      if (/^\s?(?:dollars?|usd|元|圓|圆|美元|港元|港幣|港币)/i.test(after)) return true;
      if (/\b(?:due|owe|owed|total|amount|balance|pay|fine|fee|charge)\b[^\d\n]{0,12}$/i.test(before) || /(?:金額|金额|應付|应付|欠款|罰款|罚款)[^\d\n]{0,6}$/.test(before)) return true;
    }
  }
  return false;
}

/** Money amounts written in a sentence, as numbers. */
function amountsIn(s: string): number[] {
  const out: number[] = [];
  for (const m of normalizeText(s).matchAll(/(?:[$€£¥]|US\$|HK\$|NT\$|\b(?:USD|HKD|TWD|CNY|RMB|EUR|GBP|JPY|KRW)\s?)\s?(\d[\d,]*(?:\.\d{1,2})?)|(\d[\d,]*\.\d{2})\s?(?:dollars?|元|美元|港元)/gi)) {
    const v = Number((m[1] ?? m[2]).replace(/,/g, ''));
    if (Number.isFinite(v)) out.push(v);
  }
  return out;
}

// ---------- Putting it together ----------

export interface CheckedAnswer {
  explanation: Explanation;
  judgment: Judgment;
  signals: ScamSignal[];
  rule_hits: RuleHit[];
  act_by: ActByResult;
  amount_confirmed: boolean;
  removed_contacts: string[];
  removed_amounts: number[];
}

export function applyPaperRules(
  ex: Explanation,
  originalText: string,
  receiptDate: string,
  orgs: OfficialOrg[],
  directoryContacts: string[],
): CheckedAnswer {
  const hits = scamRuleHits(originalText, orgs, looksLikeTextMessage(originalText));
  let judgment: Judgment = ex.scam_judgment;
  const signals = new Set<ScamSignal>(ex.scam_signals.filter((s) => (SCAM_SIGNALS as readonly string[]).includes(s)) as ScamSignal[]);
  if (hits.length) {
    judgment = 'likely_scam';
    hits.forEach((h) => signals.add(h.signal));
  }
  const scam = judgment === 'likely_scam';
  // Sentences that state an amount the document does not contain are dropped too.
  const removedAmounts: number[] = [];
  const amountOk = (s: string) => {
    const bad = amountsIn(s).filter((a) => !amountAppearsIn(a, originalText));
    removedAmounts.push(...bad);
    return bad.length === 0;
  };
  // What it is: drop only the clause that held a bad contact, so the description survives.
  const clauses = ex.what_it_is.split(/(?<=[;；。.!?])\s+|,\s+(?=(?:call|visit|email|text|go to|contact)\b)/i);
  const filter = contactFilter(originalText, directoryContacts, scam);
  const whatIt = filter(clauses);
  const steps = filter(ex.next_steps);
  const used = filter(ex.contacts_used);
  const sender = filter([ex.sender_as_written]);
  const quote = filter([ex.act_by_quote]);
  let amount = scam ? null : ex.amount_due;
  let amountConfirmed = true;
  if (amount !== null && !amountAppearsIn(amount, originalText)) {
    amount = null;
    amountConfirmed = false;
  }
  const whatItIs = whatIt.sentences.filter(amountOk).join(' ').trim().replace(/[;,；]$/, '.');
  // The sender line keeps its words when a contact is removed from it; only the contact goes.
  let senderLine = ex.sender_as_written;
  for (const r of sender.removed) senderLine = normalizeText(senderLine).split(r).join('');
  senderLine = senderLine.replace(/\(\s*[,;]?\s*\)|\s+[,;](?=\s|$)|[,;]\s*(?=\))/g, '').replace(/\s{2,}/g, ' ').trim().replace(/[,;:]$/, '');
  const actBy = scam ? { date: null, basis: 'unconfirmed' as const } : computeActBy(ex.act_by, receiptDate, originalText);
  return {
    explanation: {
      ...ex,
      scam_judgment: judgment,
      amount_due: amount,
      sender_as_written: senderLine,
      act_by_quote: quote.sentences[0] ?? '',
      what_it_is: whatItIs,
      next_steps: steps.sentences.filter(amountOk),
      contacts_used: used.sentences,
    },
    judgment,
    signals: [...signals],
    rule_hits: hits,
    act_by: actBy,
    amount_confirmed: amountConfirmed,
    removed_contacts: [...new Set([...whatIt.removed, ...steps.removed, ...used.removed, ...sender.removed, ...quote.removed])],
    removed_amounts: [...new Set(removedAmounts)],
  };
}
