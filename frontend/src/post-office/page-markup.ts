import {
  deliveryCountdown,
  formatDate,
  formatDateTime,
  scheduleBounds,
  statusText,
  type PenPal,
  type PostBlock,
  type PostCity,
  type PostCollection,
  type PostLetter,
  type PostMember,
  type PostSettings,
} from '../services/post-office.ts';
import { escapeHtml, uiIcons } from './compat.ts';
import {
  postmarksMarkup,
  stampBadgeMarkup,
  stationeryClass,
  trackMarkup,
  wallCardMarkup,
} from './letter-components.ts';

export type Section =
  'inbox' | 'letters' | 'compose' | 'gallery' | 'penpals' | 'trash' | 'settings';

// 写信与寄件箱合并成一个“寄信”标签，明信片墙与收藏册合并成“明信片”（面板内仍保留收藏）。
export const sections: { id: Section; label: string; english: string }[] = [
  { id: 'inbox', label: '收件箱', english: 'INBOX' },
  { id: 'letters', label: '寄信', english: 'SEND' },
  { id: 'gallery', label: '明信片', english: 'POSTCARDS' },
  { id: 'penpals', label: '笔友档案', english: 'PEN PALS' },
  { id: 'trash', label: '回收站', english: 'TRASH' },
  { id: 'settings', label: '设置', english: 'SETTINGS' },
];

export function createPostOfficeMarkup(role: 'user' | 'admin'): string {
  // 左侧编号导航：编号 + 细线 + 名称，对应参考稿的“01 —— Overview”式目录。
  return `<section class="post-office-page" data-post-page data-role="${role}" hidden inert aria-label="乐笺邮局">
    <aside class="post-rail">
      <p class="post-rail-brand">MUSIC POST OFFICE / 乐笺邮局</p>
      <nav class="post-tabs" aria-label="邮局功能">${sections
        .map(
          (section, index) =>
            `<button type="button" class="post-tab" data-post-tab="${section.id}"${section.id === 'inbox' ? ' aria-current="page"' : ''}><span class="post-tab-index" aria-hidden="true">${String(index + 1).padStart(2, '0')}</span><span class="post-tab-copy"><strong>${section.label}</strong><small>${section.english}</small></span><span class="post-tab-arrow" aria-hidden="true">↗</span></button>`,
        )
        .join('')}
        <p class="post-tabs-foot"><i aria-hidden="true"></i>把一首歌和一句话，<br />寄给具体的人。</p></nav>
    </aside>
    <div class="post-content" data-post-content>
      <header class="post-page-head">
        <div class="post-page-copy"><p>PERSONAL MAIL / 私人信件</p><h2>乐笺邮局</h2><small>把一首歌和一句话，只寄给指定的人。可预约，可回信，可在多年后重新打开。</small></div>
        <div class="post-page-stats">
          <span data-post-unread-stat><b data-post-unread>0</b><small>未读来信</small></span>
          <span><b data-post-quota>—</b><small>今日额度</small></span>
          <span><b data-post-stamps>—</b><small>收藏邮票</small></span>
          <button type="button" class="post-primary-button" data-post-new>${uiIcons.plus} 写一封信</button>
        </div>
      </header>
      <div class="post-body">
      <section class="post-list-panel" data-post-list-panel aria-label="信件列表">
        <header class="post-toolbar">
          <div class="post-toolbar-title"><p data-post-list-eyebrow>INBOX / 收件箱</p><h3 data-post-list-title>收件箱</h3><p class="post-list-note" data-post-list-note role="status"></p></div>
          <div class="post-toolbar-controls">
            <form class="post-search" data-post-search-form role="search"><input type="search" data-post-search maxlength="80" placeholder="检索我的信件" aria-label="检索我的信件" autocomplete="off" /><button type="submit" aria-label="提交检索">${uiIcons.search}</button></form>
            <select data-post-filter aria-label="筛选信件"><option value="">全部</option></select>
          </div>
        </header>
        <ul class="post-letter-list" data-post-list></ul>
        <div class="post-list-more" data-post-more-box></div>
      </section>
      <section class="post-detail-panel" data-post-detail-panel aria-label="信件内容"><div data-post-detail></div></section>
      <section class="post-extra" data-post-extra hidden></section>
      <section class="post-extra" data-post-compose-host hidden></section>
      </div>
    </div>
  </section>`;
}

