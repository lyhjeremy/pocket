// Edge probes for the paperwork helper: masking, scam rules, the answer checks and act-by dates.
// All numbers are invented test values (078-05-1120 style SSNs, 4111 test cards, 555 phone numbers).
// Tests named "BUG:" describe intended behavior that the code does not meet yet, so they fail today.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  maskText, unmask, scamRuleHits, looksLikeTextMessage, applyPaperRules, amountAppearsIn, computeActBy, LIMITS,
  type OfficialOrg, type Explanation,
} from '../src';

const orgs = JSON.parse(readFileSync(new URL('../../data/official-orgs.json', import.meta.url), 'utf8')) as OfficialOrg[];
const DIR = ['reportfraud.ftc.gov', 'usps.com', 'irs.gov/account'];

/** Asserts that none of the digits of `secret` survive in the masked text, whatever the separators. */
function expectHidden(input: string, secret: string) {
  const out = maskText(input).text;
  const digits = secret.replace(/[^0-9０-９A-Za-z]/g, '');
  const flat = out.replace(/[\s ​‏.\-‐–]/g, '');
  expect(flat, `${JSON.stringify(input)} => ${JSON.stringify(out)}`).not.toContain(digits);
}

function expectKept(input: string) {
  expect(maskText(input).text, JSON.stringify(input)).toBe(input);
}

const scam = (s: string) => scamRuleHits(s, orgs, looksLikeTextMessage(s));

// ---------------------------------------------------------------- masking

