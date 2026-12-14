import { useState } from 'react';
import { CURRENCY_CODES, minorToDecimal, randomId, LIMITS } from '@pocket/shared';
import type { TripData } from '../lib/api';
import { useI18n } from '../i18n';
import { call, ApiError } from '../lib/api';
import { getMe, forgetTrip, rememberTrip } from '../lib/store';
import { go } from '../lib/router';
import { PageHead, Busy, Notice, CopyField, errorText } from '../ui/bits';
import type { TripState } from './useTrip';

export function TripMenu({ st }: { st: TripState }) {
  const { t } = useI18n();
  const d = st.data!;
  const me = getMe(d.trip.id);
  const [name, setName] = useState(d.trip.name);
  const [place, setPlace] = useState(d.trip.place);
  const [def, setDef] = useState(d.trip.default_currency);
  const [people, setPeople] = useState(() => d.members.map((m) => ({ id: m.id, name: m.name, aliases: m.aliases.join(', ') })));
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'danger'; text: string } | null>(null);
  const [links, setLinks] = useState<{ edit: string; view: string } | null>(null);
  const [confirm, setConfirm] = useState('');
  const base = `${location.origin}${location.pathname}`;

  const run = async (k: string, f: () => Promise<void>) => {
    setBusy(k);
    setMsg(null);
    try {
      await f();
    } catch (e) {
      setMsg({ kind: 'danger', text: e instanceof ApiError && e.code === 'member_in_use' ? t('menu.member_in_use', { name: e.message }) : errorText(e, t) });
    } finally {
      setBusy(null);
    }
  };

  // Trip details as the menu loaded them, to tell a real clash from someone adding a cost meanwhile.
  const [loaded] = useState(() => detailsOf(d));
  const saveDetails = () =>
    run('save', async () => {
      const body = (version: number) => ({
        name: name.trim(),
        place: place.trim(),
        default_currency: def,
        members: people
          .filter((p) => p.name.trim())
          .map((p) => ({ id: p.id, name: p.name.trim(), aliases: p.aliases.split(/[,，、]/).map((s) => s.trim()).filter(Boolean).slice(0, 5) })),
        version,
      });
      try {
        await call(`/api/trips/${d.trip.id}`, { method: 'PATCH', key: st.key, body: body(d.trip.version) });
      } catch (e) {
        // Every new cost moves the trip's version. If only costs changed, the details are still safe to save.
        if (!(e instanceof ApiError) || e.status !== 409) throw e;
        const fresh = await call<TripData>(`/api/trips/${d.trip.id}`, { key: st.key });
        if (detailsOf(fresh) !== loaded) throw e;
        await call(`/api/trips/${d.trip.id}`, { method: 'PATCH', key: st.key, body: body(fresh.trip.version) });
      }
      await st.reload();
      setMsg({ kind: 'ok', text: t('review.saved') });
    });

  const rotate = () =>
    run('rotate', async () => {
      const r = await call<{ edit_key: string; view_key: string }>(`/api/trips/${d.trip.id}/keys`, { method: 'POST', key: st.key });
      rememberTrip({ id: d.trip.id, key: r.edit_key, kind: 'edit', name: d.trip.name });
      sessionStorage.setItem(`pocket.view.${d.trip.id}`, r.view_key);
      setLinks({ edit: `${base}#t=${d.trip.id}.${r.edit_key}`, view: `${base}#v=${d.trip.id}.${r.view_key}` });
    });

  const exportCsv = () => {
    // Columns as the spec lists them, then one share column per person in the settle currency.
    const cols = ['date', 'kind', 'description', 'payer', 'amount', 'currency', 'rate', 'rate_date', 'rate_source', 'settle_amount', 'settle_currency', ...d.members.map((m) => m.name)];
    const name = (id: string) => d.members.find((m) => m.id === id)?.name ?? id;
    const rows = d.expenses
      .filter((e) => !e.deleted_at)
      .map((e) => [
        e.date,
        e.kind,
        e.description,
        name(e.payer_id),
        minorToDecimal(e.amount_minor, e.currency),
        e.currency,
        e.rate,
        e.rate_date,
        e.rate_source,
        minorToDecimal(e.settle_minor, d.trip.settle_currency),
        d.trip.settle_currency,
        ...d.members.map((m) => minorToDecimal(e.shares_minor.find((s) => s.member_id === m.id)?.settle_minor ?? 0, d.trip.settle_currency)),
      ]);
    const csv = '﻿' + [cols, ...rows].map((r) => r.map((v) => csvCell(String(v))).join(',')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = `${d.trip.name.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'trip'}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  const del = () =>
    run('delete', async () => {
      await call(`/api/trips/${d.trip.id}`, { method: 'DELETE', key: st.key, body: { confirm_name: confirm } });
      forgetTrip(d.trip.id);
      go('#/trips', true);
    });

  return (
    <>
      <PageHead title={t('menu.title')} back={{ href: `#/trips/${d.trip.id}`, label: d.trip.name }} />
      {msg && <div style={{ marginBottom: 'var(--space-md)' }}><Notice kind={msg.kind} role={msg.kind === 'danger' ? 'alert' : 'status'}>{msg.text}</Notice></div>}

      {st.canEdit && (
        <section className="sheet stack-lg" aria-labelledby="m-details">
          <h2 id="m-details" className="visually-hidden">{t('menu.rename')}</h2>
          <div className="field">
            <label htmlFor="mn">{t('menu.rename')}</label>
            <input id="mn" className="input" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="grid-2">
            <div className="field">
              <label htmlFor="mp">{t('menu.place')}</label>
              <input id="mp" className="input" value={place} maxLength={40} onChange={(e) => setPlace(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="md">{t('menu.default')}</label>
              <select id="md" className="select" value={def} onChange={(e) => setDef(e.target.value)}>
                {CURRENCY_CODES.map((c) => <option key={c}>{c}</option>)}
              </select>
            </div>
          </div>
          <fieldset className="stack" style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className="label">{t('menu.members')}</legend>
            {people.map((p, i) => {
              const set = (patch: Partial<typeof p>) => setPeople(people.map((x, j) => (j === i ? { ...x, ...patch } : x)));
              return (
                <div className="person-edit" key={p.id}>
                  <div className="grid-2">
                    <div className="field">
                      <label htmlFor={`pn-${p.id}`}>{t('menu.person_name')}</label>
                      <input id={`pn-${p.id}`} className="input" value={p.name} maxLength={LIMITS.memberName} onChange={(e) => set({ name: e.target.value })} />
                    </div>
                    <div className="field">
                      <label htmlFor={`al-${p.id}`}>{t('menu.aliases')}</label>
                      <input id={`al-${p.id}`} className="input" value={p.aliases} placeholder={t('menu.aliases_ph')} onChange={(e) => set({ aliases: e.target.value })} />
                    </div>
                  </div>
                  {people.length > 2 && (
                    <button type="button" className="linkbtn" onClick={() => setPeople(people.filter((_, j) => j !== i))}>{t('menu.remove_person', { name: p.name || '?' })}</button>
                  )}
                </div>
              );
            })}
            {people.length < LIMITS.members && (
              <button type="button" className="btn btn--small" onClick={() => setPeople([...people, { id: randomId(8), name: '', aliases: '' }])}>{t('menu.add_person')}</button>
            )}
          </fieldset>
          <Busy busy={busy === 'save'} className="btn btn--primary" onClick={saveDetails} disabled={!name.trim()}>{t('common.save')}</Busy>
        </section>
      )}

      <section className="sheet stack" aria-labelledby="m-me">
        <h2 id="m-me">{me ? t('menu.me', { name: d.members.find((m) => m.id === me)?.name ?? '?' }) : t('who.title')}</h2>
        <a className="linkbtn" href={`#/trips/${d.trip.id}/who`}>{t('menu.change_me')}</a>
      </section>

      {st.canEdit && (
        <section className="sheet stack" aria-labelledby="m-links">
          <h2 id="m-links">{t('menu.links')}</h2>
          {links ? (
            <>
              <CopyField id="nl-edit" label={t('share.edit')} help={t('share.edit_help')} value={links.edit} />
              <CopyField id="nl-view" label={t('share.view')} help={t('share.view_help')} value={links.view} />
            </>
          ) : (
            <>
              <a className="linkbtn" href={`#/trips/${d.trip.id}/share`}>{t('common.share')}</a>
              <p className="help">{t('menu.new_links_help')}</p>
              <Busy busy={busy === 'rotate'} className="btn" onClick={rotate}>{t('menu.new_links')}</Busy>
            </>
          )}
        </section>
      )}

      <section className="sheet stack" aria-label={t('menu.export')}>
        <div className="row">
          <button className="btn" onClick={exportCsv}>{t('menu.export')}</button>
          <a className="btn" href={`#/trips/${d.trip.id}/deleted`}>{t('menu.deleted')}</a>
        </div>
        <div>
          <button className="linkbtn" onClick={() => { forgetTrip(d.trip.id); go('#/trips', true); }}>{t('menu.forget')}</button>
          <p className="help">{t('menu.forget_help')}</p>
        </div>
      </section>

      {st.canEdit && (
        <section className="sheet stack" aria-labelledby="m-del">
          <h2 id="m-del">{t('menu.delete')}</h2>
          <p className="help">{t('menu.delete_help')}</p>
          <div className="field">
            <label htmlFor="mdc">{t('menu.delete_type')}</label>
            <input id="mdc" className="input" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" />
          </div>
          <Busy busy={busy === 'delete'} className="btn btn--danger" onClick={del} disabled={confirm.trim() !== d.trip.name}>{t('menu.delete')}</Busy>
        </section>
      )}
    </>
  );
}

function detailsOf(x: TripData): string {
  return JSON.stringify([x.trip.name, x.trip.place, x.trip.default_currency, x.members.map((m) => [m.id, m.name, m.aliases])]);
}

/** Quotes a CSV cell and stops spreadsheet apps from running text that starts with = + - @ as a formula. */
export function csvCell(v: string): string {
  const safe = /^[=+@\t\r]/.test(v) || (/^-/.test(v) && !/^-\d+(\.\d+)?$/.test(v)) ? `'${v}` : v;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
