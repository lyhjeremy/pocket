// ISO 4217 currencies Pocket accepts, with minor-unit exponents.
// `ecb: true` marks the 30 currencies the ECB publishes through Frankfurter (checked 2026-12-14).

export interface Currency {
  code: string;
  exp: number;
  ecb: boolean;
}

const ECB = new Set(
  'AUD BRL CAD CHF CNY CZK DKK EUR GBP HKD HUF IDR ILS INR ISK JPY KRW MXN MYR NOK NZD PHP PLN RON SEK SGD THB TRY USD ZAR'.split(' '),
);

// Exponent 0 and 3 currencies; everything else in the list is 2.
const EXP0 = new Set('BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX VND VUV XAF XOF XPF'.split(' '));
const EXP3 = new Set('BHD IQD JOD KWD LYD OMR TND'.split(' '));

const CODES = (
  'AED ARS AUD BDT BGN BHD BRL CAD CHF CLP CNY COP CZK DKK EGP EUR GBP HKD HUF IDR ILS INR ISK JOD JPY KES KHR KRW KWD ' +
  'LAK LKR MAD MMK MOP MXN MYR NGN NOK NPR NZD OMR PEN PHP PKR PLN QAR RON RSD SAR SEK SGD THB TND TRY TWD UAH USD VND ZAR'
).split(' ');

export const CURRENCIES: Record<string, Currency> = Object.fromEntries(
  CODES.map((code) => [code, { code, exp: EXP0.has(code) ? 0 : EXP3.has(code) ? 3 : 2, ecb: ECB.has(code) }]),
);

export const CURRENCY_CODES = Object.keys(CURRENCIES).sort();
export const ECB_CODES = [...ECB].sort();

export function isCurrency(code: string): boolean {
  return Object.prototype.hasOwnProperty.call(CURRENCIES, code);
}

export function exponent(code: string): number {
  const c = CURRENCIES[code];
  if (!c) throw new Error(`Unknown currency ${code}`);
  return c.exp;
}

export function isEcb(code: string): boolean {
  return CURRENCIES[code]?.ecb ?? false;
}