describe('masking: works', () => {
  it('SSN in dashed, spaced and plain forms with English and Chinese labels', () => {
    for (const s of [
      '078-05-1120', 'SSN 078-05-1120', 'SSN: 078 05 1120', 'SSN 078051120', 'SSN#078-05-1120', 'ssn: 078051120', 'Your SSN is 078-05-1120',
      'Social Security Number: 078051120', 'Social Security No. 078 05 1120', 'SSN 078051120',
      '社會安全號碼：078051120', '社会安全号码：078 05 1120', '社會安全號碼 078-05-1120',
    ]) expectHidden(s, '078051120');
  });

  it('ITIN in dashed form is masked as an SSN-shaped number', () => {
    expect(maskText('ITIN 912-70-1234').text).toBe('ITIN [SSN-1]');
  });

  it('Luhn-valid cards with spaces, dashes or nothing, including 15-digit Amex', () => {
    expect(maskText('Card 4111 1111 1111 1111').text).toBe('Card [CARD-1]');
    expect(maskText('Card 4111-1111-1111-1111').text).toBe('Card [CARD-1]');
    expect(maskText('card 4111111111111111.').text).toBe('card [CARD-1].');
    expect(maskText('Amex 3782 822463 10005').text).toBe('Amex [CARD-1]');
    expect(maskText('Card 5555 5555 5555 4444 exp 12/28').text).toBe('Card [CARD-1] exp 12/28');
    expect(maskText('🙂4111111111111111🙂').text).toBe('🙂[CARD-1]🙂');
  });

  it('a Luhn-invalid 16-digit run without separators is still hidden as an account', () => {
    expect(maskText('Card number 4111111111111112').text).toBe('Card number [ACCOUNT-1]');
  });

  it('labelled accounts, members, policies, claims, cases, citations and Chinese labels', () => {
    const cases: [string, string][] = [
      ['Account 12345678', '12345678'], ['Acct. No. 9876543210', '9876543210'], ['Account #: 0012-3456-78', '0012345678'],
      ['Account No: 12345678', '12345678'], ['Acct# 12345678', '12345678'], ['Account: ABCDEF1234', 'ABCDEF1234'],
      ['帳號：12345678', '12345678'], ['账号:12345678', '12345678'], ['帳號 1234-5678-9012', '123456789012'],
      ['Member ID: XJH123456789', 'XJH123456789'], ['Medicare Number: 1EG4-TE5-MK73', '1EG4TE5MK73'], ['Medicare ID 1EG4TE5MK73', '1EG4TE5MK73'],
      ['Medi-Cal ID 91234567A', '91234567A'], ['Patient ID: 12345678', '12345678'], ['Case No. 26-CV-01234', '26CV01234'],
      ['Case No.: 26STCV01234', '26STCV01234'], ['Claim #A1B2C3D4E5', 'A1B2C3D4E5'], ['Citation No. LA123456', 'LA123456'],
      ['Docket No. 1234-5678', '12345678'], ['案件編號：2026-123456', '2026123456'], ['Bank acct 123456789012', '123456789012'],
    ];
    for (const [s, secret] of cases) expectHidden(s, secret);
  });

  it('routing numbers next to "routing" or "ABA"', () => {
    expect(maskText('Routing number: 021000021').text).toBe('Routing number: [ROUTING-1]');
    expect(maskText('ABA#021000021').text).toBe('ABA#[ROUTING-1]');
  });

  it('keeps amounts, dates, phone numbers with separators, ZIP codes and years', () => {
    for (const s of [
      '$1,234.56', 'Total $1,234,567.89', 'Pay $12,345.00', 'HK$1,234.56', 'NT$12,345', '¥123,456', 'Amount due: 1,234,567,890', 'Pay 1234.56 USD',
      'Due 12/18/2026', '2026-12-18', '18.12.2026', 'Dated December 18, 2026', 'Policy period 01/01/2026 - 12/31/2026', 'Case 12/01/2026',
      'Call 1-800-555-0142', 'Call (213) 555-0147', 'Call 213.555.0147', 'Call +1 213 555 0147', 'Call 1 800 555 0142', 'Tel: 800-555-0142 ext. 1234',
      '電話：(626) 555-0199', 'Call 800 555 0142 or 888 555 0199', 'ZIP 90012', 'Los Angeles, CA 90012-3456', 'In 2027 and 2028', 'Customer since 2019',
      'Account balance $1,234.56', 'Account summary: balance $12,345.67 due 01/15/2027', 'Account ending in 4321',
    ]) expectKept(s);
  });

  it('unmask restores the exact original, the same value gets one placeholder', () => {
    const s = 'SSN 078-05-1120, card 4111 1111 1111 1111, again 4111 1111 1111 1111, 帳號：12345678';
    const r = maskText(s);
    expect(r.text).toBe('SSN [SSN-1], card [CARD-1], again [CARD-1], 帳號：[ACCOUNT-1]');
    expect(unmask(r.text, r.map)).toBe(s);
  });

  it('50,000 characters with hundreds of numbers mask in well under a second', () => {
    let big = '';
    for (let i = 0; big.length < 50_000; i++) big += `Line ${i}: Account ${10000000 + i} amount $${i}.00 on 12/${(i % 28) + 1}/2026 call 213-555-${1000 + (i % 9000)}\n`;
    const t0 = performance.now();
    const r = maskText(big);
    expect(performance.now() - t0).toBeLessThan(1000);
    expect(r.text).not.toMatch(/Account 1\d{7}/);
    expect(r.text).toContain('213-555-1000');
  });
});

