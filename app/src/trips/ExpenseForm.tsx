// The review form: used after a sentence or receipt is read, for the plain form, and to edit a saved cost.
import { useEffect, useMemo, useState } from 'react';
import { CURRENCY_CODES, computeShares, decimalToMinor, minorToDecimal, isEcb, rateToString, parseRate, isValidIso, type Draft } from '@pocket/shared';
import { useI18n } from '../i18n';
import { call, ApiError, type Expense, type TripData } from '../lib/api';
import { money, todayLocal, dateLong } from '../lib/format';
import { getMe } from '../lib/store';
import { Busy, Notice, errorText } from '../ui/bits';

type Mode = 'equal' | 'shares' | 'exact';

interface RateState {
  rate: string | null;
  rate_date: string | null;
  source: 'ecb' | 'manual' | 'same';
  loading: boolean;
  error: string | null;
}

export function ExpenseForm({
  data,
  tripKey,
  draft,
  existing,
  source,
  onSaved,
}: {
  data: TripData;
  tripKey: string;
  draft?: Draft | null;
  existing?: Expense | null;
  source: 'sentence' | 'receipt' | 'form';
  onSaved: (id: string) => void;
}) {
  const { t, lang } = useI18n();
  const { trip, members } = data;
  const me = getMe(trip.id);
  const unsure = new Set(draft?.unsure ?? []);
  const order = members.map((m) => m.id);

  const [description, setDescription] = useState(existing?.description ?? draft?.description ?? '');
  const [currency, setCurrency] = useState(existing?.currency ?? draft?.currency ?? trip.default_currency);
  const [amountText, setAmountText] = useState(() => {
    const m = existing?.amount_minor ?? draft?.amount_minor ?? null;
    const c = existing?.currency ?? draft?.currency ?? trip.default_currency;
    return m ? minorToDecimal(m, c) : '';
  });
  const [date, setDate] = useState(existing?.date ?? draft?.date ?? todayLocal());
  const [payer, setPayer] = useState(existing?.payer_id ?? draft?.payer_id ?? me ?? members[0].id);
  const [mode, setMode] = useState<Mode>(existing?.split_mode ?? draft?.split_mode ?? 'equal');
  const initialSplit: { member_id: string; weight?: number; amount_minor?: number }[] = existing?.split ?? draft?.split ?? members.map((m) => ({ member_id: m.id, weight: 1 }));
  const [included, setIncluded] = useState<Set<string>>(new Set(initialSplit.map((s) => s.member_id)));
  // Weights are kept as typed, so a field can be cleared and retyped; they are read as 1 to 99.
  const [weights, setWeights] = useState<Record<string, string>>(Object.fromEntries(initialSplit.map((s) => [s.member_id, String(s.weight ?? 1)])));
  const weightOf = (id: string) => Math.max(1, Math.min(99, parseInt(weights[id] ?? '1', 10) || 1));
  // The version the form was filled from. A background reload must not move it, or a stale form could overwrite a newer change.
  const [baseVersion] = useState(existing?.version);
  const [exact, setExact] = useState<Record<string, string>>(
    Object.fromEntries(initialSplit.filter((s) => s.amount_minor !== undefined).map((s) => [s.member_id, minorToDecimal(s.amount_minor!, existing?.currency ?? draft?.currency ?? trip.default_currency)])),
  );
  const [rate, setRate] = useState<RateState>({ rate: existing?.rate ?? null, rate_date: existing?.rate_date ?? null, source: existing?.rate_source ?? 'same', loading: false, error: null });
  const [manualRate, setManualRate] = useState(existing?.rate_source === 'manual' ? existing.rate : '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [tried, setTried] = useState(false);

  const amount_minor = decimalToMinor(amountText, currency);
  const settle = trip.settle_currency;

  // The rate: the same currency, an ECB rate from the Worker, or one the person types.
  useEffect(() => {
    if (currency === settle) {
      setRate({ rate: '1', rate_date: date, source: 'same', loading: false, error: null });
      return;
    }
    if (!isEcb(currency) || !isEcb(settle)) {
      setRate((r) => ({ ...r, source: 'manual', loading: false, error: null }));
      return;
    }
    if (!isValidIso(date)) return;
    let live = true;
    setRate((r) => ({ ...r, loading: true, error: null, source: 'ecb' }));
    call<{ rate_date: string; rates: Record<string, number> }>(`/api/rates?date=${date}&base=${currency}`)
      .then((r) => live && setRate({ rate: rateToString(r.rates[settle]), rate_date: r.rate_date, source: 'ecb', loading: false, error: null }))
      .catch((e) => live && setRate((r) => ({ ...r, loading: false, error: errorText(e, t) })));
    return () => {
      live = false;
    };
  }, [currency, settle, date, t]);

  const effectiveRate = rate.source === 'manual' ? (/^\d+(\.\d+)?$/.test(manualRate.trim()) && safeRate(manualRate.trim()) ? manualRate.trim() : null) : rate.rate;

  const split = useMemo((): { member_id: string; weight?: number; amount_minor?: number }[] => {
    const ids = order.filter((id) => included.has(id));
    if (mode === 'equal') return ids.map((id) => ({ member_id: id, weight: 1 }));
    if (mode === 'shares') return ids.map((id) => ({ member_id: id, weight: weightOf(id) }));
    return ids.map((id) => ({ member_id: id, amount_minor: decimalToMinor(exact[id] || '0', currency) ?? -1 }));
  }, [order, included, mode, weights, exact, currency]);

  const exactSum = mode === 'exact' ? split.reduce((s, x) => s + Math.max(0, x.amount_minor ?? 0), 0) : 0;
  const exactBad = mode === 'exact' && (split.some((x) => (x.amount_minor ?? -1) < 0) || exactSum !== amount_minor);

  const shares = useMemo(() => {
    if (!amount_minor || !effectiveRate || split.length === 0 || exactBad) return null;
    try {
      return computeShares({ amount_minor, currency, settle_currency: settle, rate: effectiveRate, split_mode: mode, split, member_order: order });
    } catch {
      return null;
    }
  }, [amount_minor, effectiveRate, split, exactBad, currency, settle, mode, order]);

  const name = (id: string) => members.find((m) => m.id === id)?.name ?? id;
  const cls = (f: string) => (unsure.has(f) ? 'unsure' : undefined);

  const save = async () => {
    setTried(true);
    if (!shares || !description.trim() || !effectiveRate) return;
    setBusy(true);
    setErr(null);
    const body = {
      kind: existing?.kind ?? 'expense',
      date,
      description: description.trim(),
      payer_id: payer,
      amount_minor,
      currency,
      rate: effectiveRate,
      rate_date: rate.source === 'ecb' ? rate.rate_date : date,
      rate_source: rate.source,
      rate_entered_by: rate.source === 'manual' && me ? name(me) : undefined,
      settle_minor: shares.settle_minor,
      split_mode: mode,
      split,
      shares_minor: shares.shares_minor,
      source: existing ? existing.source : source,
      version: baseVersion,
    };
    try {
      const out = existing
        ? await call<{ id: string }>(`/api/trips/${trip.id}/expenses/${existing.id}`, { method: 'PUT', body, key: tripKey })
        : await call<{ id: string }>(`/api/trips/${trip.id}/expenses`, { method: 'POST', body, key: tripKey });
      onSaved(out.id);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) setConflict(true);
      else setErr(errorText(e, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="sheet stack-lg" onSubmit={(e) => { e.preventDefault(); save(); }} noValidate>
      {unsure.size > 0 && <Notice kind="warn">{t('review.unsure_note')}</Notice>}
      {draft?.items_mismatch && <Notice kind="warn">{t('review.items_mismatch')}</Notice>}
      <div className="field">
        <label htmlFor="xd">{t('review.description')}</label>
        <input id="xd" className={`input ${cls('description') ?? ''}`} value={description} maxLength={120} onChange={(e) => setDescription(e.target.value)} aria-invalid={tried && !description.trim()} />
      </div>
      <div className="grid-3">
        <div className="field">
          <label htmlFor="xa">{t('review.amount')}</label>
          <input id="xa" className={`input num ${cls('amount') ?? ''}`} inputMode="decimal" value={amountText} onChange={(e) => setAmountText(e.target.value)} aria-invalid={tried && !amount_minor} aria-describedby={unsure.has('amount') ? 'xa-u' : undefined} />
          {unsure.has('amount') && <span id="xa-u" className="help">{t('review.unsure')}</span>}
          {tried && !amount_minor && <span className="err">{t('review.amount_bad')}</span>}
        </div>
        <div className="field">
          <label htmlFor="xc">{t('review.currency')}</label>
          <select id="xc" className={`select ${cls('currency') ?? ''}`} value={currency} onChange={(e) => setCurrency(e.target.value)} disabled={existing?.kind === 'transfer'} aria-describedby={unsure.has('currency') ? 'xc-u' : undefined}>
            {CURRENCY_CODES.map((c) => <option key={c}>{c}</option>)}
          </select>
          {unsure.has('currency') && <span id="xc-u" className="help">{t('review.unsure')}</span>}
        </div>
      </div>
      {currency !== settle && (
        <div className="field" aria-live="polite">
          {rate.source === 'ecb' ? (
            rate.loading ? (
              <span className="help">{t('common.loading')}</span>
            ) : rate.error ? (
              <span className="err">{rate.error}</span>
            ) : rate.rate ? (
              <span className="help">
                {rate.rate_date !== date
                  ? t('review.rate_ecb_earlier', { date: dateLong(rate.rate_date!, lang), asked: dateLong(date, lang), from: currency, to: settle, rate: Number(rate.rate).toPrecision(6) })
                  : t('review.rate_ecb', { date: dateLong(rate.rate_date!, lang), from: currency, to: settle, rate: Number(rate.rate).toPrecision(6) })}
              </span>
            ) : null
          ) : (
            <>
              <label htmlFor="xr">{t('review.rate_manual', { from: currency, to: settle })}</label>
              <input id="xr" className="input num" inputMode="decimal" value={manualRate} onChange={(e) => setManualRate(e.target.value)} aria-describedby="xr-help" aria-invalid={tried && !effectiveRate} />
              <span id="xr-help" className="help">{t('review.rate_manual_help', { from: currency })}</span>
              {existing?.rate_entered_by && <span className="help">{t('review.rate_by', { name: existing.rate_entered_by })}</span>}
            </>
          )}
          {shares && <span className="label">{t('review.converted', { currency: settle, amount: money(shares.settle_minor, settle, lang) })}</span>}
        </div>
      )}
      <div className="grid-2">
        <div className="field">
          <label htmlFor="xdt">{t('review.date')}</label>
          <input id="xdt" type="date" className={`input ${cls('date') ?? ''}`} value={date} onChange={(e) => setDate(e.target.value)} max={todayLocal()} />
        </div>
        <div className="field">
          <label htmlFor="xp">{t('review.payer')}</label>
          <select id="xp" className={`select ${cls('payer') ?? ''}`} value={payer} onChange={(e) => setPayer(e.target.value)} aria-describedby={unsure.has('payer') ? 'xp-u' : undefined}>
            {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
          {unsure.has('payer') && <span id="xp-u" className="help">{t('review.unsure')}</span>}
        </div>
      </div>
      <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="label">{t('review.split')}</legend>
        <div className="pills" role="radiogroup" aria-label={t('review.split')} style={{ margin: 'var(--space-2xs) 0 var(--space-sm)' }}>
          {(['equal', 'shares', 'exact'] as Mode[]).map((m) => (
            <button key={m} type="button" role="radio" className="pill" aria-checked={mode === m} onClick={() => setMode(m)}>
              {t(m === 'equal' ? 'review.mode_equal' : m === 'shares' ? 'review.mode_shares' : 'review.mode_exact')}
            </button>
          ))}
        </div>
        {unsure.has('split') && <span className="help">{t('review.unsure')}</span>}
        <ul className="list">
          {members.map((m) => {
            const on = included.has(m.id);
            const share = shares?.shares_minor.find((s) => s.member_id === m.id);
            return (
              <li key={m.id} className="item" style={{ minHeight: 56 }}>
                <label className="row grow" style={{ cursor: 'pointer', minHeight: 44 }}>
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={() => {
                      const n = new Set(included);
                      if (on) n.delete(m.id);
                      else n.add(m.id);
                      setIncluded(n);
                    }}
                    style={{ width: 22, height: 22, accentColor: 'var(--color-ink)' }}
                  />
                  <span className="item-title">{m.name}</span>
                </label>
                {on && mode === 'shares' && (
                  <input className="input num" style={{ width: 80 }} type="text" inputMode="numeric" aria-label={`${m.name}: ${t('review.shares_of', { n: weightOf(m.id) })}`} value={weights[m.id] ?? '1'} onChange={(e) => setWeights({ ...weights, [m.id]: e.target.value.replace(/\D/g, '').slice(0, 2).replace(/^0+$/, '1') })} onBlur={() => setWeights({ ...weights, [m.id]: String(weightOf(m.id)) })} />
                )}
                {on && mode === 'exact' && (
                  <input className="input num" style={{ width: 120 }} inputMode="decimal" aria-label={`${m.name} ${currency}`} value={exact[m.id] ?? ''} onChange={(e) => setExact({ ...exact, [m.id]: e.target.value })} />
                )}
                <span className="item-amt small muted" style={{ minWidth: 88 }}>{on && share ? money(share.settle_minor, settle, lang) : ''}</span>
              </li>
            );
          })}
        </ul>
        {included.size === 0 && <span className="err">{t('review.nobody')}</span>}
        {mode === 'exact' && amount_minor && exactSum !== amount_minor && (
          <span className="err" aria-live="polite">
            {exactSum < amount_minor ? t('review.exact_left', { amount: money(amount_minor - exactSum, currency, lang) }) : t('review.exact_over', { amount: money(exactSum - amount_minor, currency, lang) })}
          </span>
        )}
      </fieldset>
      {conflict && (
        <Notice kind="warn" role="alert">
          {t('review.conflict')}{' '}
          <button type="button" className="linkbtn" onClick={() => location.reload()}>{t('review.reload')}</button>
        </Notice>
      )}
      {err && <Notice kind="danger" role="alert">{err}</Notice>}
      <Busy busy={busy} type="submit" className="btn btn--primary btn--block" disabled={!shares || !description.trim()}>
        {t('common.save')}
      </Busy>
    </form>
  );
}

function safeRate(r: string): boolean {
  try {
    return parseRate(r) > 0n;
  } catch {
    return false;
  }
}