function detailActions(letter: PostLetter): string {
  const actions: string[] = [];
  if (letter.track) {
    actions.push(
      `<button type="button" class="post-primary-button" data-detail-play="${letter.id}"${letter.track.playable ? '' : ' disabled'}>${uiIcons.play} 播放这首歌</button>`,
    );
    actions.push(
      `<button type="button" class="post-ghost-button" data-detail-enqueue="${letter.id}"${letter.track.playable ? '' : ' disabled'}>${uiIcons.plus} 加入队列</button>`,
    );
  }
  if (letter.permissions.reply)
    actions.push(
      `<button type="button" class="post-ghost-button" data-detail-reply="${letter.id}">回一封信</button>`,
    );
  if (letter.threadLength > 1 || letter.parentId)
    actions.push(
      `<button type="button" class="post-ghost-button" data-detail-thread="${letter.rootId}">往来长卷 · ${letter.threadLength} 封</button>`,
    );
  return actions.join('');
}

function manageActions(letter: PostLetter): string {
  const actions: string[] = [];
  if (letter.permissions.edit)
    actions.push(
      '<button type="button" class="post-ghost-button" data-detail-edit>继续编辑草稿</button>',
    );
  if (letter.permissions.withdraw)
    actions.push(
      '<button type="button" class="post-ghost-button" data-detail-withdraw>撤回为草稿</button>',
    );
  if (letter.permissions.reschedule) {
    const bounds = scheduleBounds();
    actions.push(
      `<span class="post-reschedule"><input type="datetime-local" data-detail-deliver min="${bounds.min}" max="${bounds.max}" aria-label="新的送达时间" /><button type="button" class="post-ghost-button" data-detail-reschedule>改期</button></span>`,
    );
  }
  if (letter.permissions.publishSender) {
    actions.push(
      `<button type="button" class="post-ghost-button" data-detail-publish-sender aria-pressed="${letter.published.senderOk}">${letter.published.senderOk ? '撤回我的上墙同意' : '我同意上墙'}</button>`,
    );
  }
  if (letter.permissions.publishRecipient) {
    actions.push(
      `<button type="button" class="post-ghost-button" data-detail-publish-recipient aria-pressed="${letter.published.recipientOk}">${letter.published.recipientOk ? '撤回我的上墙同意' : '我同意上墙'}</button>`,
    );
  }
  if (letter.permissions.delete) {
    actions.push(
      `<button type="button" class="post-danger-button" data-detail-delete="${letter.id}">${letter.status === 'draft' ? '删除草稿' : '移入回收站'}</button>`,
    );
  }
  return actions.join('');
}

