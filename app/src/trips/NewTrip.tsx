import { useState } from 'react';
import { CURRENCY_CODES, randomId, LIMITS } from '@pocket/shared';
import { useI18n } from '../i18n';
import { call } from '../lib/api';
import { rememberTrip } from '../lib/store';
import { go } from '../lib/router';
import { PageHead, Busy, Notice, errorText } from '../ui/bits';

const PLACE_CURRENCY: [RegExp, string][] = [
  [/tokyo|osaka|kyoto|japan|日本|東京|东京|大阪|京都|sapporo|okinawa/i, 'JPY'],
  [/hong kong|香港|kowloon|九龍|九龙/i, 'HKD'],
  [/taipei|taiwan|台北|台灣|台湾|kaohsiung|高雄|台中/i, 'TWD'],
  [/shanghai|beijing|china|上海|北京|中國|中国|shenzhen|深圳|guangzhou|廣州|广州|chengdu|成都/i, 'CNY'],
  [/seoul|korea|首爾|首尔|busan|韓國|韩国/i, 'KRW'],
  [/bangkok|thailand|曼谷|泰國|泰国|phuket|chiang mai/i, 'THB'],
  [/singapore|新加坡/i, 'SGD'],
  [/london|uk|england|scotland|倫敦|伦敦|英國|英国/i, 'GBP'],
  [/paris|france|rome|italy|madrid|spain|berlin|germany|amsterdam|lisbon|vienna|巴黎|羅馬|罗马|歐洲|欧洲/i, 'EUR'],
  [/vancouver|toronto|canada|溫哥華|温哥华|多倫多|多伦多/i, 'CAD'],
  [/sydney|melbourne|australia|悉尼|雪梨|墨爾本|墨尔本/i, 'AUD'],
  [/macau|macao|澳門|澳门/i, 'MOP'],
  [/mexico|cancun|墨西哥/i, 'MXN'],
];

export function guessCurrency(place: string): string | null {
  for (const [re, c] of PLACE_CURRENCY) if (re.test(place)) return c;
  return null;
}

export function NewTrip() {
  const { t } = useI18n();
  const [name, setName] = useState('');
  const [place, setPlace] = useState('');
  const [members, setMembers] = useState<{ id: string; name: string }[]>([
    { id: randomId(8), name: '' },
    { id: randomId(8), name: '' },
  ]);
  const [settle, setSettle] = useState('USD');
  const [def, setDef] = useState('USD');
  const [defTouched, setDefTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [tried, setTried] = useState(false);

  const named = members.filter((m) => m.name.trim());
  const dupe = new Set(named.map((m) => m.name.trim().toLowerCase())).size !== named.length;
  const nameErr = tried && !name.trim() ? t('new.err_name') : null;
  const memErr = tried && named.length < 2 ? t('new.err_members') : dupe ? t('new.err_dupe') : null;

  const onPlace = (v: string) => {
    setPlace(v);
    const c = guessCurrency(v);
    if (c && !defTouched && CURRENCY_CODES.includes(c)) setDef(c);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!name.trim() || named.length < 2 || dupe) return;
    setBusy(true);
    setErr(null);
    try {
      const out = await call<{ id: string; edit_key: string; view_key: string }>('/api/trips', {
        method: 'POST',
        body: { name: name.trim(), place: place.trim(), settle_currency: settle, default_currency: def, members: named.map((m) => ({ id: m.id, name: m.name.trim(), aliases: [] })) },
      });
      rememberTrip({ id: out.id, key: out.edit_key, kind: 'edit', name: name.trim() });
      sessionStorage.setItem(`pocket.view.${out.id}`, out.view_key);
      go(`#/trips/${out.id}/share`);
    } catch (e2) {
      setErr(errorText(e2, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHead title={t('new.title')} back={{ href: '#/trips', label: t('nav.trips') }} />
      <form className="sheet stack-lg" onSubmit={submit} noValidate>
        <div className="field">
          <label htmlFor="tn">{t('new.name')}</label>
          <input id="tn" className="input" value={name} maxLength={LIMITS.nameLen} placeholder={t('new.name_ph')} onChange={(e) => setName(e.target.value)} aria-invalid={!!nameErr} aria-describedby={nameErr ? 'tn-err' : undefined} />
          {nameErr && <span id="tn-err" className="err">{nameErr}</span>}
        </div>
        <div className="field">
          <label htmlFor="tp">{t('new.place')}</label>
          <input id="tp" className="input" value={place} maxLength={LIMITS.nameLen} placeholder={t('new.place_ph')} onChange={(e) => onPlace(e.target.value)} aria-describedby="tp-help" />
          <span id="tp-help" className="help">{t('new.place_help')}</span>
        </div>
        <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend className="label">{t('new.members')}</legend>
          <div className="stack" style={{ gap: 'var(--space-xs)', marginTop: 'var(--space-2xs)' }}>
            {members.map((m, i) => (
              <div className="row" key={m.id} style={{ flexWrap: 'nowrap' }}>
                <input
                  className="input"
                  aria-label={`${t('new.member_ph')} ${i + 1}`}
                  placeholder={t('new.member_ph')}
                  value={m.name}
                  maxLength={LIMITS.memberName}
                  onChange={(e) => setMembers(members.map((x) => (x.id === m.id ? { ...x, name: e.target.value } : x)))}
                />
                {members.length > 2 && (
                  <button type="button" className="icon-btn" aria-label={t('new.remove_member', { name: m.name || String(i + 1) })} onClick={() => setMembers(members.filter((x) => x.id !== m.id))}>
                    <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 5l10 10M15 5 5 15" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
                  </button>
                )}
              </div>
            ))}
          </div>
          {members.length < LIMITS.members && (
            <button type="button" className="linkbtn" style={{ alignSelf: 'flex-start' }} onClick={() => setMembers([...members, { id: randomId(8), name: '' }])}>
              {t('new.add_member')}
            </button>
          )}
          {memErr && <span className="err" role="alert">{memErr}</span>}
        </fieldset>
        <div className="grid-2">
          <div className="field">
            <label htmlFor="ts">{t('new.settle')}</label>
            <select id="ts" className="select" value={settle} onChange={(e) => setSettle(e.target.value)} aria-describedby="ts-help">
              {CURRENCY_CODES.map((c) => <option key={c}>{c}</option>)}
            </select>
            <span id="ts-help" className="help">{t('new.settle_help')}</span>
          </div>
          <div className="field">
            <label htmlFor="td">{t('new.default')}</label>
            <select id="td" className="select" value={def} onChange={(e) => { setDef(e.target.value); setDefTouched(true); }}>
              {CURRENCY_CODES.map((c) => <option key={c}>{c}</option>)}
            </select>
          </div>
        </div>
        {err && <Notice kind="danger" role="alert">{err}</Notice>}
        <Busy busy={busy} className="btn btn--primary btn--block" type="submit">{t('new.create')}</Busy>
      </form>
    </>
  );
}