describe('masking: bugs', () => {
  it('BUG: SSN is sent when a word or symbol sits between label and number', () => {
    for (const s of ['social security number is 078051120', 'SS# 078051120', 'Social Security #: 078051120', 'Social Security Number (SSN): 078051120', 'SSN - 078051120']) {
      expectHidden(s, '078051120');
    }
  });

  it('BUG: SSN written with dots, an en dash or a Unicode hyphen is sent', () => {
    for (const s of ['SSN: 078.05.1120', 'SSN 078–05–1120', 'SSN 078‐05‐1120']) expectHidden(s, '078051120');
  });

  it('BUG: SSN after short Chinese labels (社會安全號, 社安號碼, 社会保障号码) is sent', () => {
    for (const s of ['社會安全號：078051120', '社安號碼: 078051120', '社会保障号码：078051120']) expectHidden(s, '078051120');
  });

  it('BUG: 9-digit ITIN or taxpayer ID without dashes is sent', () => {
    for (const s of ['ITIN: 912701234', 'Taxpayer ID 912701234']) expectHidden(s, '912701234');
  });

  it('BUG: a card number separated by non-breaking spaces, double spaces, tabs, line breaks, dots or zero-width spaces is sent', () => {
    for (const s of [
      'Card 4111 1111 1111 1111', 'Card  4111  1111  1111  1111', 'Card\t4111\t1111\t1111\t1111', 'Card 4111\n1111\n1111\n1111',
      'Card 4111.1111.1111.1111', 'Card 4111​1111​1111​1111',
    ]) expectHidden(s, '4111111111111111');
  });

  it('BUG: a 16-digit card number that fails Luhn (one OCR or typing slip) is sent when grouped', () => {
    expectHidden('Card 4111 1111 1111 1112', '4111111111111112');
    expectHidden('Card number: 4111-1111-1111-1112', '4111111111111112');
  });

  it('BUG: labelled account numbers written in groups with spaces are sent', () => {
    for (const [s, secret] of [
      ['Account number: 12 3456 7890', '1234567890'], ['Account 1234 5678 9012', '123456789012'], ['帳號: 1234 5678 9012', '123456789012'],
      ['账号 6222 0212 3456 7890', '6222021234567890'], ['账户号码：6222 0000 1111 2222', '6222000011112222'], ['Policy: AB 1234 5678', 'AB12345678'],
      ['Claim number 1234 5678 9', '123456789'],
    ] as const) expectHidden(s, secret);
  });

  it('BUG: account numbers after a label plus filler words ("is", "為", "是", "on file", "#") are sent', () => {
    for (const s of [
      'Your account number is 12345678', 'Account number on file: 12345678', 'Account Number: #12345678', 'Acct#: 12345678',
      '帳號為12345678', '您的帳號是：12345678', '帳戶：12345678',
    ]) expectHidden(s, '12345678');
  });

  it('BUG: a non-breaking space or double space inside the label lets the account number through', () => {
    expectHidden('Account number: 12345678', '12345678');
    expectHidden('Account  Number  12345678', '12345678');
  });

  it('BUG: full-width digits (common with Chinese input methods) are sent', () => {
    expectHidden('帳號：１２３４５６７８', '１２３４５６７８');
    expectHidden('SSN ０７８-０５-１１２０', '０７８０５１１２０');
  });

  it('BUG: routing numbers written in groups or after "RTN" are sent', () => {
    expectHidden('Routing: 021 000 021', '021000021');
    expectHidden('RTN 021000021', '021000021');
  });

  it('BUG: immigration A-Number is sent (an identifier family users will paste from USCIS letters)', () => {
    expectHidden('Alien Registration Number: A123456789', 'A123456789');
    expectHidden('USCIS # 123-456-789', '123456789');
  });

  it('BUG: a 10-digit phone number written without separators is masked as an account', () => {
    expectKept('Call 2135550147 to pay.');
  });

  it('BUG: two phone numbers on one line are merged into one [CARD] placeholder', () => {
    // Happens for about 1 in 10 phone pairs: the 13 to 19 digits across both numbers pass Luhn.
    expectKept('Phone 213-555-1003 1-800-555-0142');
    expectKept('Tel (213) 555-1008 800-555-0142');
  });

  it('masked text can be longer than the 6,000-character limit the server enforces (feeds the e2e BUG)', () => {
    let s = '';
    for (let k = 0; s.length < 5_900; k++) s += `Acct ${100000 + k}x `;
    expect(s.length).toBeLessThanOrEqual(LIMITS.docText);
    expect(maskText(s).text.length).toBeGreaterThan(LIMITS.docText);
  });
});

// ---------------------------------------------------------------- scam rules