export function detailMarkup(letter: PostLetter): string {
  const anonymousNote =
    letter.direction === 'in' && letter.sender.anonymous
      ? `<p class="post-anon-note">这是一封匿名信，寄件人笔名：<b>${escapeHtml(letter.sender.nickname)}</b>。</p>`
      : letter.direction === 'out' && letter.sender.anonymous
        ? '<p class="post-anon-note">你以匿名笔名寄出了这封信。</p>'
        : '';
  const hiddenNote = letter.removedByAdmin
    ? '<p class="post-hidden-note">这封信已被管理员移除，收件人不再能看到它。</p>'
    : '';
  const wallNote = letter.published.onWall
    ? '<p class="post-wall-note">双方都已同意，这封信正在明信片墙展出。</p>'
    : letter.published.senderOk || letter.published.recipientOk
      ? '<p class="post-wall-note">已有一方同意上墙，还需另一方同意才展示。</p>'
      : '';
  return `<article class="post-detail-letter ${stationeryClass(letter)}">
    <header class="post-detail-head">
      <button type="button" class="post-ghost-button" data-detail-back>${uiIcons.left} 返回列表</button>
      <span class="post-letter-status" data-status="${letter.status}">${escapeHtml(statusText(letter.status))}</span>
      <time>${letter.deliverAt ? `送达 ${escapeHtml(formatDateTime(letter.deliverAt))}` : '尚未安排送达'}</time>
    </header>
    <div class="post-detail-meta">
      <p>NO.${String(letter.id).padStart(4, '0')} · ${letter.direction === 'out' ? `寄给 ${escapeHtml(letter.recipient.nickname)}` : `来自 ${escapeHtml(letter.sender.nickname)}`}</p>
      <p>${escapeHtml(formatDateTime(letter.createdAt))} 写好${letter.readAt ? ` · ${escapeHtml(formatDateTime(letter.readAt))} 已读` : ''}</p>
      <p class="post-detail-postmarks">${postmarksMarkup(letter.postmarks)}${stampBadgeMarkup(letter.stamp)}</p>
    </div>
    ${hiddenNote}${anonymousNote}
    <div class="post-detail-body">${trackMarkup(letter.track)}<p class="post-letter-note">${escapeHtml(letter.note || '（这封信没有短笺）')}</p>
      ${
        (letter.attachments ?? []).length
          ? `<div class="post-detail-attachments">${(letter.attachments ?? [])
              .map((item) =>
                item.kind === 'image'
                  ? `<a class="post-detail-image" href="${item.url}" target="_blank" rel="noreferrer"><img src="${item.url}" alt="${escapeHtml(item.name)}" /><small>${escapeHtml(item.name)}</small></a>`
                  : `<a class="post-detail-file" href="${item.url}" download="${escapeHtml(item.name)}"><span aria-hidden="true">▤</span><span><strong>${escapeHtml(item.name)}</strong><small>${Math.max(1, Math.round(item.size / 1024))} KB</small></span></a>`,
              )
              .join('')}</div>`
          : ''
      }
    </div>
    ${letter.status === 'scheduled' ? `<p class="post-detail-countdown">${escapeHtml(deliveryCountdown(letter.deliverAt))}</p>` : ''}
    ${wallNote}
    <footer class="post-detail-foot">
      <div class="post-detail-actions">${detailActions(letter)}</div>
      <div class="post-detail-manage">${manageActions(letter)}</div>
      <p class="post-detail-status" data-detail-status role="status"></p>
    </footer>
  </article>`;
}

export function threadMarkup(rootId: number, letters: PostLetter[]): string {
  // 数据量小，直接在 JS 里按 parent_id 组树，支链用缩进表达，便于调试。
  const depth = new Map<number, number>();
  for (const letter of letters) {
    depth.set(
      letter.id,
      letter.parentId && depth.has(letter.parentId) ? (depth.get(letter.parentId) ?? 0) + 1 : 0,
    );
  }
  return `<article class="post-detail-letter post-thread">
    <header class="post-detail-head"><button type="button" class="post-ghost-button" data-thread-back>${uiIcons.left} 返回信件</button><strong>往来长卷</strong><time>${letters.length} 封</time></header>
    <div class="post-thread-actions"><button type="button" class="post-primary-button" data-thread-play-all="${rootId}">${uiIcons.play} 整卷连听</button><small>按时间顺序逐封解析，自动跳过不可播放的歌曲。</small></div>
    <ol class="post-thread-list">${letters
      .map(
        (letter) => `<li style="--thread-depth:${depth.get(letter.id) ?? 0}">
      <button type="button" class="post-thread-letter" data-thread-letter="${letter.id}">
        <header><span>NO.${String(letter.id).padStart(4, '0')}</span><time>${escapeHtml(formatDateTime(letter.deliverAt ?? letter.createdAt))}</time></header>
        <p>${escapeHtml(letter.note || '（无短笺）')}</p>
        <small>${escapeHtml(letter.direction === 'out' ? '我寄出' : letter.sender.anonymous ? `匿名 · ${letter.sender.nickname}` : `来自 ${letter.sender.nickname}`)}${letter.track ? ` · ${escapeHtml(letter.track.title)}` : ''}</small>
      </button>
      ${letter.track ? `<button type="button" class="post-ghost-button" data-detail-play="${letter.id}"${letter.track.playable ? '' : ' disabled'}>播放</button>` : ''}
    </li>`,
      )
      .join('')}</ol>
    <p class="post-detail-status" data-thread-status role="status"></p>
  </article>`;
}

