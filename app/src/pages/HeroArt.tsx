import { useI18n } from '../i18n';

/** The home page's still life: one piece of paper from each tool, drawn with the app's own output. Decorative. */
export function HeroArt() {
  const { t } = useI18n();
  return (
    <div className="still" aria-hidden="true">
      <div className="still-receipt">
        <div className="still-receipt-sheet">
          <p className="still-cap">{t('home.art_trip')}</p>
          <ul>
            <li><span>Amy</span><b className="pos">+55.12</b></li>
            <li><span>Ben</span><b className="pos">+4.99</b></li>
            <li><span>Chloe</span><b className="neg">&minus;20.96</b></li>
            <li><span>Jamie</span><b className="neg">&minus;39.15</b></li>
          </ul>
          <p className="still-foot">{t('home.art_settle')}</p>
        </div>
      </div>
      <div className="still-statement">
        <p className="still-cap">{t('home.art_statement')}</p>
        <ol>
          <li><span>11/15</span><span>NETFLIX.COM</span><span>17.99</span></li>
          <li className="is-marked"><span>11/15</span><span>SPOTIFY USA</span><span>11.99</span></li>
          <li className="is-marked"><span>11/16</span><span>SPOTIFY USA</span><span>11.99</span></li>
          <li><span>11/18</span><span>TRADER JOE S</span><span>43.20</span></li>
        </ol>
        <span className="still-note">{t('home.art_twice')}</span>
      </div>
      <div className="still-letter">
        <p className="still-cap">{t('home.art_letter')}</p>
        <p className="still-line">FINAL NOTICE: unpaid toll $6.99</p>
        <p className="still-line still-line--dim">Pay today at toll-pay-now.example</p>
        <span className="still-stamp">{t('home.art_scam')}</span>
      </div>
    </div>
  );
}

/** Small line drawings for the three tool cards. */
export function ToolGlyph({ kind }: { kind: 'trips' | 'subs' | 'paper' }) {
  if (kind === 'trips')
    return (
      <svg className="glyph" viewBox="0 0 48 48" aria-hidden="true">
        <path d="M12 6h24v34l-4-3-4 3-4-3-4 3-4-3-4 3z" />
        <path d="M17 15h14M17 21h14M17 27h8" />
      </svg>
    );
  if (kind === 'subs')
    return (
      <svg className="glyph" viewBox="0 0 48 48" aria-hidden="true">
        <rect x="7" y="10" width="34" height="30" rx="6" />
        <path d="M7 18h34M16 6v8M32 6v8" />
        <circle cx="17" cy="27" r="2.2" /><circle cx="24" cy="27" r="2.2" /><circle cx="31" cy="27" r="2.2" /><circle cx="17" cy="34" r="2.2" />
      </svg>
    );
  return (
    <svg className="glyph" viewBox="0 0 48 48" aria-hidden="true">
      <rect x="6" y="11" width="36" height="26" rx="5" />
      <path d="M7 13l17 13 17-13" />
    </svg>
  );
}
