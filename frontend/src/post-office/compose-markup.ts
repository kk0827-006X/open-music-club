import {
  NOTE_MAX_LENGTH,
  toDateTimeLocal,
  type PostAttachment,
  type PostCollection,
  type PostMember,
} from '../services/post-office.ts';
import { escapeHtml } from './compat.ts';
import { memberOptionMarkup } from './letter-components.ts';

export type ComposeInitial = {
  recipientId?: number;
  parentId?: number;
  draftId?: number;
  trackKey?: string | null;
  trackTitle?: string | null;
  trackArtist?: string | null;
  note?: string;
  stationeryId?: string | null;
  stampId?: string | null;
  anonymous?: boolean;
  deliverAt?: number | null;
  // 编辑草稿时带回已保存的附件
  attachments?: PostAttachment[];
  // 收件人可能已经不在好友列表里，编辑草稿时仍要显示原收件人
  recipientName?: string;
};

function stationeryRuleText(rule: { type: string; n?: number }): string {
  switch (rule.type) {
    case 'always':
      return '默认可用';
    case 'send_count':
      return `寄出 ${rule.n} 封后解锁`;
    case 'receive_count':
      return `收到 ${rule.n} 封后解锁`;
    case 'night_delivery':
      return '寄出深夜送达的信后解锁';
    case 'thread_length':
      return `长卷达到 ${rule.n} 封后解锁`;
    default:
      return '继续寄信即可解锁';
  }
}

function stampRuleText(rule: { type: string; n?: number }): string {
  switch (rule.type) {
    case 'send_count':
      return `寄出 ${rule.n} 封`;
    case 'night_delivery':
      return '深夜送达';
    case 'month_first':
      return '本月首封';
    case 'self_letter':
      return '寄一封时光信';
    case 'distinct_pen_pals':
      return `与 ${rule.n} 位笔友通信`;
    case 'thread_length':
      return `长卷达到 ${rule.n} 封`;
    case 'reply_count':
      return `回 ${rule.n} 封信`;
    default:
      return '按规则解锁';
  }
}

