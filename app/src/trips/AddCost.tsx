import { useRef, useState } from 'react';
import { LIMITS, cleanDraft } from '@pocket/shared';

// The Worker gives up on the model after 20 seconds; the page waits a little longer than that.
const AI_TIMEOUT = 25000;
import { useI18n } from '../i18n';
import { call, type DraftResponse } from '../lib/api';
import { getMe } from '../lib/store';
import { go } from '../lib/router';
import { todayLocal } from '../lib/format';
import { readImage, wasmSupported } from '../lib/ocr';
import { PageHead, Busy, Notice, errorText } from '../ui/bits';
import { ExpenseForm } from './ExpenseForm';
import type { TripState } from './useTrip';

type How = 'sentence' | 'photo' | 'form';

export function AddCost({ st }: { st: TripState }) {
  const { t, lang } = useI18n();
  const d = st.data!;
  const [how, setHow] = useState<How>('sentence');
  const [sentence, setSentence] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [draft, setDraft] = useState<DraftResponse['draft'] | null>(null);
  const [source, setSource] = useState<'sentence' | 'receipt' | 'form'>('form');
  const [ocr, setOcr] = useState<{ stage: 'loading' | 'reading' | 'done'; done?: number; total?: number; text?: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const me = getMe(d.trip.id);
  const back = { href: `#/trips/${d.trip.id}`, label: d.trip.name };

  const done = () => {
    st.reload();
    go(`#/trips/${d.trip.id}`);
  };

  if (draft || how === 'form') {
    return (
      <>
        <PageHead title={t('review.title')} back={back} />
        {ocr?.text && (
          <details className="sheet sheet--flat" style={{ marginBottom: 'var(--space-md)' }}>
            <summary className="label" style={{ cursor: 'pointer', minHeight: 44, display: 'flex', alignItems: 'center' }}>{t('add.ocr_text')}</summary>
            <pre className="ocr">{ocr.text}</pre>
          </details>
        )}
        <ExpenseForm data={d} tripKey={st.key!} draft={draft} source={draft ? source : 'form'} onSaved={done} />
        <p style={{ marginTop: 'var(--space-md)' }}>
          <button className="linkbtn" onClick={() => { setDraft(null); setHow('sentence'); setOcr(null); }}>{t('common.back')}</button>
        </p>
      </>
    );
  }

  const readSentence = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sentence.trim()) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await call<DraftResponse>('/api/ai/parse-expense', { method: 'POST', key: st.key, body: { trip_id: d.trip.id, sentence: sentence.trim(), me, today: todayLocal(), lang }, signal: AbortSignal.timeout(AI_TIMEOUT) });
      setSource('sentence');
      setDraft(cleanDraft(r.draft, d.members.map((m) => m.id), todayLocal()));
    } catch (x) {
      setErr(errorText(x, t));
    } finally {
      setBusy(false);
    }
  };

  const onPhoto = async (f: File | undefined) => {
    if (!f) return;
    setErr(null);
    setOcr({ stage: 'loading' });
    try {
      const text = await readImage(f, (done, total) => setOcr({ stage: 'reading', done, total }));
      if (!text.trim()) {
        setOcr(null);
        setErr(t('add.ocr_none'));
        return;
      }
      setOcr({ stage: 'done', text });
      setBusy(true);
      const r = await call<DraftResponse>('/api/ai/parse-receipt', { method: 'POST', key: st.key, body: { trip_id: d.trip.id, text: text.slice(0, LIMITS.ocrText), me, today: todayLocal(), lang }, signal: AbortSignal.timeout(AI_TIMEOUT) });
      setSource('receipt');
      setDraft(cleanDraft(r.draft, d.members.map((m) => m.id), todayLocal()));
    } catch (x) {
      setErr(errorText(x, t));
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  return (
    <>
      <PageHead title={t('add.title')} back={back} />
      <div className="pills" role="tablist" aria-label={t('add.title')} style={{ marginBottom: 'var(--space-md)' }}>
        {(['sentence', 'photo', 'form'] as How[]).map((h) => (
          <button key={h} role="tab" className="pill" aria-selected={how === h} onClick={() => { setHow(h); setErr(null); }}>
            {t(h === 'sentence' ? 'add.sentence' : h === 'photo' ? 'add.photo' : 'add.form')}
          </button>
        ))}
      </div>
      {how === 'sentence' && (
        <form className="sheet stack" onSubmit={readSentence}>
          <div className="field">
            <label htmlFor="sent">{t('add.sentence')}</label>
            <textarea id="sent" className="textarea" rows={3} maxLength={LIMITS.sentence} placeholder={t('add.sentence_ph')} value={sentence} onChange={(e) => setSentence(e.target.value)} />
          </div>
          {err && <Notice kind="danger" role="alert">{err}</Notice>}
          <Busy busy={busy} type="submit" className="btn btn--primary btn--block" disabled={!sentence.trim()}>
            {busy ? t('add.reading') : t('add.read')}
          </Busy>
          <button type="button" className="linkbtn" onClick={() => setHow('form')}>{t('add.form')}</button>
        </form>
      )}
      {how === 'photo' && (
        <div className="sheet stack">
          {!wasmSupported() ? (
            <Notice kind="warn">{t('add.no_wasm')}</Notice>
          ) : (
            <>
              <p className="help">{t('add.photo_help')}</p>
              <input ref={fileRef} id="photo" type="file" accept="image/*" hidden onChange={(e) => onPhoto(e.target.files?.[0])} />
              <button type="button" className="btn btn--primary btn--block" disabled={(!!ocr && ocr.stage !== 'done') || busy} onClick={() => fileRef.current?.click()}>{t('add.photo')}</button>
              {ocr && ocr.stage !== 'done' && (
                <div className="stack" aria-live="polite">
                  <span className="help">{ocr.stage === 'loading' ? t('add.ocr_loading') : t('ocr.progress', { done: ocr.done ?? 0, total: ocr.total ?? 0 })}</span>
                  <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={ocr.total ?? 1} aria-valuenow={ocr.done ?? 0}>
                    <i style={{ transform: `scaleX(${ocr.total ? (ocr.done ?? 0) / ocr.total : 0.05})` }} />
                  </div>
                </div>
              )}
              {busy && <p className="help" aria-live="polite">{t('add.reading')}</p>}
            </>
          )}
          {err && <Notice kind="danger" role="alert">{err}</Notice>}
        </div>
      )}
    </>
  );
}
