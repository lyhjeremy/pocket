import { useEffect, useMemo, useState } from 'react';
import { balances, type Transfer } from '@pocket/shared';
import { useI18n } from '../i18n';
import { go } from '../lib/router';
import { getMe, setMe } from '../lib/store';
import { money, dateShort, dateLong } from '../lib/format';
import { settleInWorker } from '../lib/settle';
import { call, type TripData, type Expense } from '../lib/api';
import { PageHead, Skeleton, Notice, CopyField, Busy, errorText, Toast } from '../ui/bits';
import { useTrip, type TripState } from './useTrip';
import { ExpenseForm } from './ExpenseForm';
import { AddCost } from './AddCost';
import { TripMenu } from './TripMenu';

export function TripRoutes({ path }: { path: string }) {
  const { t } = useI18n();
  const m = /^\/trips\/([a-z2-7]{16})(?:\/(.*))?$/.exec(path)!;
  const id = m[1];
  const sub = m[2] ?? '';
  const st = useTrip(id);
  const [, picked] = useState(0);

  if (st.loading && !st.data) return <Skeleton lines={4} />;
  if (!st.data) {
    return (
      <>
        <PageHead title={t('trips.title')} back={{ href: '#/trips', label: t('nav.trips') }} />
        <Notice kind="danger" role="alert">{st.error instanceof Error && st.error.message === 'no_key' ? t('trips.not_found') : errorText(st.error, t)}</Notice>
      </>
    );
  }
  const d = st.data;
  const me = getMe(id);
  const needsWho = !me || !d.members.some((x) => x.id === me);

  if (sub === 'share') return <Share st={st} />;
  if (sub === 'who' || (needsWho && st.canEdit && sub === '')) return <Who data={d} onPick={() => picked((n) => n + 1)} />;
  if (sub === 'add' && st.canEdit) return <AddCost st={st} />;
  if (sub.startsWith('e/')) return <Detail st={st} eid={sub.slice(2).replace(/\/edit$/, '')} editing={sub.endsWith('/edit')} />;
  if (sub === 'settle') return <Settle st={st} />;
  if (sub === 'menu') return <TripMenu st={st} />;
  if (sub === 'deleted') return <Deleted st={st} />;
  return <TripView st={st} />;
}

function useBalances(d: TripData) {
  return useMemo(() => {
    const ids = d.members.map((m) => m.id);
    return balances(ids, d.expenses);
  }, [d]);
}

