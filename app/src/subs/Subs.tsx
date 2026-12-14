import { useMemo, useRef, useState } from 'react';
import { parseCsv, decodeBytes, detectDelimiter, maskKeyForAi, mergeRows, findSubscriptions, compileDirectory, titleCaseKey, isPersonTransfer, minorToDecimal, type StatementRow, type ServiceEntry, type Subscription, type Flag, type ParseResult, type Mapping } from '@pocket/shared';
import servicesJson from '../../../data/services.json';
import { useI18n, type T } from '../i18n';
import { call } from '../lib/api';
import { money, dateLong, monthYear } from '../lib/format';
import { pdfText, statementRowsFromPdf } from '../lib/pdf';
import { PageHead, Notice, Busy, errorText } from '../ui/bits';

const SERVICES = servicesJson as ServiceEntry[];
const lookup = compileDirectory(SERVICES);
const byId = new Map(SERVICES.map((s) => [s.id, s]));
// Categories the naming model can return that are bills rather than subscriptions.
const BILL_CATEGORIES = new Set(['phone', 'internet', 'utilities', 'insurance', 'home']);
const MAX_FILES = 24;
const MAX_BYTES = 5 * 1024 * 1024;

interface Named {
  name: string | null;
  category: string;
  confidence: 'high' | 'medium' | 'low';
}

/** True when the bytes look like a text file and not a spreadsheet, image or other binary. */
function looksLikeText(bytes: Uint8Array, text: string): boolean {
  const head = bytes.subarray(0, 4096);
  if (head[0] === 0x50 && head[1] === 0x4b) return false; // zip, so xlsx or numbers
  if (head[0] === 0xd0 && head[1] === 0xcf) return false; // old xls
  const utf16 = (head[0] === 0xff && head[1] === 0xfe) || (head[0] === 0xfe && head[1] === 0xff);
  if (!utf16 && head.includes(0)) return false;
  const sample = text.slice(0, 4096);
  const bad = (sample.match(/\uFFFD/g) ?? []).length;
  return sample.trim().length > 0 && bad < sample.length * 0.02;
}

