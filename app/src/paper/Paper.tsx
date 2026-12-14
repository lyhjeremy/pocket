import { useMemo, useRef, useState } from 'react';
import { maskText, unmask, toMinor, LIMITS, scamRuleHits, looksLikeTextMessage, isCurrency, type Lang, type OfficialOrg } from '@pocket/shared';
import orgsJson from '../../../data/official-orgs.json';
import { useI18n, LANGS } from '../i18n';
import { call, ApiError, type ExplainResponse } from '../lib/api';
import { money, dateLong, todayLocal } from '../lib/format';
import { readImage, readCanvas, wasmSupported } from '../lib/ocr';
import { pdfText, pdfCanvases } from '../lib/pdf';
import { PageHead, Notice, Busy, errorText, Toast } from '../ui/bits';

const ORGS = orgsJson as OfficialOrg[];
// Currency names as letters write them, mapped to ISO codes.
const CURRENCY_ALIASES: Record<string, string> = { RMB: 'CNY', 'US$': 'USD', $: 'USD', 'HK$': 'HKD', 'NT$': 'TWD', NTD: 'TWD', '¥': 'JPY', '€': 'EUR', '£': 'GBP' };

// Samples are made up for this app: no real sender, account or link.
const SAMPLES: { label: 'paper.sample_bill' | 'paper.sample_toll'; text: string }[] = [
  {
    label: 'paper.sample_bill',
    text: `MAPLE VALLEY WATER DISTRICT
SHUT-OFF NOTICE
Account number 4471229011  Service address: 18 Birch Lane, Maple Valley
Past due balance: $212.36 (due since 10/14/2026)
To avoid shut-off, pay the past due amount by 12/18/2026. Pay online at maplevalleywater.example, by phone at 1-800-555-0142, or at our office.
If you cannot pay in full, ask about a payment plan.`,
  },
  {
    label: 'paper.sample_toll',
    text: `Toll Services: Your vehicle has an unpaid toll balance of $6.99. To avoid a $50 late fee and suspension of your license, pay within 12 hours at https://toll-pay-now.example/pay. Reply Y to get the link.`,
  },
];

type Stage = 'input' | 'check' | 'answer';

