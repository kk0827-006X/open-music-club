import { formatDate, type PenPalRoute } from '../services/post-office.ts';
import { escapeHtml } from './compat.ts';
import { createRouteMapMarkup } from './route-map.ts';

export function routeMarkup(data: PenPalRoute) {
  const km = data.stats.distanceKm;
  const recent = data.letters.length
    ? data.letters
        .map(
          (letter) => `<li class="post-route-letter">
        <span class="post-route-direction" data-direction="${letter.direction}">${letter.direction === 'out' ? '寄出' : '收到'}</span>
        <div class="post-route-letter-copy">
          <strong>${escapeHtml(letter.note || letter.trackTitle || '（无短笺）')}</strong>
          <small>${escapeHtml(formatDate(letter.deliverAt))} · ${letter.distanceKm.toLocaleString('zh-CN')} 公里${letter.trackTitle ? ` · ${escapeHtml(letter.trackTitle)}` : ''}</small>
        </div>
      </li>`,
        )
        .join('')
    : '<li class="post-empty">你们还没有往来信件。</li>';
  return `<section class="post-route">
    <header class="post-section-head">
      <div><p>ROUTE / 笔友航线</p><h3>与 ${escapeHtml(data.penPal.nickname)} 的连线</h3><small>每寄出一封信，这条航线上就多飞过一次；里程按两座城市的球面距离累加。</small></div>
      <button type="button" class="post-ghost-button" data-post-route-back>返回档案</button>
    </header>
    <div class="post-route-map-wrap">${createRouteMapMarkup(data)}</div>
    <div class="post-route-stats">
      <article><b>${km.toLocaleString('zh-CN')}</b><small>累计里程（公里）</small></article>
      <article><b>${data.stats.letters}</b><small>往来次数</small></article>
      <article><b>${data.stats.cities}</b><small>城市</small></article>
      <article><b>${data.stats.countries}</b><small>国家 / 地区</small></article>
    </div>
    <h4 class="post-section-subtitle">最近往来</h4>
    <ul class="post-route-recent">${recent}</ul>
    <div class="post-route-actions">
      <button type="button" class="post-primary-button" data-post-route-letters="${data.penPal.id}">查看往来信件</button>
    </div>
  </section>`;
}
