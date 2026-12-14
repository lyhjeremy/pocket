import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { maskText, unmask, luhnOk, scamRuleHits, filterContacts, amountAppearsIn, computeActBy, applyPaperRules, looksLikeTextMessage, addBusinessDays, type OfficialOrg, type Explanation } from '../src';

const orgs = JSON.parse(readFileSync(new URL('../../data/official-orgs.json', import.meta.url), 'utf8')) as OfficialOrg[];
const docs = JSON.parse(readFileSync(new URL('../../eval/seeds/documents-8.json', import.meta.url), 'utf8')) as { id: number; text: string; truth: { likely_scam: boolean } }[];

describe('masking', () => {
  it('masks labelled account numbers and keeps phones, dates and amounts', () => {
    const r = maskText(docs[0].text);
    expect(r.text).toContain('Account [ACCOUNT-1]');
    expect(r.text).toContain('1-800-342-5397');
    expect(r.text).toContain('$412.36');
    expect(r.text).toContain('12/18/2026');
    expect(unmask(r.text, r.map)).toBe(docs[0].text);
  });
  it('masks juror ids, claims and citations', () => {
    expect(maskText(docs[3].text).text).toContain('Juror ID [ACCOUNT-1]');
    expect(maskText(docs[2].text).text).toContain('Claim [ACCOUNT-1]');
    expect(maskText(docs[6].text).text).toContain('Citation [ACCOUNT-1]');
  });
  it('masks cards only when Luhn passes, and SSNs', () => {
    expect(luhnOk('4111111111111111')).toBe(true);
    const r = maskText('Card 4111 1111 1111 1111, SSN 123-45-6789, routing 021000021, order 4111111111111112');
    expect(r.text).toBe('Card [CARD-1], SSN [SSN-1], routing [ROUTING-1], order [ACCOUNT-1]');
  });
  it('masks Chinese labels', () => {
    expect(maskText('帳號：12345678 金額 $50.00').text).toBe('帳號：[ACCOUNT-1] 金額 $50.00');
  });
  it('keeps 50 phone numbers, dates and amounts (generated)', () => {
    for (let i = 0; i < 50; i++) {
      const phone = `(${200 + i}) 555-${String(1000 + i * 7).slice(0, 4)}`;
      const s = `Call ${phone} by 1/${(i % 28) + 1}/2027 about $${(i * 13.37).toFixed(2)}.`;
      expect(maskText(s).text).toBe(s);
    }
  });
  it('masks 50 made-up account numbers (generated)', () => {
    const labels = ['Account', 'Acct #', 'Member ID', 'Policy No.', 'Claim', 'Case', 'Citation', 'Reference', 'Invoice #', '帳號', '账号', '編號'];
    for (let i = 0; i < 50; i++) {
      const id = `${String(100000 + i * 7919).padStart(6, '0')}${i % 3 ? '-' + (i * 31) : ''}`;
      const s = `${labels[i % labels.length]}: ${id} for you.`;
      expect(maskText(s).text, s).not.toContain(id.slice(0, 6));
    }
  });
});

describe('scam rules', () => {
  it('flags the three seed scams and none of the five real letters', () => {
    for (const d of docs) {
      const hits = scamRuleHits(d.text, orgs, looksLikeTextMessage(d.text));
      expect(hits.length > 0, `doc ${d.id}`).toBe(d.truth.likely_scam);
    }
  });
  it('catches a fake USPS link', () => {
    const hits = scamRuleHits(docs[5].text, orgs, true);
    expect(hits.map((h) => h.signal)).toContain('link_not_official_domain');
  });
});

describe('contact filter', () => {
  it('removes invented numbers and keeps ones from the document', () => {
    const r = filterContacts(['Call 1-800-342-5397 to set up a plan.', 'Or call 1-888-555-0100.'], docs[0].text, [], false);
    expect(r.sentences).toEqual(['Call 1-800-342-5397 to set up a plan.']);
    expect(r.removed).toEqual(['1-888-555-0100']);
  });
  it('removes every document contact for a scam but keeps the directory', () => {
    const r = filterContacts(['Do not call (213) 555-0147.', 'Report it at reportfraud.ftc.gov.'], docs[1].text, ['reportfraud.ftc.gov'], true);
    expect(r.sentences).toEqual(['Report it at reportfraud.ftc.gov.']);
  });
});

describe('amounts and dates', () => {
  it('confirms amounts as written', () => {
    expect(amountAppearsIn(412.36, docs[0].text)).toBe(true);
    expect(amountAppearsIn(3980, docs[1].text)).toBe(true);
    expect(amountAppearsIn(41.23, docs[0].text)).toBe(false);
  });
  it('accepts a fixed date only when it is in the text', () => {
    expect(computeActBy({ type: 'fixed', date: '2026-12-18' }, '2026-12-13', docs[0].text).date).toBe('2026-12-18');
    expect(computeActBy({ type: 'fixed', date: '2026-12-19' }, '2026-12-13', docs[0].text).basis).toBe('unconfirmed');
  });
  it('computes relative dates from receipt or document date', () => {
    expect(computeActBy({ type: 'relative', days: 5, business_days: false, from: 'receipt' }, '2026-12-13', docs[3].text).date).toBe('2026-12-18');
    expect(computeActBy({ type: 'relative', days: 180, business_days: false, from: 'document_date', document_date: '2026-11-20' }, '2026-12-13', docs[2].text).date).toBe('2027-05-19');
  });
  it('skips weekends and holidays for business days', () => {
    expect(addBusinessDays('2026-12-23', 2)).toBe('2026-12-28'); // Thu 24, skip Fri 25 holiday and the weekend
  });
});

describe('applyPaperRules', () => {
  it('turns a model "looks_real" into a scam when a rule fires, and clears contacts and amount', () => {
    const ex: Explanation = {
      kind: 'tax_notice', sender_as_written: 'IRS', scam_judgment: 'looks_real', scam_signals: [], amount_due: 3980, currency: 'USD',
      act_by: null, act_by_quote: '', what_it_is: 'A tax demand.', next_steps: ['Call Officer Brooks at (213) 555-0147.'], contacts_used: ['(213) 555-0147'],
    };
    const r = applyPaperRules(ex, docs[1].text, '2026-12-13', orgs, []);
    expect(r.judgment).toBe('likely_scam');
    expect(r.explanation.amount_due).toBeNull();
    expect(r.explanation.next_steps).toEqual([]);
    expect(r.removed_contacts).toContain('(213) 555-0147');
  });
});