describe('scam rules: works', () => {
  it('flags gift cards, crypto, wire to an agent, secrecy, arrest and suspended SSN in English', () => {
    for (const s of [
      'Pay the fine with Apple gift cards today.', 'Please purchase giftcards worth $500', 'Send payment via Bitcoin ATM now.', 'Pay with USDT to this wallet.',
      'Deposit cash at a crypto kiosk.', 'Wire the money today to avoid legal action.', 'Send the payment by Zelle to agent Smith.', 'Zelle the officer $500.',
      'Keep this confidential. Do not tell your bank.', "Don't tell anyone about this call.", 'Pay immediately or face arrest.',
      'Your Social Security number has been suspended due to suspicious activity.', 'Your grandson needs bail. Send it by Western Union.',
      'Pay within 2 hours or your power will be shut off.',
    ]) expect(scam(s).length, s).toBeGreaterThan(0);
  });

  it('flags USPS, toll and IRS lookalike links, including usps.com-prefixed hosts', () => {
    for (const s of [
      'USPS: Your package is on hold. Update at https://usps-redeliver-help.top within 12 hours.', 'USPS: Visit usps.com-trackhelp.vip to reschedule. $0.30 fee.',
      'USPS: package held. visit https://usps.com.redeliver-help.top', 'E-ZPass: unpaid toll of $4.15. Pay at https://ezpass-tolls.icu to avoid a $50 fee.',
      'FasTrak: unpaid toll $6.99. Pay now: https://fastrak-pay.vip/', 'IRS: your tax refund of $1,200 is pending. Click irs-refund.online to claim.',
      'Chase: unusual activity. Verify at chase-secure-login.com',
    ]) expect(scam(s).map((h) => h.signal), s).toContain('link_not_official_domain');
  });

  it('flags Chinese gift cards, Bitcoin, arrest, remittance and secrecy', () => {
    for (const s of ['這是國稅局。你欠稅，請用禮品卡付款，否則會被逮捕。', '請用比特幣支付', '请立即汇款到以下账户', '中国领事馆：请把钱转到安全账户，不要告诉家人。']) {
      expect(scam(s).length, s).toBeGreaterThan(0);
    }
  });

  it('does not flag ordinary bills, receipts and official links', () => {
    for (const s of [
      'Pacific Gas: your bill of $123.45 is due 01/05/2027. Pay at pge.com.', 'Your payment of $50.00 by Zelle was received.', 'You can pay by wire transfer, check, or online.',
      'Your USPS package was delivered. Track at usps.com.', 'USPS Informed Delivery: mail arriving today. https://informeddelivery.usps.com',
      'Amazon: your order shipped. Track at https://www.amazon.com/progress-tracker', 'IRS Notice CP14: You owe $1,234.56. Pay at irs.gov/payments by January 5, 2027.',
      'Medical bill: Amount due $85.00. Pay within 30 days. Questions? Call 1-800-555-0142.', 'Landlord notice: 24 hours notice of entry for repairs on Dec 18.',
      'PG&E: pay within 48 hours to avoid disconnection fee', '電費帳單：應付金額 $85.00，請於 2027年1月5日 前繳費。', 'DMV renewal notice. Renew at https://www.dmv.ca.gov/renew',
      'Citibank statement. Pay at citi.com or online.citi.com',
    ]) expect(scam(s), s).toEqual([]);
  });

  it('an AI "looks_real" cannot override a rule hit, and an AI "likely_scam" stands without one', () => {
    const base: Explanation = { kind: 'other', sender_as_written: '', scam_judgment: 'looks_real', scam_signals: [], amount_due: null, currency: null, act_by: null, act_by_quote: '', what_it_is: 'x', next_steps: [], contacts_used: [] };
    expect(applyPaperRules(base, 'Pay with Google Play gift cards.', '2026-12-14', orgs, DIR).judgment).toBe('likely_scam');
    expect(applyPaperRules({ ...base, scam_judgment: 'likely_scam' }, 'Hello, please call me back.', '2026-12-14', orgs, DIR).judgment).toBe('likely_scam');
  });
});

