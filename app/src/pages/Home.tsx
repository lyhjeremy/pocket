import { useI18n } from '../i18n';
import { HeroArt, ToolGlyph } from './HeroArt';

export function Home() {
  const { t } = useI18n();
  return (
    <>
      <div className="home-top">
        <section className="home-hero">
          <h1>{t('app.tagline')}</h1>
          <p>{t('home.lead')}</p>
        </section>
        <HeroArt />
      </div>
      <div className="tools">
        <a className="tool tool--trips" href="#/trips">
          <ToolGlyph kind="trips" />
          <h2>{t('nav.trips')}</h2>
          <p>{t('trips.intro')}</p>
          <span className="tool-go">{t('trips.new')}</span>
        </a>
        <a className="tool tool--subs" href="#/subs">
          <ToolGlyph kind="subs" />
          <h2>{t('nav.subs')}</h2>
          <p>{t('subs.intro')}</p>
          <span className="tool-go">{t('subs.drop')}</span>
        </a>
        <a className="tool tool--paper" href="#/paper">
          <ToolGlyph kind="paper" />
          <h2>{t('nav.paper')}</h2>
          <p>{t('paper.intro')}</p>
          <span className="tool-go">{t('paper.paste')}</span>
        </a>
      </div>
      <ul className="promises">
        <li><strong>{t('home.p1_t')}</strong><span>{t('home.p1')}</span></li>
        <li><strong>{t('home.p2_t')}</strong><span>{t('home.p2')}</span></li>
        <li><strong>{t('home.p3_t')}</strong><span>{t('home.p3')}</span></li>
      </ul>
    </>
  );
}