export function createComposeMarkup(options: {
  members: PostMember[];
  collection: PostCollection;
  initial?: ComposeInitial;
  selfId: number;
}): string {
  const { members, collection, initial = {}, selfId } = options;
  const editing = Boolean(initial.draftId);
  return `<section class="post-compose" data-post-compose aria-label="撰写信件">
    <header class="post-compose-head">
      <div><p>WRITE / LETTER</p><h3 data-compose-title>${editing ? '继续写这封草稿' : '写一封新信'}</h3><small>一首歌，一段话，只寄给指定的人。</small></div>
      <button type="button" class="post-ghost-button" data-compose-cancel>返回</button>
    </header>
    <div class="post-compose-grid">
      <div class="post-compose-main">
        <label class="post-field">收信人 <b>*</b>
          <select data-compose-recipient${initial.parentId ? ' disabled' : ''}>
            <option value="">${initial.parentId ? escapeHtml(initial.recipientName || '原信寄件人') : '选择一位好友'}</option>
            ${
              initial.recipientId && !members.some((member) => member.id === initial.recipientId)
                ? `<option value="${initial.recipientId}" selected>${escapeHtml(initial.recipientName || '原收件人')}（原收件人）</option>`
                : ''
            }
            ${members
              .filter((member) => !member.blocked)
              .map((member) => memberOptionMarkup(member, initial.recipientId))
              .join('')}
            <option value="${selfId}"${initial.recipientId === selfId ? ' selected' : ''}>寄给未来的自己（时光信）</option>
          </select>
          <small data-compose-recipient-note>${initial.parentId ? '回信只能寄给原信的作者。' : '只会出现在对方的收件箱。'}</small>
        </label>
        ${initial.parentId ? '' : '<a class="post-manage-friends" href="/user" data-compose-manage-friends>在用户页管理好友</a>'}
        <div class="post-field"><span>随信歌曲 <b>*</b></span>
          <div class="post-track-picker">
            <div class="post-track-search">
              <div class="post-track-tabs" role="group" aria-label="歌曲来源">
                <button type="button" data-compose-source="local" aria-pressed="true">本地音乐</button>
                <button type="button" data-compose-source="netease" aria-pressed="false">网易云</button>
              </div>
              <label class="sr-only" for="post-track-query">搜索歌曲</label>
              <input id="post-track-query" type="search" data-compose-query maxlength="80" autocomplete="off" placeholder="输入歌名、歌手或专辑" />
            </div>
            <div class="post-track-selected" data-compose-selected><span>还没有选歌</span></div>
            <ul class="post-track-results" data-compose-results></ul>
            <p class="post-compose-status" data-compose-track-status role="status">正在读取本地音乐…</p>
          </div>
        </div>
        <label class="post-field">短笺 <span class="post-counter" data-compose-counter>0 / ${NOTE_MAX_LENGTH}</span>
          <textarea data-compose-note rows="6" maxlength="${NOTE_MAX_LENGTH}" placeholder="写一句话，随歌曲一起寄出。换行会被保留。">${escapeHtml(initial.note || '')}</textarea>
          <small>纯文本，最多 ${NOTE_MAX_LENGTH} 字；不会渲染 HTML。</small>
        </label>
        <div class="post-field post-attachment-field">
          <span>图片与文件 <small>最多 3 个：图片 / PDF / TXT / ZIP / DOCX，单个 5MB、合计 10MB</small></span>
          <div class="post-attachment-list" data-compose-attachments></div>
          <label class="post-attachment-add">
            <input type="file" data-compose-files multiple hidden
              accept="image/jpeg,image/png,image/webp,image/gif,application/pdf,text/plain,application/zip,.docx" />
            <span>+ 添加图片或文件</span>
          </label>
          <p class="post-compose-status" data-compose-attachment-status role="status"></p>
        </div>
      </div>
      <aside class="post-compose-side">
        <fieldset class="post-fieldset">
          <legend>信纸</legend>
          <div class="post-stationery-grid">
            ${collection.stationery
              .map(
                (
                  item,
                ) => `<label class="post-stationery-option ${item.className}${item.unlocked ? '' : ' is-locked'}" title="${escapeHtml(stationeryRuleText(item.rule))}">
              <input type="radio" name="post-stationery" value="${item.id}"${(initial.stationeryId || 'plain') === item.id ? ' checked' : ''}${item.unlocked ? '' : ' disabled'} />
              <span><b>${escapeHtml(item.name)}</b><small>${escapeHtml(item.english)}</small></span>
            </label>`,
              )
              .join('')}
          </div>
        </fieldset>
        <fieldset class="post-fieldset">
          <legend>邮票</legend>
          <div class="post-stamp-grid">
            <label class="post-stamp-option"><input type="radio" name="post-stamp" value=""${initial.stampId ? '' : ' checked'} /><span><b>不贴</b><small>NO STAMP</small></span></label>
            ${collection.stamps
              .map(
                (
                  stamp,
                ) => `<label class="post-stamp-option${stamp.acquired ? '' : ' is-locked'}" title="${stamp.acquired ? escapeHtml(stamp.name) : `尚未获得：${stampRuleText(stamp.rule)}`}">
              <input type="radio" name="post-stamp" value="${stamp.id}"${initial.stampId === stamp.id ? ' checked' : ''}${stamp.acquired ? '' : ' disabled'} />
              <span><b>${escapeHtml(stamp.glyph)}</b><small>${escapeHtml(stamp.name)}</small></span>
            </label>`,
              )
              .join('')}
          </div>
        </fieldset>
        <div class="post-compose-options">
          <label class="post-check"><input type="checkbox" data-compose-anonymous${initial.anonymous ? ' checked' : ''} /> 匿名寄出 <small>收件人只会看到随机笔名</small></label>
          <label class="post-check"><input type="checkbox" data-compose-publish /> 寄出后允许上明信片墙 <small>仍需对方也同意</small></label>
          <label class="post-check"><input type="checkbox" data-compose-schedule${initial.deliverAt ? ' checked' : ''} /> 定时送达 <small>最少 60 秒后，最多一年内</small></label>
          <input type="datetime-local" data-compose-deliver aria-label="选择送达时间" value="${initial.deliverAt ? toDateTimeLocal(initial.deliverAt) : ''}"${initial.deliverAt ? '' : ' disabled'} />
        </div>
        <div class="post-compose-actions">
          <button type="button" class="post-ghost-button" data-compose-draft>${editing ? '保存草稿' : '存为草稿'}</button>
          <button type="button" class="post-primary-button" data-compose-send>${editing ? '寄出这封信' : '寄出'}</button>
        </div>
        <p class="post-compose-feedback" data-compose-feedback role="status" aria-live="polite"></p>
      </aside>
    </div>
  </section>`;
}