describe('scam rules: bugs', () => {
  it('BUG: Chinese organization names never match the lookalike-link rule (\\b does not work next to CJK)', () => {
    for (const s of ['美國郵政：您的包裹已暫停，請至 https://parcel-help.top 更新地址。', '國稅局通知：請至 https://tax-refund-cn.top 領取退稅。']) {
      expect(scam(s).map((h) => h.signal), s).toContain('link_not_official_domain');
    }
  });

  it('BUG: lookalike links on TLDs missing from the list (.shop, .sbs, .cfd, .app, .me, bit.ly) are not seen', () => {
    for (const s of [
      'USPS: please visit https://usps-redelivery.shop to reschedule.', 'USPS: visit https://usps-track.sbs now', 'USPS: visit https://usps.parcel-help.cfd',
      'USPS: package held, visit https://usps-hold.app', 'USPS: visit usps-help.me', 'USPS: visit https://bit.ly/3xYz',
    ]) expect(scam(s).map((h) => h.signal), s).toContain('link_not_official_domain');
  });

  it('BUG: "suspended Social Security number" variants named in the spec are missed', () => {
    for (const s of ['Your SSN will be suspended. Press 1.', 'Your Social Security number is blocked.', 'Your Social Security number will be suspended today.', '您的社会安全号码已被冻结。', '你的社會安全號碼已被暫停。']) {
      expect(scam(s).length, s).toBeGreaterThan(0);
    }
  });

  it('BUG: "iTunes卡" and "Steam卡" in Chinese text are missed', () => {
    for (const s of ['請購買iTunes卡並把卡號發給我', '请买Steam卡付款']) expect(scam(s).length, s).toBeGreaterThan(0);
  });

  it('BUG (rule gaps): wiring an amount, Zelle or Venmo to a person, minutes-level urgency and code requests are missed', () => {
    for (const s of [
      'Please wire $2,000 to the account below.', 'Pay via Zelle to John at 213-555-0147.', 'Pay using Venmo or Cash App to this person.',
      'Your account will be closed in 30 minutes. Verify now.', 'Send me the 6-digit code we just texted you.', '请通过微信转账给王警官。', '请用Zelle付款给个人账户',
      'This is the IRS. A lawsuit has been filed against you. Call 213-555-0147 immediately or the police will come to your house.',
    ]) expect(scam(s).length, s).toBeGreaterThan(0);
  });

  it('BUG: a real jury summons that mentions a bench warrant is forced to likely_scam and loses its deadline', () => {
    const text = 'Superior Court of California, County of Los Angeles\nJURY SUMMONS\nJuror ID 123456789\nPlease respond within 5 days of receipt at lacourt.org.\nFailure to appear may result in a fine or a bench warrant.';
    const ex: Explanation = {
      kind: 'jury_summons', sender_as_written: 'Superior Court of California, County of Los Angeles', scam_judgment: 'looks_real', scam_signals: [], amount_due: null, currency: null,
      act_by: { type: 'relative', days: 5, business_days: false, from: 'receipt' }, act_by_quote: 'within 5 days of receipt', what_it_is: 'A jury summons.', next_steps: ['Respond at lacourt.org.'], contacts_used: ['lacourt.org'],
    };
    const r = applyPaperRules(ex, maskText(text).text, '2026-12-14', orgs, DIR);
    expect(r.judgment).not.toBe('likely_scam');
    expect(r.act_by.date).toBe('2026-12-19');
  });

  it('BUG: bank warnings ("never share your verification code", "do not share it") are flagged as asking for codes', () => {
    for (const s of ['Never share your verification code with anyone, including Chase.', 'We will never ask for your PIN or one-time passcode.', 'Your one-time passcode is 123456. Do not share it with anyone.', '您的密碼已更改。如非本人操作請致電銀行。']) {
      expect(scam(s), s).toEqual([]);
    }
  });

  it('BUG: other ordinary text is flagged (gift card balance, 保密協議, "arrest records", official .gov links not in the org list)', () => {
    for (const s of [
      'Your gift card balance is $25.00. Thank you for shopping at Target.', '保密協議', 'arrest records request form',
      'From the IRS: see IRS Publication 17 at www.irs.gov/pub17. You can also visit the USA.gov page.', 'Chase card notice. Learn more at consumerfinance.gov.',
    ]) expect(scam(s), s).toEqual([]);
  });
});

// ---------------------------------------------------------------- answer checks

