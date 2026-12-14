import { useI18n } from '../i18n';

export function Home() {
  const { t } = useI18n();
  return (
    <>
      <section className="home-hero">
        <h1>{t('app.tagline')}</h1>
        <p>{t('home.lead')}</p>
      </section>
      <div className="tools">
        <a className="tool tool--trips" href="#/trips">
          <h2>{t('nav.trips')}</h2>
          <p>{t('trips.intro')}</p>
          <span className="tool-go">{t('trips.new')}</span>
        </a>
        <a className="tool tool--subs" href="#/subs">
          <h2>{t('nav.subs')}</h2>
          <p>{t('subs.intro')}</p>
          <span className="tool-go">{t('subs.drop')}</span>
        </a>
        <a className="tool tool--paper" href="#/paper">
          <h2>{t('nav.paper')}</h2>
          <p>{t('paper.intro')}</p>
          <span className="tool-go">{t('paper.paste')}</span>
        </a>
      </div>
    </>
  );
}