function TripView({ st }: { st: TripState }) {
  const { t, lang } = useI18n();
  const d = st.data!;
  const bal = useBalances(d);
  const live = d.expenses.filter((e) => !e.deleted_at);
  const sum = [...bal.values()].reduce((a, b) => a + b, 0);
  const name = (id: string) => d.members.find((m) => m.id === id)?.name ?? '?';
  const anyForeign = live.some((e) => e.currency !== d.trip.settle_currency);
  const daysLeft = Math.round((Date.parse(d.trip.delete_on) - Date.now()) / 86400000);

  return (
    <>
      <PageHead title={d.trip.name} back={{ href: '#/trips', label: t('nav.trips') }}>
        {d.trip.place && <p>{d.trip.place}</p>}
      </PageHead>
      {st.changedByOther && (
        <Notice kind="ok" role="status">
          {t('trip.newer')} <button className="linkbtn" onClick={st.clearChanged}>{t('common.close')}</button>
        </Notice>
      )}
      {!st.canEdit && <Notice>{t('trip.read_only')}</Notice>}
      {daysLeft <= 30 && <Notice kind="warn">{t('trip.deleting', { date: dateLong(d.trip.delete_on.slice(0, 10), lang) })}</Notice>}

      <section className="ledger" aria-labelledby="bal-h" style={{ marginTop: 'var(--space-md)' }}>
        <div className="ledger-sheet">
          <h2 id="bal-h">{t('trip.balances')}</h2>
          {sum !== 0 && <Notice kind="danger" role="alert">{t('trip.sum_error')}</Notice>}
          {d.members.map((m) => {
            const v = bal.get(m.id) ?? 0;
            return (
              <div className="bal" key={m.id}>
                <span className="bal-name">
                  {m.name}{' '}
                  <small>{v > 0 ? t('trip.owed', { amount: '' }).trim() : v < 0 ? t('trip.owes', { amount: '' }).trim() : t('trip.even')}</small>
                </span>
                <span className={`bal-amt ${v > 0 ? 'pos' : v < 0 ? 'neg' : ''}`}>{v === 0 ? money(0, d.trip.settle_currency, lang) : money(Math.abs(v), d.trip.settle_currency, lang)}</span>
              </div>
            );
          })}
        </div>
      </section>

      <div className="row" style={{ marginBottom: 'var(--space-lg)' }}>
        {st.canEdit && <a className="btn btn--primary" href={`#/trips/${d.trip.id}/add`}>{t('trip.add')}</a>}
        <a className="btn" href={`#/trips/${d.trip.id}/settle`}>{t('trip.settle')}</a>
        <a className="btn" href={`#/trips/${d.trip.id}/menu`}>{t('trip.menu')}</a>
      </div>

      <section className="sheet" aria-label={t('trip.add')}>
        {live.length === 0 ? (
          <p>{t('trip.empty')}</p>
        ) : (
          <ul className="list">
            {live.map((e) => (
              <li key={e.id}>
                <a className="item" href={`#/trips/${d.trip.id}/e/${e.id}`}>
                  <span className="grow">
                    <span className="item-title">{e.description}</span>
                    <br />
                    <span className="item-sub">
                      {dateShort(e.date, lang)}, {e.kind === 'transfer' ? t('trip.transfer', { from: name(e.payer_id), to: name(e.split[0]?.member_id) }) : t('trip.paid_by', { name: name(e.payer_id) })}
                    </span>
                  </span>
                  <span className="item-amt">
                    {money(e.amount_minor, e.currency, lang)}
                    {e.currency !== d.trip.settle_currency && (
                      <>
                        <br />
                        <span className="item-sub">{money(e.settle_minor, d.trip.settle_currency, lang)}</span>
                      </>
                    )}
                  </span>
                </a>
              </li>
            ))}
          </ul>
        )}
      </section>
      {anyForeign && <p className="help" style={{ marginTop: 'var(--space-md)' }}>{t('trip.ecb_line')}</p>}
    </>
  );
}

function Share({ st }: { st: TripState }) {
  const { t } = useI18n();
  const d = st.data!;
  const base = `${location.origin}${location.pathname}`;
  const viewKey = sessionStorage.getItem(`pocket.view.${d.trip.id}`);
  return (
    <>
      <PageHead title={t('share.title', { name: d.trip.name })} back={{ href: `#/trips/${d.trip.id}`, label: d.trip.name }} />
      <div className="sheet stack-lg">
        {st.canEdit && st.key && <CopyField id="edit-link" label={t('share.edit')} help={t('share.edit_help')} value={`${base}#t=${d.trip.id}.${st.key}`} />}
        {viewKey && <CopyField id="view-link" label={t('share.view')} help={t('share.view_help')} value={`${base}#v=${d.trip.id}.${viewKey}`} />}
        {!viewKey && st.canEdit && <p className="help">{t('menu.new_links_help')}</p>}
        <a className="btn btn--primary btn--block" href={`#/trips/${d.trip.id}`}>{t('share.go')}</a>
      </div>
    </>
  );
}

function Who({ data, onPick }: { data: TripData; onPick: () => void }) {
  const { t } = useI18n();
  const me = getMe(data.trip.id);
  return (
    <>
      <PageHead title={t('who.title')} intro={t('who.help')} />
      <div className="choice-grid">
        {data.members.map((m) => (
          <button
            key={m.id}
            type="button"
            className="choice"
            aria-pressed={me === m.id}
            onClick={() => {
              setMe(data.trip.id, m.id);
              go(`#/trips/${data.trip.id}`, true);
              onPick();
            }}
          >
            <strong>{m.name}</strong>
          </button>
        ))}
      </div>
    </>
  );
}