const DOC = 'MAPLE VALLEY WATER\nPast due $212.36. Pay by 12/18/2026. Call 1-800-555-0142 or visit maplevalleywater.com.';
const BASE: Explanation = {
  kind: 'utility_bill', sender_as_written: 'Maple Valley Water', scam_judgment: 'looks_real', scam_signals: [], amount_due: 212.36, currency: 'USD',
  act_by: null, act_by_quote: '', what_it_is: 'A water bill.', next_steps: [], contacts_used: [],
};
const check = (over: Partial<Explanation>, doc = DOC) => applyPaperRules({ ...BASE, ...over }, doc, '2026-12-14', orgs, DIR);

describe('answer checks: works', () => {
  it('removes an invented dashed phone, .com link or email and keeps the document phone in another format', () => {
    const r = check({ next_steps: ['Call 1-888-555-0199 to pay.', 'Pay at https://pay-water-now.com/x', 'Email billing@maplevalley-water.com', 'Call (800) 555-0142.', 'Report at reportfraud.ftc.gov.'] });
    expect(r.explanation.next_steps).toEqual(['Call (800) 555-0142.', 'Report at reportfraud.ftc.gov.']);
    expect(r.removed_contacts).toHaveLength(3);
  });

  it('drops an amount_due that is not in the document and keeps one that is', () => {
    expect(check({ amount_due: 312.36 })).toMatchObject({ amount_confirmed: false, explanation: { amount_due: null } });
    expect(check({ amount_due: 212.36 })).toMatchObject({ amount_confirmed: true, explanation: { amount_due: 212.36 } });
    expect(amountAppearsIn(1234.5, 'Total $1,234.50')).toBe(true);
  });

  it('for a scam, removes every document contact and nulls the amount and date', () => {
    const text = 'USPS: package held. Pay $0.30 at https://usps-redeliver-help.top or call 213-555-0147.';
    const r = check({ next_steps: ['Call 213-555-0147.', 'Report it at reportfraud.ftc.gov.'], amount_due: 0.3, act_by: { type: 'fixed', date: '2026-12-18' } }, text);
    expect(r.judgment).toBe('likely_scam');
    expect(r.explanation.next_steps).toEqual(['Report it at reportfraud.ftc.gov.']);
    expect(r.explanation.amount_due).toBeNull();
    expect(r.act_by.date).toBeNull();
  });
});

describe('answer checks: bugs', () => {
  it('BUG: invented phone numbers without the usual separators pass the filter', () => {
    for (const s of ['Call 8885550199 to pay.', 'Call +18885550199 to pay.', 'Call (888)555-0199 to pay.', '致電 １-８８８-５５５-０１９９ 付款。', 'Call 1-800-FLOWERS to pay.']) {
      expect(check({ next_steps: [s] }).explanation.next_steps, s).toEqual([]);
    }
  });

  it('BUG: invented links on TLDs outside the hard-coded list, or by IP address, pass the filter', () => {
    for (const s of ['Pay at https://pay-water-now.shop/x', 'Pay at water-pay.me', 'Visit www.example.ly/pay', 'Visit http://192.168.0.1/pay']) {
      expect(check({ next_steps: [s] }).explanation.next_steps, s).toEqual([]);
    }
  });

  it('BUG: sender_as_written is shown on screen but never filtered for invented or scam contacts', () => {
    const r = check({ sender_as_written: 'Maple Valley Water (1-888-555-0199, www.fake-water.com)' });
    expect(r.explanation.sender_as_written).not.toContain('1-888-555-0199');
    const s = applyPaperRules({ ...BASE, sender_as_written: 'USPS https://usps-hold.top' }, 'USPS: package held. Visit https://usps-hold.top', '2026-12-14', orgs, DIR);
    expect(s.judgment).toBe('likely_scam');
    expect(s.explanation.sender_as_written).not.toContain('usps-hold.top');
  });

  it('BUG: amounts written inside next_steps or what_it_is are never checked against the document', () => {
    const r = check({ next_steps: ['Pay $312.36 now.'], what_it_is: 'A water bill for $999.00.' });
    expect(r.explanation.next_steps.join(' ')).not.toContain('312.36');
    expect(r.explanation.what_it_is).not.toContain('999.00');
  });

  it('BUG: amount_due is "confirmed" by a day of a date, a ZIP code or an hour count', () => {
    expect(amountAppearsIn(18, 'Pay by 12/18/2026.')).toBe(false);
    expect(amountAppearsIn(90012, 'Los Angeles, CA 90012')).toBe(false);
    expect(amountAppearsIn(12, 'Pay within 12 hours.')).toBe(false);
  });

  it('BUG: when what_it_is held an invented contact it becomes an empty string, not a directory route', () => {
    const r = check({ what_it_is: 'A water bill; call 1-888-555-0199.' });
    expect(r.explanation.what_it_is).not.toBe('');
  });
});

