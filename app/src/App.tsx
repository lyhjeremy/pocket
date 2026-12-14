import { useEffect, lazy, Suspense } from 'react';
import { parseTripHash } from '@pocket/shared';
import type { Lang } from '@pocket/shared';
import { useI18n, LANGS } from './i18n';
import { useHash, go } from './lib/router';
import { rememberTrip } from './lib/store';
import { Logo, Skeleton } from './ui/bits';
import { Home } from './pages/Home';
import { TripsHome } from './trips/TripsHome';
import { NewTrip } from './trips/NewTrip';
import { TripRoutes } from './trips/TripRoutes';
import { Info } from './pages/Info';

const Subs = lazy(() => import('./subs/Subs'));
const Paper = lazy(() => import('./paper/Paper'));

function section(hash: string): 'trips' | 'subs' | 'paper' | null {
  if (hash.startsWith('#/trips')) return 'trips';
  if (hash.startsWith('#/subs')) return 'subs';
  if (hash.startsWith('#/paper')) return 'paper';
  return null;
}

export function App() {
  const hash = useHash();
  const { t, lang, setLang } = useI18n();

  // A shared link "#t={id}.{key}" is saved on this device, then replaced so the key leaves the address bar.
  useEffect(() => {
    const p = parseTripHash(hash);
    if (p) {
      rememberTrip({ id: p.id, key: p.key, kind: p.kind, name: '' });
      go(`#/trips/${p.id}`, true);
    }
  }, [hash]);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [hash.split('?')[0]]);

  const cur = section(hash);
  const tabs = (
    <>
      <a className="tab" href="#/trips" aria-current={cur === 'trips' ? 'page' : undefined}>{t('nav.trips')}</a>
      <a className="tab" href="#/subs" aria-current={cur === 'subs' ? 'page' : undefined}>{t('nav.subs')}</a>
      <a className="tab" href="#/paper" aria-current={cur === 'paper' ? 'page' : undefined}>{t('nav.paper')}</a>
    </>
  );

  let page: React.ReactNode;
  let wide = false;
  const path = hash.replace(/^#/, '').split('?')[0];
  if (path === '/' || path === '') {
    wide = true;
    page = <Home />;
  }
  else if (path === '/trips') page = <TripsHome />;
  else if (path === '/trips/new') page = <NewTrip />;
  else if (/^\/trips\/[a-z2-7]{16}/.test(path)) page = <TripRoutes path={path} />;
  else if (path === '/subs') {
    wide = true;
    page = <Subs />;
  } else if (path === '/paper') page = <Paper />;
  else if (path === '/privacy' || path === '/terms' || path === '/about') page = <Info which={path.slice(1) as 'privacy' | 'terms' | 'about'} />;
  else if (parseTripHash(hash)) page = <Skeleton />;
  else page = <Home />;

  return (
    <>
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>{t('common.skip')}</a>
      <header className="bar">
        <div className="bar-sheet">
          <div className="bar-inner">
            <a className="wordmark" href="#/">
              <Logo />
              {t('app.name')}
            </a>
            <nav className="tabs" aria-label={t('nav.main')}>{tabs}</nav>
            <select className="lang" aria-label={t('lang.label')} value={lang} onChange={(e) => setLang(e.target.value as Lang)}>
              {LANGS.map((l) => (
                <option key={l.code} value={l.code}>{l.label}</option>
              ))}
            </select>
          </div>
        </div>
      </header>
      <main id="main" tabIndex={-1} className={wide ? 'wide' : undefined}>
        <Suspense fallback={<Skeleton />}>{page}</Suspense>
      </main>
      <footer className="foot">
        <span>{t('footer.line')}</span>
        <a href="#/about">{t('common.about')}</a>
        <a href={`${import.meta.env.BASE_URL}overview/`}>{t('footer.writeup')}</a>
        <a href="#/privacy">{t('common.privacy')}</a>
        <a href="#/terms">{t('common.terms')}</a>
      </footer>
      <nav className="bottom-tabs" aria-label={t('nav.main')}>{tabs}</nav>
    </>
  );
}