function Detail({ st, eid, editing }: { st: TripState; eid: string; editing: boolean }) {
  const { t, lang } = useI18n();
  const d = st.data!;
  const e = d.expenses.find((x) => x.id === eid);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!e) return <Notice kind="danger">{t('trips.not_found')}</Notice>;
  const name = (id: string) => d.members.find((m) => m.id === id)?.name ?? '?';
  const back = { href: `#/trips/${d.trip.id}`, label: d.trip.name };

  if (editing && st.canEdit && st.key) {
    return (
      <>
        <PageHead title={t('common.edit')} back={{ href: `#/trips/${d.trip.id}/e/${e.id}`, label: e.description }} />
        <ExpenseForm data={d} tripKey={st.key} existing={e} source="form" onSaved={() => { st.reload(); go(`#/trips/${d.trip.id}`); }} />
      </>
    );
  }

  const del = async (restore: boolean) => {
    setBusy(true);
    setErr(null);
    try {
      await call(`/api/trips/${d.trip.id}/expenses/${e.id}${restore ? '/restore' : ''}`, { method: restore ? 'POST' : 'DELETE', key: st.key });
      await st.reload();
      if (!restore) go(`#/trips/${d.trip.id}`);
    } catch (x) {
      setErr(errorText(x, t));
    } finally {
      setBusy(false);
    }
  };

  const src = { sentence: 'detail.source_sentence', receipt: 'detail.source_receipt', form: 'detail.source_form', settle: 'detail.source_settle' } as const;
  return (
    <>
      <PageHead title={e.description} back={back}>
        <p className="figure-big">{money(e.amount_minor, e.currency, lang)}</p>
      </PageHead>
      {e.deleted_at && <Notice kind="warn">{t('detail.deleted')}</Notice>}
      <div className="sheet stack">
        <p>
          {e.kind === 'transfer' ? t('trip.transfer', { from: name(e.payer_id), to: name(e.split[0]?.member_id) }) : t('trip.paid_by', { name: name(e.payer_id) })}, {dateLong(e.date, lang)}
        </p>
        {e.currency !== d.trip.settle_currency && (
          <p className="help">
            {e.rate_source === 'ecb'
              ? t('review.rate_ecb', { date: dateLong(e.rate_date, lang), from: e.currency, to: d.trip.settle_currency, rate: Number(e.rate).toPrecision(6) })
              : `1 ${e.currency} = ${e.rate} ${d.trip.settle_currency}${e.rate_entered_by ? `. ${t('review.rate_by', { name: e.rate_entered_by })}` : ''}`}
          </p>
        )}
        <h2>{t('detail.split')}</h2>
        <ul className="list">
          {e.shares_minor.map((s) => (
            <li key={s.member_id} className="item" style={{ minHeight: 48 }}>
              <span className="grow">{name(s.member_id)}</span>
              <span className="item-amt">{money(s.settle_minor, d.trip.settle_currency, lang)}</span>
            </li>
          ))}
        </ul>
        <p className="help">{t(src[e.source as keyof typeof src] ?? 'detail.source_form')}</p>
        {err && <Notice kind="danger" role="alert">{err}</Notice>}
        {st.canEdit && (
          <div className="row">
            {!e.deleted_at && e.kind !== 'transfer' && <a className="btn" href={`#/trips/${d.trip.id}/e/${e.id}/edit`}>{t('common.edit')}</a>}
            {e.deleted_at ? (
              <Busy busy={busy} className="btn" onClick={() => del(true)}>{t('deleted.restore')}</Busy>
            ) : (
              <Busy busy={busy} className="btn" onClick={() => del(false)}>{t('common.delete')}</Busy>
            )}
          </div>
        )}
      </div>
    </>
  );
}