export default function Paper() {
  const { t, lang } = useI18n();
  const [stage, setStage] = useState<Stage>('input');
  const [text, setText] = useState('');
  const [received, setReceived] = useState(todayLocal());
  const [answerLang, setAnswerLang] = useState<Lang>(lang);
  const [busy, setBusy] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [answer, setAnswer] = useState<ExplainResponse | null>(null);
  const photoRef = useRef<HTMLInputElement>(null);
  const pdfRef = useRef<HTMLInputElement>(null);

  const masked = useMemo(() => maskText(text), [text]);
  // People get 6,000 characters; the masked text sent may be longer, up to the server's own limit.
  const tooLong = text.length > LIMITS.docText || masked.text.length > LIMITS.docTextMasked;
  const [offlineHits, setOfflineHits] = useState<string[] | null>(null);

  const fromPhotos = async (files: FileList | null) => {
    if (!files?.length) return;
    const list = [...files].slice(0, 3);
    setErr(null);
    setBusy('photo');
    try {
      const parts: string[] = [];
      for (let i = 0; i < list.length; i++) {
        setProgress(t('add.ocr_loading'));
        parts.push(await readImage(list[i], (d, n) => setProgress(t('ocr.progress', { done: d, total: n }))));
      }
      const all = parts.join('\n\n').trim();
      if (!all) setErr(t('add.ocr_none'));
      else {
        setText(all);
        setStage('check');
      }
    } catch (e) {
      setErr(errorText(e, t));
    } finally {
      setBusy(null);
      setProgress(null);
      if (photoRef.current) photoRef.current.value = '';
    }
  };

  const fromPdf = async (file: File | undefined) => {
    if (!file) return;
    setErr(null);
    setBusy('pdf');
    try {
      const buf = await file.arrayBuffer();
      const pt = await pdfText(buf.slice(0), 10);
      let all = pt.pages.join('\n\n').trim();
      if (!pt.hasText) {
        const canvases = await pdfCanvases(buf, 3);
        const parts: string[] = [];
        for (const c of canvases) parts.push(await readCanvas(c, (d, n) => setProgress(t('ocr.progress', { done: d, total: n }))));
        all = parts.join('\n\n').trim();
      }
      if (!all) setErr(t('add.ocr_none'));
      else {
        setText(all);
        setStage('check');
      }
    } catch (e) {
      const name = (e as { name?: string })?.name ?? '';
      setErr(/password/i.test(name) || /password/i.test((e as Error)?.message ?? '') ? t('paper.pdf_locked') : errorText(e, t));
    } finally {
      setBusy(null);
      setProgress(null);
      if (pdfRef.current) pdfRef.current.value = '';
    }
  };

  const explain = async (asLang: Lang = answerLang) => {
    setErr(null);
    setOfflineHits(null);
    setBusy('explain');
    try {
      const r = await call<ExplainResponse>('/api/ai/explain', { method: 'POST', body: { text: masked.text, receipt_date: received, lang: asLang } });
      setAnswerLang(asLang);
      setAnswer(r);
      setStage('answer');
    } catch (e) {
      setErr(errorText(e, t));
      // Without the AI, the code rules still run here on the device, so a scam is still called out.
      if (e instanceof ApiError && e.status !== 400) {
        const hits = scamRuleHits(text, ORGS, looksLikeTextMessage(text));
        if (hits.length) setOfflineHits([...new Set(hits.map((h) => h.signal))]);
      }
    } finally {
      setBusy(null);
    }
  };

  const reset = () => {
    setStage('input');
    setText('');
    setAnswer(null);
    setErr(null);
    setOfflineHits(null);
  };

  if (stage === 'answer' && answer)
    return <Answer r={answer} map={masked.map} original={text} onReset={reset} answerLang={answerLang} onLang={(l) => explain(l)} busy={busy === 'explain'} err={err} />;

  if (stage === 'check') {
    const kinds = [...new Set(masked.map.map((m) => t(`mask.${m.kind}` as 'mask.CARD')))].join(', ');
    return (
      <>
        <PageHead title={t('paper.check_title')} intro={t('paper.check_help')} />
        <div className="sheet stack-lg">
          <div className="field">
            <label htmlFor="pt" className="visually-hidden">{t('paper.check_title')}</label>
            <textarea id="pt" className="textarea" rows={12} value={text} onChange={(e) => setText(e.target.value)} aria-invalid={tooLong} />
            {tooLong && <span className="err">{t('paper.too_long')}</span>}
          </div>
          <Notice kind={masked.map.length ? 'ok' : 'info'}>{masked.map.length ? t('paper.masked', { n: masked.map.length, kinds }) : t('paper.masked_none')}</Notice>
          <div className="grid-2">
            <div className="field">
              <label htmlFor="pr">{t('paper.received')}</label>
              <input id="pr" type="date" className="input" value={received} max={todayLocal()} onChange={(e) => setReceived(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="pl">{t('paper.answer_lang')}</label>
              <select id="pl" className="select" value={answerLang} onChange={(e) => setAnswerLang(e.target.value as Lang)}>
                {LANGS.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
              </select>
            </div>
          </div>
          {err && <Notice kind="danger" role="alert">{err}</Notice>}
          {offlineHits && (
            <section className="verdict" role="alert">
              <h2>{t('paper.scam')}</h2>
              <p>{t('paper.scam_offline')}</p>
              <ul className="list">{offlineHits.map((s) => <li key={s} style={{ padding: '4px 0' }}>{t(`signal.${s}` as 'signal.secrecy')}</li>)}</ul>
            </section>
          )}
          <Busy busy={busy === 'explain'} className="btn btn--primary btn--block" onClick={() => explain()} disabled={!text.trim() || tooLong || !received}>
            {busy === 'explain' ? t('paper.explaining') : t('paper.explain')}
          </Busy>
          <button className="linkbtn" onClick={reset}>{t('common.back')}</button>
        </div>
      </>
    );
  }

  return (
    <>
      <PageHead title={t('paper.title')} intro={t('paper.intro')} />
      <div className="stack-lg">
        <div className="sheet stack">
          <input ref={photoRef} type="file" accept="image/*" multiple hidden onChange={(e) => fromPhotos(e.target.files)} />
          <input ref={pdfRef} type="file" accept="application/pdf,.pdf" hidden onChange={(e) => fromPdf(e.target.files?.[0])} />
          {wasmSupported() ? (
            <div className="row">
              <Busy busy={busy === 'photo'} className="btn btn--primary" onClick={() => photoRef.current?.click()} disabled={!!busy}>{t('paper.photo')}</Busy>
              <Busy busy={busy === 'pdf'} className="btn" onClick={() => pdfRef.current?.click()} disabled={!!busy}>{t('paper.pdf')}</Busy>
            </div>
          ) : (
            <Notice kind="warn">{t('add.no_wasm')}</Notice>
          )}
          <p className="help">{t('paper.pages')} {t('add.photo_help')}</p>
          {progress && <p className="help" aria-live="polite">{progress}</p>}
        </div>
        <div className="sheet stack">
          <div className="field">
            <label htmlFor="pp">{t('paper.paste')}</label>
            <textarea id="pp" className="textarea" rows={6} placeholder={t('paper.paste_ph')} value={text} onChange={(e) => setText(e.target.value)} />
          </div>
          <button className="btn" onClick={() => setStage('check')} disabled={!text.trim()}>{t('common.done')}</button>
          <div className="row">
            <span className="help">{t('paper.sample')}:</span>
            {SAMPLES.map((s) => (
              <button key={s.label} className="linkbtn" onClick={() => { setText(s.text); setStage('check'); }}>{t(s.label)}</button>
            ))}
          </div>
        </div>
        {err && <Notice kind="danger" role="alert">{err}</Notice>}
      </div>
    </>
  );
}

function Answer({ r, map, original, onReset, answerLang, onLang, busy, err }: {
  r: ExplainResponse; map: ReturnType<typeof maskText>['map']; original: string; onReset: () => void;
  answerLang: Lang; onLang: (l: Lang) => void; busy: boolean; err: string | null;
}) {
  const { t, lang } = useI18n();
  const [toast, setToast] = useState<string | null>(null);
  const a = r.answer;
  const cur = a.currency ? (CURRENCY_ALIASES[a.currency.toUpperCase()] ?? a.currency.toUpperCase()) : 'USD';
  const minor = a.amount_due === null || !isCurrency(cur) ? null : toMinor(a.amount_due, cur);
  // An unknown currency shows the number as written rather than a wrong conversion.
  const amountText = a.amount_due === null ? '' : minor !== null ? money(minor, cur, lang) : `${a.currency ?? ''} ${a.amount_due.toLocaleString(lang)}`.trim();
  const show = (s: string) => unmask(s, map);
  const basis = r.act_by;
  let basisText = '';
  if (basis.basis === 'fixed') basisText = t('paper.basis_fixed');
  else if (basis.basis === 'from_receipt') basisText = t(basis.business_days ? 'paper.basis_receipt_bd' : 'paper.basis_receipt', { days: basis.days ?? 0, from: basis.from_date ? dateLong(basis.from_date, lang) : '' });
  else if (basis.basis === 'from_document_date') basisText = t(basis.business_days ? 'paper.basis_doc_bd' : 'paper.basis_doc', { days: basis.days ?? 0, from: basis.from_date ? dateLong(basis.from_date, lang) : '' });

  return (
    <>
      <PageHead title={t(`kind.${a.kind}` as 'kind.other')}>
        {a.sender_as_written && <p>{t('paper.from', { sender: show(a.sender_as_written) })}</p>}
      </PageHead>
      <div className="stack-lg">
        <div className="row answer-tools">
          <label htmlFor="al" className="label">{t('paper.answer_lang')}</label>
          <select id="al" className="select" style={{ width: 'auto' }} value={answerLang} disabled={busy} onChange={(e) => onLang(e.target.value as Lang)}>
            {LANGS.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
          </select>
          {busy && <span className="help" aria-live="polite">{t('paper.explaining')}</span>}
          <button className="btn btn--small" style={{ marginLeft: 'auto' }} onClick={copy}>{t('paper.copy')}</button>
        </div>
        {err && <Notice kind="danger" role="alert">{err}</Notice>}
        {r.judgment === 'likely_scam' && (
          <section className="verdict" role="alert">
            <h2>{t('paper.scam')}</h2>
            <ul className="list">
              {r.signals.map((s) => <li key={s} style={{ padding: '4px 0' }}>{t(`signal.${s}` as 'signal.secrecy')}</li>)}
            </ul>
          </section>
        )}
        {r.judgment === 'unclear' && (
          <section className="verdict verdict--unclear" role="status">
            <h2>{t('paper.unclear')}</h2>
            <p>{t('paper.unclear_help')}</p>
          </section>
        )}
        <section className="sheet stack">
          <h2>{t('paper.what')}</h2>
          <p>{a.what_it_is ? show(a.what_it_is) : t('paper.what_removed')}</p>
          <div className="facts">
            <div className="fact">
              <span className="label">{t('paper.amount')}</span>
              {!r.amount_confirmed ? (
                <span className="err">{t('paper.amount_unconfirmed')}</span>
              ) : a.amount_due === null ? (
                <span>{t('paper.amount_none')}</span>
              ) : (
                <span className="figure-big">{amountText}</span>
              )}
            </div>
            <div className="fact">
              <span className="label">{t('paper.act_by')}</span>
              {r.judgment === 'likely_scam' ? (
                <span>{t('paper.act_none')}</span>
              ) : basis.date ? (
                <>
                  <span className="figure-big">{dateLong(basis.date, lang)}</span>
                  <span className="help">{basisText}</span>
                </>
              ) : basis.basis === 'unconfirmed' && a.act_by ? (
                <span className="err">{t('paper.act_unconfirmed')}</span>
              ) : (
                <span>{t('paper.act_none')}</span>
              )}
            </div>
          </div>
        </section>
        {a.next_steps.length > 0 && (
          <section className="sheet stack">
            <h2>{t('paper.steps')}</h2>
            <ol className="steps">{a.next_steps.map((s, i) => <li key={i}>{show(s)}</li>)}</ol>
          </section>
        )}
        {r.routes.length > 0 && (
          <section className="sheet stack">
            <h2>{t('paper.routes')}</h2>
            <ul className="list">
              {r.routes.map((x, i) => (
                <li key={i} style={{ padding: 'var(--space-xs) 0' }}>
                  <p>{x.text}</p>
                  <a href={x.source_url} target="_blank" rel="noopener noreferrer" className="small">{new URL(x.source_url).host}</a>
                </li>
              ))}
            </ul>
          </section>
        )}
        <details className="sheet sheet--flat">
          <summary className="label" style={{ cursor: 'pointer', minHeight: 44, display: 'flex', alignItems: 'center' }}>{t('paper.show_text')}</summary>
          <pre className="ocr">{original}</pre>
        </details>
        <p className="help">{t('paper.disclaimer')}</p>
        <button className="btn" onClick={onReset}>{t('paper.start_over')}</button>
      </div>
      <Toast text={toast} onDone={() => setToast(null)} />
    </>
  );

  async function copy() {
    const when = r.judgment !== 'likely_scam' && basis.date ? `${t('paper.act_by')}: ${dateLong(basis.date, lang)}` : '';
    const lines = [t(`kind.${a.kind}` as 'kind.other'), a.what_it_is ? show(a.what_it_is) : '', amountText && r.amount_confirmed ? `${t('paper.amount')}: ${amountText}` : '', when, ...a.next_steps.map((s, i) => `${i + 1}. ${show(s)}`)].filter(Boolean);
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setToast(t('common.copied'));
    } catch {
      setToast(t('common.copy_failed'));
    }
  }
}
