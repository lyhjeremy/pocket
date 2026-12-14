import { useI18n } from '../i18n';
import { savedTrips } from '../lib/store';
import { PageHead } from '../ui/bits';

export function TripsHome() {
  const { t } = useI18n();
  const trips = savedTrips();
  return (
    <>
      <PageHead title={t('trips.title')} intro={t('trips.intro')}>
        <div className="row">
          <a className="btn btn--primary" href="#/trips/new">{t('trips.new')}</a>
        </div>
      </PageHead>
      <section className="sheet" aria-labelledby="mytrips">
        <h2 id="mytrips" className="visually-hidden">{t('trips.title')}</h2>
        {trips.length === 0 ? (
          <div className="stack">
            <p>{t('trips.empty')}</p>
            <p className="help">{t('trips.open_link')}</p>
          </div>
        ) : (
          <ul className="list">
            {trips.map((x) => (
              <li key={x.id}>
                <a className="item" href={`#/trips/${x.id}`}>
                  <span className="grow">
                    <span className="item-title">{x.name || x.id}</span>
                  </span>
                  {x.kind === 'view' && <span className="tag">{t('trips.view_only')}</span>}
                </a>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