function Settle({ st }: { st: TripState }) {
  const { t, lang } = useI18n();
  const d = st.data!;
  const bal = useBalances(d);
  const [plan, setPlan] = useState<Transfer[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const name = (id: string) => d.members.find((m) => m.id === id)?.name ?? '?';
  const cur = d.trip.settle_currency;

  useEffect(() => {
    let live = true;
    setPlan(null);
    settleInWorker(bal, d.members.map((m) => m.id)).then((p) => live && setPlan(p));
    return () => {
      live = false;
    };
  }, [bal, d.members]);

  const markPaid = async (x: Transfer) => {
    const k = `${x.from}-${x.to}`;
    setBusy(k);
    setErr(null);
    try {
      await call(`/api/trips/${d.trip.id}/expenses`, {
        method: 'POST',
        key: st.key,
        body: {
          kind: 'transfer',
          date: new Date().toISOString().slice(0, 10),
          description: t('settle.pays', { from: name(x.from), to: name(x.to) }),
          payer_id: x.from,
          amount_minor: x.amount_minor,
          currency: cur,
          rate: '1',
          rate_date: new Date().toISOString().slice(0, 10),
          rate_source: 'same',
          settle_minor: x.amount_minor,
          split_mode: 'exact',
          split: [{ member_id: x.to, amount_minor: x.amount_minor }],
          shares_minor: [{ member_id: x.to, settle_minor: x.amount_minor }],
          source: 'settle',
        },
      });
      await st.reload();
    } catch (e) {
      setErr(errorText(e, t));
    } finally {
      setBusy(null);
    }
  };

  const summary = plan
    ? [t('settle.summary_head', { trip: d.trip.name }), ...plan.map((x) => `${t('settle.pays', { from: name(x.from), to: name(x.to) })}: ${money(x.amount_minor, cur, lang)}`)].join('\n')
    : '';

  return (
    <>
      <PageHead title={t('settle.title')} back={{ href: `#/trips/${d.trip.id}`, label: d.trip.name }} />
      {plan === null ? (
        <div className="sheet" aria-busy="true"><p className="help">{t('settle.computing')}</p></div>
      ) : plan.length === 0 ? (
        <div className="sheet sheet--pear"><h2>{t('settle.done')}</h2></div>
      ) : (
        <section className="ledger">
          <div className="ledger-sheet">
            <ul className="list">
              {plan.map((x) => (
                <li key={`${x.from}-${x.to}`} className="item">
                  <span className="grow">
                    <span className="item-title">{t('settle.pays', { from: name(x.from), to: name(x.to) })}</span>
                    <br />
                    <span className="bal-amt">{money(x.amount_minor, cur, lang)}</span>
                  </span>
                  {st.canEdit && (
                    <Busy busy={busy === `${x.from}-${x.to}`} className="btn btn--small" onClick={() => markPaid(x)}>{t('settle.mark')}</Busy>
                  )}
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}
      {plan && plan.length > 0 && (
        <div className="stack">
          <p className="help">{t('settle.fewest')}</p>
          {err && <Notice kind="danger" role="alert">{err}</Notice>}
          <button className="btn" onClick={async () => { await navigator.clipboard?.writeText(summary).catch(() => {}); setToast(t('common.copied')); }}>{t('settle.summary')}</button>
        </div>
      )}
      <Toast text={toast} onDone={() => setToast(null)} />
    </>
  );
}

function Deleted({ st }: { st: TripState }) {
  const { t, lang } = useI18n();
  const d = st.data!;
  const del = d.expenses.filter((e) => e.deleted_at);
  const [busy, setBusy] = useState<string | null>(null);
  const restore = async (e: Expense) => {
    setBusy(e.id);
    try {
      await call(`/api/trips/${d.trip.id}/expenses/${e.id}/restore`, { method: 'POST', key: st.key });
      await st.reload();
    } finally {
      setBusy(null);
    }
  };
  return (
    <>
      <PageHead title={t('deleted.title')} back={{ href: `#/trips/${d.trip.id}/menu`, label: t('menu.title') }} />
      <div className="sheet">
        {del.length === 0 ? (
          <p>{t('deleted.empty')}</p>
        ) : (
          <ul className="list">
            {del.map((e) => (
              <li key={e.id} className="item">
                <span className="grow">
                  <span className="item-title">{e.description}</span>
                  <br />
                  <span className="item-sub">
                    {money(e.amount_minor, e.currency, lang)}, {t('deleted.days', { n: Math.max(0, 30 - Math.floor((Date.now() - Date.parse(e.deleted_at!)) / 86400000)) })}
                  </span>
                </span>
                {st.canEdit && <Busy busy={busy === e.id} className="btn btn--small" onClick={() => restore(e)}>{t('deleted.restore')}</Busy>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