export function collectionMarkup(collection: PostCollection): string {
  return `<section class="post-collection">
    <header class="post-section-head"><div><p>COLLECTION / 收藏册</p><h3>邮票、信纸与邮戳</h3><small>邮票与信纸由寄信、读信、长卷等行为解锁；邮戳完全由信件时间派生。</small></div>
      <div class="post-collection-stats"><span><b>${collection.stats.sent}</b>寄出</span><span><b>${collection.stats.received}</b>收到</span><span><b>${collection.stats.distinctPenPals}</b>笔友</span><span><b>${collection.stats.maxThreadLength}</b>最长长卷</span></div></header>
    <h4 class="post-section-subtitle">邮票 ${collection.stamps.filter((stamp) => stamp.acquired).length} / ${collection.stamps.length}</h4>
    <ul class="post-collection-stamps">${collection.stamps
      .map(
        (stamp) => `<li class="${stamp.acquired ? 'is-acquired' : 'is-locked'}">
      <b aria-hidden="true">${escapeHtml(stamp.glyph)}</b><strong>${escapeHtml(stamp.name)}</strong><small>${escapeHtml(stamp.english)}</small>
      <span>${stamp.acquired ? '已收藏' : '尚未获得'}</span>
    </li>`,
      )
      .join('')}</ul>
    <h4 class="post-section-subtitle">信纸 ${collection.stationery.filter((item) => item.unlocked).length} / ${collection.stationery.length}</h4>
    <ul class="post-collection-stationery">${collection.stationery
      .map(
        (item) => `<li class="${item.className}${item.unlocked ? ' is-acquired' : ' is-locked'}">
      <span class="post-stationery-swatch" aria-hidden="true"></span><strong>${escapeHtml(item.name)}</strong><small>${escapeHtml(item.english)}</small><span>${item.unlocked ? '已解锁' : '未解锁'}</span>
    </li>`,
      )
      .join('')}</ul>
    <h4 class="post-section-subtitle">邮戳</h4>
    <ul class="post-collection-postmarks">${collection.postmarks.map((mark) => `<li><b aria-hidden="true">${escapeHtml(mark.glyph)}</b><strong>${escapeHtml(mark.name)}</strong><small>${escapeHtml(mark.english)}</small></li>`).join('')}</ul>
  </section>`;
}

export function settingsMarkup(
  settings: PostSettings,
  blocks: PostBlock[],
  members: PostMember[],
  cities: PostCity[],
): string {
  const blocked = new Set(blocks.map((block) => block.id));
  return `<section class="post-settings">
    <header class="post-section-head"><div><p>SETTINGS / 收信偏好</p><h3>提醒与拒收</h3><small>拒收只拦截新的投递，不删除历史信件。</small></div></header>
    <form class="post-settings-form" data-post-settings-form>
      <label class="post-check"><input type="checkbox" data-post-setting="notifyInApp"${settings.notifyInApp ? ' checked' : ''} /> 站内提醒 <small>收件箱红点与概览未读数</small></label>
      <label class="post-field post-city-field">所在城市 <small>只用于笔友航线的里程统计，可以随时改</small>
        <select data-post-city aria-label="所在城市">
          <option value="">未设置</option>
          ${cities.map((city) => `<option value="${city.id}"${settings.cityId === city.id ? ' selected' : ''}>${escapeHtml(city.name)} · ${escapeHtml(city.country)}</option>`).join('')}
        </select>
      </label>
      <button type="submit" class="post-primary-button">保存设置</button>
      <p data-post-settings-status role="status"></p>
    </form>
    <h4 class="post-section-subtitle">拒收名单</h4>
    <ul class="post-block-list">${
      blocks.length
        ? blocks
            .map(
              (block) =>
                `<li><span>${escapeHtml(block.nickname)}</span><small>${escapeHtml(formatDate(block.createdAt))} 加入</small><button type="button" class="post-ghost-button" data-post-unblock="${block.id}">解除拒收</button></li>`,
            )
            .join('')
        : '<li class="post-empty">还没有拒收任何成员。</li>'
    }</ul>
    <div class="post-block-add"><label>拒收一位成员<select data-post-block-select><option value="">选择成员</option>${members
      .filter((member) => !blocked.has(member.id))
      .map((member) => `<option value="${member.id}">${escapeHtml(member.nickname)}</option>`)
      .join(
        '',
      )}</select></label><button type="button" class="post-ghost-button" data-post-block-add>加入拒收名单</button><p data-post-block-status role="status"></p></div>
  </section>`;
}