// ---------------------------------------------------------------- act-by dates

describe('act-by dates: works', () => {
  it('a fixed date in the text is used; one not in the text is unconfirmed', () => {
    expect(computeActBy({ type: 'fixed', date: '2026-12-18' }, '2026-12-14', 'Pay by 12/18/2026.')).toEqual({ date: '2026-12-18', basis: 'fixed' });
    expect(computeActBy({ type: 'fixed', date: '2026-12-18' }, '2026-12-14', 'Pay by December 18th, 2026.').date).toBe('2026-12-18');
    expect(computeActBy({ type: 'fixed', date: '2026-12-19' }, '2026-12-14', 'Pay by 12/18/2026.').basis).toBe('unconfirmed');
    expect(computeActBy({ type: 'fixed', date: '2026-02-30' }, '2026-12-14', 'Pay by 02/30/2026.').basis).toBe('unconfirmed');
  });

  it('"within 30 days of the date of this notice" counts from the document date when it is in the text', () => {
    const r = computeActBy({ type: 'relative', days: 30, business_days: false, from: 'document_date', document_date: '2026-12-01' }, '2026-12-14', 'Notice date: December 1, 2026. Respond within 30 days of the date of this notice.');
    expect(r).toMatchObject({ date: '2026-12-31', basis: 'from_document_date' });
  });

  it('business days skip weekends and Christmas; receipt date is the default basis', () => {
    expect(computeActBy({ type: 'relative', days: 5, business_days: true, from: 'receipt' }, '2026-12-21', 'reply within 5 business days')).toMatchObject({ date: '2026-12-29', basis: 'from_receipt' });
    expect(computeActBy({ type: 'relative', days: 5, business_days: false, from: 'receipt' }, '2026-12-13', 'x').date).toBe('2026-12-18');
  });

  it('a past receipt date gives a past deadline; no rule and out-of-range days give no date', () => {
    expect(computeActBy({ type: 'relative', days: 30, business_days: false, from: 'receipt' }, '2025-01-01', 'within 30 days').date).toBe('2025-01-31');
    expect(computeActBy(null, '2026-12-14', 'x')).toEqual({ date: null, basis: 'unconfirmed' });
    expect(computeActBy({ type: 'relative', days: 400, business_days: false, from: 'receipt' }, '2026-12-14', 'x').date).toBeNull();
    expect(computeActBy({ type: 'relative', days: -3, business_days: false, from: 'receipt' }, '2026-12-14', 'x').date).toBeNull();
  });
});

describe('act-by dates: bugs', () => {
  it('BUG: a document dated "Dec 01, 2026" is not recognized, so "30 days from this notice" silently counts from the later receipt date', () => {
    for (const written of ['Dec 01, 2026', 'December 01, 2026', '01 Dec 2026', 'DATE: DEC 01 2026', '2026/12/1']) {
      const r = computeActBy({ type: 'relative', days: 30, business_days: false, from: 'document_date', document_date: '2026-12-01' }, '2026-12-14', `Notice date: ${written}. Respond within 30 days of the date of this notice.`);
      expect(r.date, written).toBe('2026-12-31');
    }
  });

  it('BUG: year-less spellings confirm a fixed date with the wrong year', () => {
    expect(computeActBy({ type: 'fixed', date: '2027-01-05' }, '2026-12-14', 'Pay by January 5, 2026.').basis).toBe('unconfirmed');
  });

  it('BUG: business days after 2028 count New Year 2029 as a working day', () => {
    expect(computeActBy({ type: 'relative', days: 10, business_days: true, from: 'receipt' }, '2028-12-20', 'x').date).toBe('2029-01-05');
  });
});
