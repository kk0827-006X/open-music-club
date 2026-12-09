import { IconButton } from '../../shared/react/ui.tsx';
import {
  formatDate,
  type PenPal,
  type PenPalRoute,
  type PostCity,
} from '../../services/post-office.ts';
import { RouteMap } from './RouteMap.tsx';

export function PenPalsView({
  penPals,
  route,
  cities,
  cityId,
  cityBusy,
  cityStatus,
  loading,
  onSaveCity,
  onOpenRoute,
  onBackFromRoute,
  onOpenRouteLetters,
}: {
  penPals: PenPal[];
  route: PenPalRoute | null;
  cities: PostCity[];
  cityId: string;
  cityBusy: boolean;
  cityStatus: { text: string; error: boolean };
  loading: boolean;
  onSaveCity: (nextCityId: string) => void;
  onOpenRoute: (userId: number) => void;
  onBackFromRoute: () => void;
  onOpenRouteLetters: (userId: number, nickname: string) => void;
}) {
  const selectedCity = cities.find((city) => city.id === cityId);
  const cityControl = (
    <div className="post-city-control">
      <span aria-hidden="true">
        {selectedCity ? `${selectedCity.name}·${selectedCity.country}` : '选择城市'}
      </span>
      <select
        data-post-city
        aria-label="所在城市"
        value={cityId}
        disabled={cityBusy || cities.length === 0}
        onChange={(event) => onSaveCity(event.target.value)}
      >
        <option value="">未设置</option>
        {cities.map((city) => (
          <option key={city.id} value={city.id}>
            {`${city.name}·${city.country}`}
          </option>
        ))}
      </select>
    </div>
  );
  const cityFeedback = (
    <p
      className={cityStatus.error ? 'post-field-hint' : 'sr-only'}
      data-error={cityStatus.error}
      role="status"
    >
      {cityStatus.text}
    </p>
  );

  if (route) {
    return (
      <section className="post-route">
        <header className="post-section-head post-penpal-head">
          <div>
            <p className="post-section-eyebrow">ROUTE / 笔友航线</p>
            <h3>与 {route.penPal.nickname} 的连线</h3>
            <small>每寄出一封信，这条航线上就多飞过一次；里程按两座城市的球面距离累加。</small>
          </div>
          <div className="post-penpal-head-actions">
            {cityControl}
            <IconButton
              icon="left"
              className="user-back post-back-button"
              data-post-route-back
              onClick={onBackFromRoute}
            >
              <span>返回档案</span>
            </IconButton>
          </div>
        </header>

        {cityFeedback}

        <div className="post-route-stats">
          <article>
            <b>{route.stats.distanceKm.toLocaleString('zh-CN')}</b>
            <small>累计里程（公里）</small>
          </article>
          <article>
            <b>{route.stats.letters}</b>
            <small>往来次数</small>
          </article>
          <article>
            <b>{route.stats.cities}</b>
            <small>城市</small>
          </article>
          <article>
            <b>{route.stats.countries}</b>
            <small>国家 / 地区</small>
          </article>
        </div>

        <h4 className="post-section-subtitle">最近往来</h4>
        <ul className="post-route-recent">
          {route.letters.length ? (
            route.letters.map((letter) => (
              <li key={letter.id} className="post-route-letter">
                <span className="post-route-direction" data-direction={letter.direction}>
                  {letter.direction === 'out' ? '寄出' : '收到'}
                </span>
                <div className="post-route-letter-copy">
                  <strong>{letter.note || letter.trackTitle || '（无短笺）'}</strong>
                  <small>
                    {formatDate(letter.deliverAt)} · {letter.distanceKm.toLocaleString('zh-CN')}{' '}
                    公里
                    {letter.trackTitle ? ` · ${letter.trackTitle}` : ''}
                  </small>
                </div>
              </li>
            ))
          ) : (
            <li className="post-empty">你们还没有往来信件。</li>
          )}
        </ul>

        <div className="post-route-actions">
          <button
            type="button"
            className="post-primary-button"
            data-post-route-letters={route.penPal.id}
            onClick={() => onOpenRouteLetters(route.penPal.id, route.penPal.nickname)}
          >
            查看往来信件
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="post-penpals">
      <header className="post-section-head post-penpal-head">
        <div>
          <p className="post-section-eyebrow">PEN PALS / 往来档案</p>
          <h3>谁和谁互相寄过歌</h3>
          <small>点开一位笔友可以查看里程和往来信件。</small>
        </div>
        {cityControl}
      </header>

      {cityFeedback}

      {penPals.length > 0 && (cities.length > 0 || !cityId) && (
        <RouteMap cityId={cityId} cities={cities} penPals={penPals} />
      )}

      {penPals.length ? (
        <ul className="post-penpal-list">
          {penPals.map((penPal, index) => (
            <li key={penPal.userId ?? `anon-${index}`}>
              <button
                type="button"
                className="post-penpal"
                data-post-penpal={penPal.userId ?? ''}
                disabled={penPal.hiddenIdentity || !penPal.userId}
                onClick={() => penPal.userId && onOpenRoute(penPal.userId)}
              >
                <span className="post-penpal-avatar" aria-hidden="true">
                  {(penPal.nickname || '笔').slice(0, 1)}
                </span>
                <span className="post-penpal-copy">
                  <strong>{penPal.nickname}</strong>
                  <small>
                    寄出 {penPal.sent} 封 · 收到 {penPal.received} 封
                    {penPal.anonymousReceived ? ` · 神秘来信 ${penPal.anonymousReceived} 封` : ''}
                  </small>
                  <small>
                    {formatDate(penPal.firstAt)} — {formatDate(penPal.lastAt)}
                  </small>
                </span>
                <span className="post-penpal-action">
                  {penPal.hiddenIdentity ? '身份未揭示' : '查看往来'}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        !loading && (
          <p className="post-empty">还没有笔友往来。寄出第一封信后，这里会记录你们互相寄过的歌。</p>
        )
      )}
    </section>
  );
}
