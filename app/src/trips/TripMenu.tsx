import { useState } from 'react';
import { CURRENCY_CODES, minorToDecimal } from '@pocket/shared';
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
  const [aliases, setAliases] = useState<Record<string, string>>(Object.fromEntries(d.members.map((m) => [m.id, m.aliases.join(', ')])));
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

  const saveDetails = () =>
    run('save', async () => {
      await call(`/api/trips/${d.trip.id}`, {
        method: 'PATCH',
        key: st.key,
        body: {
          name: name.trim(),
          place: place.trim(),
          default_currency: def,
          members: d.members.map((m) => ({ id: m.id, name: m.name, aliases: (aliases[m.id] ?? '').split(/[,，、]/).map((s) => s.trim()).filter(Boolean).slice(0, 5) })),
          version: d.trip.version,
        },
      });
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
    const cols = ['date', 'description', 'paid_by', 'amount', 'currency', 'rate', 'rate_date', `amount_${d.trip.settle_currency}`, ...d.members.map((m) => `share_${m.name}`)];
    const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    const name = (id: string) => d.members.find((m) => m.id === id)?.name ?? id;
    const rows = d.expenses
      .filter((e) => !e.deleted_at)
      .map((e) => [
        e.date,
        e.description,
        name(e.payer_id),
        minorToDecimal(e.amount_minor, e.currency),
        e.currency,
        e.rate,
        e.rate_date,
        minorToDecimal(e.settle_minor, d.trip.settle_currency),
        ...d.members.map((m) => minorToDecimal(e.shares_minor.find((s) => s.member_id === m.id)?.settle_minor ?? 0, d.trip.settle_currency)),
      ]);
    const csv = '﻿' + [cols, ...rows].map((r) => r.map((v) => esc(String(v))).join(',')).join('\r\n');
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
            {d.members.map((m) => (
              <div className="field" key={m.id}>
                <label htmlFor={`al-${m.id}`}>{m.name}: {t('menu.aliases')}</label>
                <input id={`al-${m.id}`} className="input" value={aliases[m.id] ?? ''} placeholder={t('menu.aliases_ph')} onChange={(e) => setAliases({ ...aliases, [m.id]: e.target.value })} />
              </div>
            ))}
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
            <label htmlFor="mdc">{t('menu.rename')}</label>
            <input id="mdc" className="input" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" />
          </div>
          <Busy busy={busy === 'delete'} className="btn btn--danger" onClick={del} disabled={confirm.trim() !== d.trip.name}>{t('menu.delete')}</Busy>
        </section>
      )}
    </>
  );
}
