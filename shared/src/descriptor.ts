// Turns a raw statement descriptor into a merchant key ("NETFLIX.COM 866-579-7172 CA" -> "NETFLIX.COM").

const STATES =
  'AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC';
const STATE_SET = new Set(STATES.split(' '));

// Common US city names that trail descriptors. Extend as fixtures show more.
const CITIES = [
  'LOS ANGELES', 'SAN FRANCISCO', 'LOS GATOS', 'NEW YORK', 'SEATTLE', 'SAN JOSE', 'OAKLAND', 'PASADENA', 'ALHAMBRA',
  'MONTEREY PARK', 'ARCADIA', 'IRVINE', 'SAN DIEGO', 'CUPERTINO', 'MOUNTAIN VIEW', 'SUNNYVALE', 'PALO ALTO', 'REDMOND',
  'CHICAGO', 'BOSTON', 'HOUSTON', 'DALLAS', 'AUSTIN', 'PITTSBURGH', 'OAKBROOK', 'NEWARK', 'BROOKLYN', 'FLUSHING',
  'SANTA MONICA', 'BURBANK', 'GLENDALE', 'TORRANCE', 'ROSEMEAD', 'EL MONTE', 'SAN GABRIEL', 'WALNUT', 'DIAMOND BAR',
];

const PREFIXES = [
  /^(?:RECURRING )?(?:PURCHASE|PAYMENT|DEBIT CARD PURCHASE|CARD PURCHASE)(?: AUTHORIZED| RETURN)? ON \d{1,2}\/\d{1,2}(?:\/\d{2,4})? /, /^POS (?:DEBIT|PURCHASE) /, /^DEBIT CARD /, /^CHECKCARD \d{4} /,
  /^SQ \*/, /^SQ\*/, /^TST\* ?/, /^SP \*?/, /^PAYPAL \*/, /^PP\*/, /^DD \*/, /^IC\* /, /^CKO\*/, /^POS /, /^ACH /, /^DEBIT /, /^RECURRING /,
];

export function normalizeDescriptor(raw: string): string {
  let s = raw.toUpperCase().replace(/\s+/g, ' ').trim();
  for (const p of PREFIXES) s = s.replace(p, '');
  // ACH entries: keep the originator's name ("ORIG CO NAME:ACME INSURANCE ORIG ID:..." -> "ACME INSURANCE").
  const ach = /ORIG CO NAME:\s*(.+?)\s+(?:ORIG ID|CO ENTRY|DESC DATE|IND ID|IND NAME|SEC|TRACE)\b/.exec(s);
  if (ach) s = ach[1];
  // Card and date tails: "CARD 4417", "03/04", and an amount with or without a currency code ("GBP 12.00").
  s = s.replace(/\bCARD\s?\d{4}\b/g, ' ').replace(/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g, ' ');
  s = s.replace(/\b(?:[A-Z]{3}\s?)?\d{1,3}(?:,\d{3})*[.,]\d{2}\b/g, ' ');
  // Phone numbers in common shapes.
  s = s.replace(/\b1?[- .(]*\d{3}[- .)]*\d{3}[- .]*\d{4}\b/g, ' ');
  // A shortened phone number ("866-579").
  s = s.replace(/\b\d{3}-\d{3,4}\b/g, ' ');
  // Help-page URLs and help hosts that carry no merchant meaning.
  s = s.replace(/\bHELP\.[A-Z0-9.-]+/g, ' ').replace(/\bG\.CO\/HELPPAY#?/g, ' ').replace(/\bAMZN\.COM\/BILL\b/g, ' ');
  // Store numbers.
  s = s.replace(/#\s?\d+/g, ' ').replace(/\bSTORE\s?\d+\b/g, ' ');
  // Reference codes after '*' (6+ letters and digits, with at least one digit).
  s = s.replace(/\*(?=[A-Z0-9]*\d)[A-Z0-9]{6,}\b/g, '* ');
  // Trailing reference codes without '*'.
  s = s.replace(/\b(?=[A-Z]*\d)(?=\d*[A-Z])[A-Z0-9]{8,}\b/g, ' ');
  // Long digit runs.
  s = s.replace(/\b\d{5,}\b/g, ' ');
  // A trailing 4-digit store or terminal number.
  s = s.replace(/\s\d{4}\s*$/, ' ');
  s = s.replace(/\s+/g, ' ').trim();
  // Trailing state, then trailing city.
  for (let k = 0; k < 2; k++) {
    const parts = s.split(' ');
    if (parts.length > 1 && STATE_SET.has(parts[parts.length - 1])) s = parts.slice(0, -1).join(' ');
    for (const c of CITIES) {
      if (s.endsWith(' ' + c)) {
        s = s.slice(0, -c.length - 1);
        break;
      }
    }
  }
  s = s.replace(/[*\s]+$/g, '').replace(/^\*+/, '').replace(/\s+\*/g, '*').replace(/\*\s+/g, '*').trim();
  return (s || raw.toUpperCase().trim()).slice(0, 80);
}

/**
 * Final masking pass before a key leaves the device: removes any remaining run of 5 or more digits
 * (also when it follows letters, as in "ID98765"), dates and amounts.
 */
export function maskKeyForAi(key: string): string {
  return key
    .replace(/\d{1,2}\/\d{1,2}(?:\/\d{2,4})?/g, ' ')
    .replace(/\d+[.,]\d{2}\b/g, ' ')
    .replace(/\d{5,}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

/** Title-cases a merchant key for display when no name is known. */
export function titleCaseKey(key: string): string {
  return key
    .toLowerCase()
    .replace(/\b([a-z])/g, (m) => m.toUpperCase())
    .replace(/\.Com\b/g, '.com');
}

// Words that mark a transfer to a person or a rent payment; these are never subscriptions.
const PERSON_TRANSFER = /\b(ZELLE|VENMO|CASH APP|SQUARE CASH|WIRE|TRANSFER|XFER|RENT(?! THE RUNWAY)|CHECK \d+|ATM)\b/;
const INCOME = /\b(PAYROLL|DIRECT DEP|DIR DEP|SALARY|INTEREST PAID|TAX REFUND)\b/;

export function isPersonTransfer(key: string): boolean {
  return PERSON_TRANSFER.test(key) || INCOME.test(key);
}
