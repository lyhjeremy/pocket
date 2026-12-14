// Code rules applied after the AI explains a document: scam rules, contact filter, amount check (specs/paperwork.md).
import { computeActBy, type ActBy, type ActByResult } from './dates';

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

const RULES: { signal: ScamSignal; re: RegExp }[] = [
  { signal: 'gift_cards_or_crypto', re: /\b(gift ?cards?|itunes cards?|steam cards?|google play cards?|bitcoin|btc|usdt|tether|crypto(?:currency)?(?: atm)?|bitcoin atm)\b|禮品卡|礼品卡|比特幣|比特币|加密貨幣|加密货币|泰達幣|泰达币/i },
  { signal: 'secrecy', re: /\b(do not|don't|dont) (tell|inform|contact|talk to) (your )?(bank|family|anyone|police|relatives)\b|不要告訴|不要告诉|保密/i },
  { signal: 'threat_of_arrest_or_deportation', re: /\b(arrest(?:ed)?|warrant|deport(?:ation|ed)?|jail|suspended social security|social security number (?:has been |is )?suspended|ssn (?:has been |is )?suspended)\b|逮捕|拘捕|通緝|通缉|遣返|驅逐出境|驱逐出境/i },
  { signal: 'asks_for_codes_or_passwords', re: /\b(verification code|one[- ]time (?:code|password|passcode)|otp|pin number|your password|security code we sent)\b|驗證碼|验证码|密碼|密码/i },
  { signal: 'pay_a_person_or_wire', re: /\b(wire (?:the )?(?:money|funds|payment)|western union|moneygram|zelle (?:the |to )?(?:officer|agent))\b|匯款到|汇款到|轉賬到個人|转账到个人/i },
];

function host(u: string): string | null {
  try {
    const url = new URL(/^https?:\/\//i.test(u) ? u : `https://${u}`);
    return url.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

export function extractLinks(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/\b(?:https?:\/\/)?(?:[a-z0-9-]+\.)+(?:com|org|gov|net|top|xyz|info|us|io|co|cc|vip|live|online|site|club|icu|cn|hk|tw|ca\.gov)(?:\/[^\s)"'，。]*)?/gi)) {
    out.add(m[0].replace(/[.,;:]+$/, ''));
  }
  return [...out];
}

export function extractPhones(text: string): string[] {
  return [...text.matchAll(/(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/g)].map((m) => m[0].trim());
}

export function digitsOf(phone: string): string {
  const d = phone.replace(/\D/g, '');
  return d.length === 11 && d.startsWith('1') ? d.slice(1) : d;
}

function domainOk(h: string, domains: string[]): boolean {
  return domains.some((d) => h === d || h.endsWith('.' + d));
}

/** Applies the hard scam rules to the original text. */
export function scamRuleHits(text: string, orgs: OfficialOrg[], isTextMessage: boolean): RuleHit[] {
  const hits: RuleHit[] = [];
  for (const r of RULES) {
    const m = r.re.exec(text);
    if (m) hits.push({ signal: r.signal, quote: m[0] });
  }
  // A link whose domain is not official while the text claims to be from that organization.
  const lower = text.toLowerCase();
  const claimed = orgs.filter((o) => o.names.some((n) => new RegExp(`\\b${n.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(lower)));
  for (const link of extractLinks(text)) {
    const h = host(link);
    if (!h) continue;
    for (const o of claimed) {
      if (!domainOk(h, o.domains)) {
        hits.push({ signal: 'link_not_official_domain', quote: link });
        break;
      }
    }
  }
  // A payment request with under 24 hours, in a text message.
  const hours = /\bwithin (\d{1,2}) ?(hours?|hrs?)\b|(\d{1,2}) ?小時內|(\d{1,2}) ?小时内/i.exec(text);
  const payWords = /\b(pay|payment|fee|owe|verify|fine|penalty)\b|付款|繳費|缴费|罰款|罚款/i.test(text);
  if (hours && payWords) {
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

function contactsIn(s: string): { raw: string; norm: string; type: 'phone' | 'link' | 'email' }[] {
  const out: { raw: string; norm: string; type: 'phone' | 'link' | 'email' }[] = [];
  for (const m of s.matchAll(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g)) out.push({ raw: m[0], norm: m[0].toLowerCase(), type: 'email' });
  const noEmails = s.replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, ' ');
  for (const p of extractPhones(noEmails)) out.push({ raw: p, norm: digitsOf(p), type: 'phone' });
  for (const l of extractLinks(noEmails)) {
    const h = host(l);
    if (h) out.push({ raw: l, norm: h, type: 'link' });
  }
  return out;
}

function allowedSet(sourceText: string, directory: string[]): { phones: Set<string>; hosts: Set<string>; emails: Set<string> } {
  const phones = new Set<string>();
  const hosts = new Set<string>();
  const emails = new Set<string>();
  for (const c of contactsIn(sourceText + '\n' + directory.join('\n'))) {
    if (c.type === 'phone') phones.add(c.norm);
    else if (c.type === 'link') hosts.add(c.norm);
    else emails.add(c.norm);
  }
  return { phones, hosts, emails };
}

/**
 * Removes any phone number, link or email not found in the document or the checked directory.
 * When the document is judged a likely scam, every contact from the document is removed too.
 * A sentence that held a removed contact is dropped and replaced by `fallback` when one is given.
 */
export function filterContacts(
  sentences: string[],
  documentText: string,
  directoryContacts: string[],
  scam: boolean,
): { sentences: string[]; removed: string[] } {
  const fromDoc = allowedSet(scam ? '' : documentText, []);
  const fromDir = allowedSet('', directoryContacts);
  const removed: string[] = [];
  const kept: string[] = [];
  for (const s of sentences) {
    const bad = contactsIn(s).filter((c) => {
      const inDoc = c.type === 'phone' ? fromDoc.phones.has(c.norm) : c.type === 'link' ? [...fromDoc.hosts].some((h) => c.norm === h || c.norm.endsWith('.' + h)) : fromDoc.emails.has(c.norm);
      const inDir = c.type === 'phone' ? fromDir.phones.has(c.norm) : c.type === 'link' ? [...fromDir.hosts].some((h) => c.norm === h || c.norm.endsWith('.' + h)) : fromDir.emails.has(c.norm);
      return !inDoc && !inDir;
    });
    if (bad.length) removed.push(...bad.map((b) => b.raw));
    else kept.push(s);
  }
  return { sentences: kept, removed };
}

// ---------- Amount check ----------

export function amountAppearsIn(amount: number, text: string): boolean {
  const fixed = amount.toFixed(2);
  const [w, f] = fixed.split('.');
  const withCommas = Number(w).toLocaleString('en-US');
  const variants = new Set([fixed, `${withCommas}.${f}`, f === '00' ? w : '', f === '00' ? withCommas : '', String(amount)]);
  const t = text.replace(/\s+/g, ' ');
  for (const v of variants) {
    if (!v) continue;
    const re = new RegExp(`(?<![\\d.,])${v.replace(/[.,]/g, (c) => '\\' + c)}(?![\\d]|[.,]\\d)`);
    if (re.test(t)) return true;
  }
  return false;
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
  const whatIt = filterContacts([ex.what_it_is], originalText, directoryContacts, scam);
  const steps = filterContacts(ex.next_steps, originalText, directoryContacts, scam);
  const used = filterContacts(ex.contacts_used, originalText, directoryContacts, scam);
  let amount = scam ? null : ex.amount_due;
  let amountConfirmed = true;
  if (amount !== null && !amountAppearsIn(amount, originalText)) {
    amount = null;
    amountConfirmed = false;
  }
  const actBy = scam ? { date: null, basis: 'unconfirmed' as const } : computeActBy(ex.act_by, receiptDate, originalText);
  return {
    explanation: {
      ...ex,
      scam_judgment: judgment,
      amount_due: amount,
      what_it_is: whatIt.sentences[0] ?? '',
      next_steps: steps.sentences,
      contacts_used: used.sentences,
    },
    judgment,
    signals: [...signals],
    rule_hits: hits,
    act_by: actBy,
    amount_confirmed: amountConfirmed,
    removed_contacts: [...new Set([...whatIt.removed, ...steps.removed, ...used.removed])],
  };
}