/** Spreadsheet apps run cells that start with these characters as formulas. */
function csvCell(v: string): string {
  const safe = /^[=+@\t\r]/.test(v) || (/^-/.test(v) && !/^-\d/.test(v)) ? `'${v}` : v;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

interface Pending {
  file: string;
  text: string;
  res: ParseResult;
}

export default function Subs() {
  const { t, lang } = useI18n();
  const [files, setFiles] = useState<{ name: string; rows: StatementRow[]; unread: string[] }[]>([]);
  const [pending, setPending] = useState<Pending[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [reading, setReading] = useState<number | null>(null);
  const [names, setNames] = useState<Map<string, Named>>(new Map());
  const [naming, setNaming] = useState(false);
  const [nameErr, setNameErr] = useState<string | null>(null);
  // Hidden rows last for this visit only, like the statements themselves.
  const [hidden, setHidden] = useState<Set<string>>(() => {
    try {
      localStorage.removeItem('pocket.subs.hidden');
    } catch {
      /* storage blocked */
    }
    return new Set();
  });
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const rows = useMemo(() => mergeRows(files.map((f) => f.rows)), [files]);
  const billKeys = useMemo(() => new Set([...names].filter(([, n]) => BILL_CATEGORIES.has(n.category)).map(([k]) => k)), [names]);
  const result = useMemo(() => {
    if (!rows.length) return null;
    const dates = rows.map((r) => r.date).sort();
    return { ...findSubscriptions(rows, { lookup, dataStart: dates[0], dataEnd: dates[dates.length - 1], billKeys }), start: dates[0], end: dates[dates.length - 1] };
  }, [rows, billKeys]);

  const nameUnknown = async (subs: Subscription[]) => {
    const keys = [...new Set(subs.filter((s) => !s.service_id && !isPersonTransfer(s.key)).map((s) => s.key))].filter((k) => !names.has(k)).slice(0, 100);
    if (!keys.length) return;
    setNaming(true);
    setNameErr(null);
    // Dates, amounts and long numbers are taken out here, before anything leaves the device.
    const masked = keys.map(maskKeyForAi);
    const send = [...new Set(masked.filter(Boolean))];
    if (!send.length) {
      setNaming(false);
      return;
    }
    try {
      const r = await call<{ results: { key: string; name: string | null; category: string; confidence: Named['confidence'] }[] }>('/api/ai/name-merchants', { method: 'POST', body: { keys: send } });
      const byMasked = new Map(r.results.map((x) => [x.key, x]));
      setNames((prev) => {
        const n = new Map(prev);
        keys.forEach((k, i) => {
          const x = byMasked.get(masked[i]);
          if (x) n.set(k, { name: x.name, category: x.category, confidence: x.confidence });
        });
        return n;
      });
    } catch (e) {
      setNameErr(errorText(e, t));
    } finally {
      setNaming(false);
    }
  };

  const addFiles = async (list: FileList | File[]) => {
    const arr = [...list];
    const errs: string[] = [];
    if (arr.length + files.length > MAX_FILES) {
      setErrors([t('subs.too_many')]);
      return;
    }
    setReading(arr.length);
    const got: typeof files = [];
    const needs: Pending[] = [];
    for (const f of arr) {
      if (f.size > MAX_BYTES) {
        errs.push(t('subs.too_big', { file: f.name }));
        continue;
      }
      const buf = await f.arrayBuffer();
      if (/\.pdf$/i.test(f.name) || f.type === 'application/pdf') {
        try {
          const pt = await pdfText(buf, 20);
          if (!pt.hasText) {
            errs.push(t('subs.pdf_scanned', { file: f.name }));
            continue;
          }
          const r = statementRowsFromPdf(pt.pages, f.name);
          if (r.length < 3) errs.push(t('subs.pdf_unknown', { file: f.name }));
          else got.push({ name: f.name, rows: r, unread: [] });
        } catch {
          errs.push(t('subs.pdf_unknown', { file: f.name }));
        }
        continue;
      }
      const bytes = new Uint8Array(buf);
      const text = decodeBytes(bytes);
      if (!f.size || !looksLikeText(bytes, text)) {
        errs.push(t('subs.not_text', { file: f.name }));
        continue;
      }
      // Semicolon files come from banks that write dates day first and decimals with a comma, so ask rather than assume US dates.
      const res = parseCsv(text, { usLayout: detectDelimiter(text) !== ';' });
      if (res.needsMapping) needs.push({ file: f.name, text, res });
      else if (!res.rows.length) errs.push(t('subs.no_rows', { file: f.name }));
      else got.push({ name: f.name, rows: res.rows.map((r) => ({ ...r, file: f.name })), unread: res.unread });
    }
    setErrors(errs);
    setPending((p) => [...p, ...needs]);
    const next = [...files, ...got];
    setFiles(next);
    setReading(null);
    if (got.length) {
      const all = mergeRows(next.map((x) => x.rows));
      const dates = all.map((r) => r.date).sort();
      nameUnknown(findSubscriptions(all, { lookup, dataStart: dates[0], dataEnd: dates[dates.length - 1] }).subscriptions);
    }
  };

  const sample = async () => {
    const r = await fetch(`${import.meta.env.BASE_URL}samples/statement.csv`);
    const b = await r.blob();
    addFiles([new File([b], 'sample-statement.csv', { type: 'text/csv' })]);
  };

  const applyMapping = (p: Pending, m: Mapping) => {
    const res = parseCsv(p.text, { mapping: m });
    if (!res.rows.length) {
      setErrors([t('subs.no_rows', { file: p.file })]);
      return;
    }
    setErrors([]);
    setPending((x) => x.filter((y) => y !== p));
    const next = [...files, { name: p.file, rows: res.rows.map((r) => ({ ...r, file: p.file })), unread: res.unread }];
    setFiles(next);
    const all = mergeRows(next.map((x) => x.rows));
    const dates = all.map((r) => r.date).sort();
    nameUnknown(findSubscriptions(all, { lookup, dataStart: dates[0], dataEnd: dates[dates.length - 1] }).subscriptions);
  };

  const hide = (id: string, on: boolean) => {
    const n = new Set(hidden);
    if (on) n.add(id);
    else n.delete(id);
    setHidden(n);
  };

  const displayName = (s: Subscription): { name: string; guess: boolean } => {
    const svc = s.service_id ? byId.get(s.service_id) : null;
    if (svc) return { name: lang === 'zh-Hant' ? svc.name_zh_hant : lang === 'zh-Hans' ? svc.name_zh_hans : svc.name, guess: false };
    const n = names.get(s.key);
    if (n?.name) return { name: n.name, guess: n.confidence !== 'high' };
    return { name: titleCaseKey(s.key), guess: false };
  };

  const clear = () => {
    setFiles([]);
    setPending([]);
    setErrors([]);
    setNames(new Map());
    setHidden(new Set());
  };

  const subs = result?.subscriptions ?? [];
  const visible = subs.filter((s) => !hidden.has(s.id));
  const activeSubs = visible.filter((s) => s.kind === 'subscription' && s.active);
  const bills = visible.filter((s) => s.kind === 'bill' && s.active);
  const cancelled = visible.filter((s) => !s.active);
  const monthly = activeSubs.reduce((a, s) => a + s.monthly_minor, 0);
  const yearly = activeSubs.reduce((a, s) => a + s.yearly_minor, 0);
  const flagCount = activeSubs.reduce((a, s) => a + s.flags.filter((f) => ['price_rise', 'trial', 'duplicate', 'new'].includes(f.kind)).length, 0);
  const unknownSent = new Set(subs.filter((s) => !s.service_id && names.has(s.key)).map((s) => s.key)).size;
  const unread = files.reduce((a, f) => a + f.unread.length, 0);

  const exportCsv = () => {
    const head = ['service', 'cadence', 'latest_amount', 'monthly', 'yearly', 'first_charge', 'last_charge', 'flags'];
    const lines = visible.map((s) => [displayName(s).name, s.cadence, minorToDecimal(s.latest_minor, 'USD'), minorToDecimal(s.monthly_minor, 'USD'), minorToDecimal(s.yearly_minor, 'USD'), s.first_date, s.last_date, s.flags.map((f) => f.kind).join(' ')]);
    const csv = '\uFEFF' + [head, ...lines].map((r) => r.map((v) => csvCell(String(v))).join(',')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = 'subscriptions.csv';
    a.click();
  };

  return (
    <>
      <PageHead title={t('subs.title')} intro={t('subs.intro')} />
      {!files.length && !pending.length && (
        <div
          className={`drop ${over ? 'is-over' : ''}`}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); addFiles(e.dataTransfer.files); }}
        >
          <input ref={input} type="file" multiple accept=".csv,.txt,.pdf,text/csv,application/pdf" hidden onChange={(e) => e.target.files && addFiles(e.target.files)} />
          <Busy busy={reading !== null} className="btn btn--primary" onClick={() => input.current?.click()}>
            {reading !== null ? t('subs.reading', { n: reading }) : t('subs.drop')}
          </Busy>
          <p className="help">{t('subs.drop_help')}</p>
          <p className="help">{t('subs.privacy')}</p>
          <button className="linkbtn" onClick={sample}>{t('subs.sample')}</button>
        </div>
      )}
      {errors.length > 0 && (
        <div className="stack" style={{ marginTop: 'var(--space-md)' }}>
          {errors.map((e) => <Notice key={e} kind="warn" role="alert">{e}</Notice>)}
        </div>
      )}
      {pending.map((p) => <MapFile key={p.file} p={p} onApply={(m) => applyMapping(p, m)} t={t} />)}

      {result && (
        <div className="stack-lg" style={{ marginTop: 'var(--space-lg)' }}>
          <section className="sheet sheet--pear" aria-label={t('subs.totals')}>
            <div className="row" style={{ gap: 'var(--space-xl)', alignItems: 'flex-end' }}>
              <div>
                <div className="figure-big">{money(monthly, 'USD', lang)}</div>
                <div className="figure-unit" style={{ color: 'inherit' }}>{t('subs.monthly')}</div>
              </div>
              <div>
                <div className="figure-big">{money(yearly, 'USD', lang)}</div>
                <div className="figure-unit" style={{ color: 'inherit' }}>{t('subs.yearly')}</div>
              </div>
              <div>
                <div className="figure-big">{activeSubs.length}</div>
                <div className="figure-unit" style={{ color: 'inherit' }}>{t('subs.found', { n: '' }).trim()}</div>
              </div>
              {flagCount > 0 && (
                <div>
                  <div className="figure-big">{flagCount}</div>
                  <div className="figure-unit" style={{ color: 'inherit' }}>{t('subs.flags', { n: '' }).trim()}</div>
                </div>
              )}
            </div>
          </section>
          {naming && <p className="help" aria-live="polite">{t('subs.naming')}</p>}
          {nameErr && <Notice kind="warn">{nameErr}</Notice>}
          {subs.length === 0 && <Notice>{t('subs.none')}</Notice>}
          {activeSubs.length > 0 && <SubList title={t('subs.found', { n: activeSubs.length })} list={activeSubs} displayName={displayName} hide={hide} />}
          {bills.length > 0 && <SubList title={t('subs.bills')} help={t('subs.bills_help')} list={bills} displayName={displayName} hide={hide} />}
          {cancelled.length > 0 && <SubList title={t('subs.cancelled')} list={cancelled} displayName={displayName} hide={hide} />}
          {hidden.size > 0 && subs.some((s) => hidden.has(s.id)) && (
            <section className="sheet sheet--flat stack">
              <h2>{t('subs.hidden', { n: subs.filter((s) => hidden.has(s.id)).length })}</h2>
              <ul className="list">
                {subs.filter((s) => hidden.has(s.id)).map((s) => (
                  <li key={s.id} className="item">
                    <span className="grow">{displayName(s).name}</span>
                    <button className="linkbtn" onClick={() => hide(s.id, false)}>{t('deleted.restore')}</button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <div className="row">
            <button className="btn" onClick={exportCsv}>{t('subs.export')}</button>
            <button className="btn" onClick={clear}>{t('subs.clear')}</button>
            <input type="file" multiple accept=".csv,.txt,.pdf" hidden ref={input} onChange={(e) => e.target.files && addFiles(e.target.files)} />
            <button className="linkbtn" onClick={() => input.current?.click()}>{t('subs.drop')}</button>
          </div>
          <p className="help">
            {t(unknownSent ? 'subs.footer' : 'subs.footer_none', { n: rows.length, tx: t('subs.tx', { n: rows.length }), files: files.length === 1 ? t('subs.files_one') : t('subs.files_other', { n: files.length }), start: dateLong(result.start, lang), end: dateLong(result.end, lang), k: unknownSent, svc: t('subs.svc', { n: unknownSent }) })}
          </p>
          {unread > 0 && (
            <details>
              <summary className="linkbtn" style={{ display: 'inline-flex', alignItems: 'center' }}>{t('subs.unread', { n: unread })}</summary>
              <pre className="ocr">{files.flatMap((f) => f.unread.map((u) => `${f.name}: ${u}`)).join('\n')}</pre>
            </details>
          )}
        </div>
      )}
    </>
  );
}

function SubList({ title, help, list, displayName, hide }: { title: string; help?: string; list: Subscription[]; displayName: (s: Subscription) => { name: string; guess: boolean }; hide: (g: string, on: boolean) => void }) {
  const { t, lang } = useI18n();
  const sorted = [...list].sort((a, b) => b.flags.length - a.flags.length || b.monthly_minor - a.monthly_minor);
  return (
    <section className="sheet" aria-label={title}>
      <h2>{title}</h2>
      {help && <p className="help">{help}</p>}
      <div style={{ marginTop: 'var(--space-sm)' }}>
        {sorted.map((s) => {
          const dn = displayName(s);
          const svc = s.service_id ? SERVICES.find((x) => x.id === s.service_id) : null;
          const steps = svc?.cancel_steps[lang] ?? svc?.cancel_steps.en;
          return (
            <details key={s.id} className="sub">
              <summary>
                <span>
                  <span className="item-title">{dn.name}</span> {dn.guess && <span className="tag">{t('subs.best_guess')}</span>}
                  <br />
                  <span className="item-sub">{t(`cad.${s.cadence}` as 'cad.monthly')}</span>
                </span>
                <span className="item-amt">
                  {money(s.latest_minor, 'USD', lang)}
                  {s.cadence !== 'monthly' && s.active && (
                    <>
                      <br />
                      <span className="item-sub">{money(s.monthly_minor, 'USD', lang)} / {t('cad.monthly')}</span>
                    </>
                  )}
                </span>
                {s.flags.length > 0 && (
                  <span className="sub-tags">
                    {s.flags.map((f, i) => (
                      <span key={i} className={`tag ${['price_rise', 'duplicate'].includes(f.kind) ? 'tag--coral' : f.kind === 'trial' || f.kind === 'new' ? 'tag--pear' : ''}`}>{t(`flag.short.${f.kind}` as 'flag.short.new')}</span>
                    ))}
                  </span>
                )}
              </summary>
              <div className="sub-body">
                {s.flags.map((f, i) => <p key={i}>{flagText(f, t, lang)}</p>)}
                <div>
                  <span className="label">{t('subs.charges')}</span>
                  <ul className="list">
                    {s.charges.slice(-6).reverse().map((c, i) => (
                      <li key={i} className="row-between" style={{ padding: '4px 0' }}>
                        <span>{dateLong(c.date, lang)}</span>
                        <span className="num">{money(c.amount_minor, 'USD', lang)}</span>
                      </li>
                    ))}
                  </ul>
                  {s.refunds.length > 0 && <p className="help">{t('subs.refunds')}: {s.refunds.map((r) => money(r.amount_minor, 'USD', lang)).join(', ')}</p>}
                </div>
                {s.kind === 'subscription' && s.active && (
                  <div>
                    <span className="label">{t('subs.cancel_how')}</span>
                    {steps ? (
                      <>
                        <ol className="steps">{steps.map((x, i) => <li key={i}>{x}</li>)}</ol>
                        {svc!.cancel_url && /^https:\/\//.test(svc!.cancel_url) && (
                          <p><a href={svc!.cancel_url} target="_blank" rel="noopener noreferrer">{t('subs.cancel_open', { host: new URL(svc!.cancel_url).host })}</a></p>
                        )}
                        <p className="help">{t('subs.cancel_source', { host: new URL(svc!.source_url).host })}</p>
                      </>
                    ) : (
                      <p className="help">{t('subs.cancel_none')}</p>
                    )}
                  </div>
                )}
                <div>
                  <button className="linkbtn" onClick={() => hide(s.id, true)}>{t('subs.not_sub')}</button>
                </div>
              </div>
            </details>
          );
        })}
      </div>
    </section>
  );
}

function flagText(f: Flag, t: T, lang: Parameters<typeof money>[2]): string {
  const m = (v?: number) => (v === undefined ? '' : money(v, 'USD', lang));
  const d = (v?: string) => (v ? dateLong(v, lang) : '');
  switch (f.kind) {
    case 'price_rise':
      return t('flag.price_rise', { from: m(f.from_minor), to: m(f.to_minor), month: f.date ? monthYear(f.date, lang) : '' });
    case 'trial':
      return f.from_minor ? t('flag.trial', { from: m(f.from_minor), to: m(f.to_minor), date: d(f.date) }) : t('flag.trial_free', { to: m(f.to_minor), date: d(f.date) });
    case 'cancelled':
      return t('flag.cancelled', { date: d(f.date) });
    case 'renews_soon':
      return t('flag.renews_soon', { date: d(f.date) });
    case 'new':
      return t('flag.new', { date: d(f.date) });
    default:
      return t(`flag.${f.kind}` as 'flag.duplicate');
  }
}

function MapFile({ p, onApply, t }: { p: Pending; onApply: (m: Mapping) => void; t: T }) {
  const header = p.res.header.length ? p.res.header : (p.res.preview[0] ?? []).map((_, i) => `#${i + 1}`);
  const [date, setDate] = useState(0);
  const [desc, setDesc] = useState(Math.min(1, header.length - 1));
  const [amt, setAmt] = useState(Math.min(2, header.length - 1));
  const [split, setSplit] = useState(false);
  const [debit, setDebit] = useState(Math.min(2, header.length - 1));
  const [credit, setCredit] = useState(Math.min(3, header.length - 1));
  const [order, setOrder] = useState<Mapping['dateOrder']>('MDY');
  const [neg, setNeg] = useState(true);
  const sel = (id: string, label: string, v: number, set: (n: number) => void) => (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select id={id} className="select" value={v} onChange={(e) => set(Number(e.target.value))}>
        {header.map((h, i) => <option key={i} value={i}>{h || `#${i + 1}`}</option>)}
      </select>
    </div>
  );
  return (
    <section className="sheet stack" style={{ marginTop: 'var(--space-md)' }}>
      <h2>{t('subs.mapping', { file: p.file })}</h2>
      <div className="table-wrap">
        <table className="data">
          <tbody>
            {p.res.preview.slice(0, 4).map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}
          </tbody>
        </table>
      </div>
      <div className="grid-2">
        {sel(`md-${p.file}`, t('subs.map_date'), date, setDate)}
        {sel(`mdesc-${p.file}`, t('subs.map_desc'), desc, setDesc)}
        {!split && sel(`mamt-${p.file}`, t('subs.map_amount'), amt, setAmt)}
        {split && sel(`mdeb-${p.file}`, t('subs.map_debit'), debit, setDebit)}
        {split && sel(`mcred-${p.file}`, t('subs.map_credit'), credit, setCredit)}
      </div>
      <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="label">{t('subs.map_columns')}</legend>
        <div className="pills">
          <button type="button" className="pill" aria-pressed={!split} onClick={() => setSplit(false)}>{t('subs.map_one_col')}</button>
          <button type="button" className="pill" aria-pressed={split} onClick={() => setSplit(true)}>{t('subs.map_two_cols')}</button>
        </div>
      </fieldset>
      <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="label">{t('subs.map_order')}</legend>
        <div className="pills">
          <button type="button" className="pill" aria-pressed={order === 'MDY'} onClick={() => setOrder('MDY')}>{t('subs.map_mdy')}</button>
          <button type="button" className="pill" aria-pressed={order === 'DMY'} onClick={() => setOrder('DMY')}>{t('subs.map_dmy')}</button>
        </div>
      </fieldset>
      {!split && <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="label">{t('subs.map_sign')}</legend>
        <div className="pills">
          <button type="button" className="pill" aria-pressed={neg} onClick={() => setNeg(true)}>{t('subs.map_neg')}</button>
          <button type="button" className="pill" aria-pressed={!neg} onClick={() => setNeg(false)}>{t('subs.map_pos')}</button>
        </div>
      </fieldset>}
      <button className="btn btn--primary" onClick={() => onApply(split ? { date, description: desc, debit, credit, dateOrder: order, chargesNegative: true } : { date, description: desc, amount: amt, dateOrder: order, chargesNegative: neg })}>{t('subs.map_go')}</button>
    </section>
  );
}