export function penPalsMarkup(penPals: PenPal[]): string {
  if (!penPals.length)
    return '<p class="post-empty">还没有笔友往来。寄出第一封信后，这里会记录你们互相寄过的歌。</p>';
  return `<ul class="post-penpal-list">${penPals
    .map(
      (penPal) => `<li>
    <button type="button" class="post-penpal" data-post-penpal="${penPal.userId ?? ''}"${penPal.hiddenIdentity ? ' disabled' : ''}>
      <span class="post-penpal-avatar" aria-hidden="true">${escapeHtml((penPal.nickname || '笔').slice(0, 1))}</span>
      <span class="post-penpal-copy"><strong>${escapeHtml(penPal.nickname)}</strong><small>寄出 ${penPal.sent} 封 · 收到 ${penPal.received} 封${penPal.anonymousReceived ? ` · 神秘来信 ${penPal.anonymousReceived} 封` : ''}</small><small>${escapeHtml(formatDate(penPal.firstAt))} — ${escapeHtml(formatDate(penPal.lastAt))}</small></span>
      <span class="post-penpal-action">${penPal.hiddenIdentity ? '身份未揭示' : '查看往来'}</span>
    </button>
  </li>`,
    )
    .join('')}</ul>`;
}

function wallSectionMarkup(wallLetters: PostLetter[], wallCursor: string | null) {
  return `<section class="post-wall">
      <header class="post-section-head"><div><p>POSTCARD WALL / 明信片墙</p><h3>双方同意才出现的信</h3><small>没有点赞、没有评论，只有播放和回一张。任一方撤回同意，信件立即下墙。</small></div><button type="button" class="post-primary-button" data-post-new>${uiIcons.playlistAdd} 写一封信</button></header>
      <div class="post-wall-grid">${wallLetters.map(wallCardMarkup).join('') || '<p class="post-empty">墙上还没有信。读完一封信后，双方都同意，就能把它贴上来。</p>'}</div>
      <p class="post-wall-status" data-post-wall-status role="status"></p>
      ${wallCursor ? '<button type="button" class="post-ghost-button" data-post-wall-more>加载更多</button>' : ''}
    </section>`;
}

export function galleryMarkup(
  letters: PostLetter[],
  cursor: string | null,
  collection: PostCollection | null,
) {
  return `<div class="post-gallery">
    ${wallSectionMarkup(letters, cursor)}
    <div class="post-gallery-collection">${collection ? collectionMarkup(collection) : '<p class="post-empty">收藏册读取中…</p>'}</div>
  </div>`;
}

export function penPalPanelMarkup(penPals: PenPal[]) {
  return `<section class="post-penpals">
      <header class="post-section-head"><div><p>PEN PALS / 往来档案</p><h3>谁和谁互相寄过歌</h3><small>只统计，不揭示匿名寄件人；点开一位笔友可以回看你们的收件箱。</small></div></header>
      ${penPalsMarkup(penPals)}
    </section>`;
}

export function trashMarkup(trashLetters: PostLetter[]) {
  return `<section class="post-trash">
      <header class="post-section-head"><div><p>TRASH / 回收站</p><h3>可恢复的信</h3><small>删除的来信会在这里保留 30 天；超过 30 天后将无法恢复。</small></div></header>
      <ul class="post-trash-list">${
        trashLetters
          .map(
            (letter) => `<li>
        <div><strong>${escapeHtml(letter.note || '（无短笺）')}</strong><small>${escapeHtml(letter.direction === 'in' ? `来自 ${letter.sender.nickname}` : `寄给 ${letter.recipient.nickname}`)} · 删除于 ${escapeHtml(formatDateTime(letter.deletedAt))}</small></div>
        <div><button type="button" class="post-ghost-button" data-post-restore="${letter.id}">恢复</button><button type="button" class="post-danger-button" data-post-purge="${letter.id}">彻底删除</button></div>
      </li>`,
          )
          .join('') || '<li class="post-empty">回收站是空的。</li>'
      }</ul>
    </section>`;
}
