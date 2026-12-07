// 乐笺邮局业务服务：权限、状态机、限额、匿名投影、邮票结算都集中在这里。
const { findUserById } = require('../db/users');
const { createFriendsRepository } = require('../db/friends');
const repository = require('../db/postOffice');
const {
  POSTMARKS,
  STAMPS,
  STATIONERY,
  findStamp,
  findStationery,
  randomAnonymousName,
} = require('../config/postOfficeCatalog');
const { createPostOfficeConfig, validateLimitValue } = require('../config/postOffice');
const { CITIES, findCity, haversineKm } = require('../config/cities');
const {
  AttachmentError,
  createAttachmentStore,
  serializeAttachment,
} = require('./postOfficeAttachments.service');

const TRACK_KEY_PATTERN = /^(local|netease):([1-9]\d*)$/;

// 状态机只允许这些转移；非法转移统一返回 409，便于测试逐条覆盖。
const TRANSITIONS = Object.freeze({
  draft: new Set(['scheduled', 'delivered', 'hidden']),
  scheduled: new Set(['draft', 'scheduled', 'delivered', 'read', 'hidden']),
  delivered: new Set(['read', 'hidden']),
  read: new Set(['hidden']),
  hidden: new Set(['draft', 'scheduled', 'delivered', 'read']),
});

class PostOfficeError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = 'PostOfficeError';
    this.status = status;
  }
}

function parseTrackKey(value) {
  if (typeof value !== 'string') return null;
  const match = TRACK_KEY_PATTERN.exec(value);
  if (!match) return null;
  if (!Number.isSafeInteger(Number(match[2]))) return null;
  return { source: match[1], sourceId: match[2], trackKey: value };
}

function sanitizeNote(value, maxLength = 300) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') {
    throw new PostOfficeError('短笺必须是文本');
  }
  // 保留换行，剔除其余控制字符；按 Unicode 码点计数，避免表情符号被误判。
  const normalized = value
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0009\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim();
  if ([...normalized].length > maxLength) {
    throw new PostOfficeError(`短笺最多 ${maxLength} 个字符`);
  }
  return normalized;
}

function readOptionalText(value, field, maxLength = 120) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') {
    throw new PostOfficeError(`${field}格式无效`);
  }
  const text = value.replace(/[\u0000-\u001F\u007F]/g, ' ').trim();
  if ([...text].length > maxLength) {
    throw new PostOfficeError(`${field}最多 ${maxLength} 个字符`);
  }
  return text || null;
}

function readBoolean(value, fallback = false) {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'boolean') throw new PostOfficeError('布尔参数格式无效');
  return value;
}

function readId(value, message = '参数 ID 无效') {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new PostOfficeError(message);
  }
  return parsed;
}

function readTimestamp(value) {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) {
    return value;
  }
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  throw new PostOfficeError('送达时间格式无效');
}

function startOfDay(timestamp) {
  const date = new Date(timestamp);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

function startOfMonth(timestamp) {
  const date = new Date(timestamp);
  date.setDate(1);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

function effectiveStatus(row, now) {
  if (row.status === 'hidden') return 'hidden';
  if (row.status === 'draft') return 'draft';
  if (row.read_at) return 'read';
  if (row.deliver_at !== null && row.deliver_at !== undefined && row.deliver_at <= now) {
    return 'delivered';
  }
  return 'scheduled';
}

function assertTransition(from, to) {
  if (!TRANSITIONS[from]?.has(to)) {
    throw new PostOfficeError('信件状态不允许这样变更', 409);
  }
}

function assertDeliveryWindow(deliverAt, now, config) {
  if (!Number.isSafeInteger(deliverAt) || deliverAt <= 0) {
    throw new PostOfficeError('送达时间格式无效');
  }
  if (deliverAt < now + config.minDelayMs) {
    throw new PostOfficeError('定时投递至少需要 60 秒后送达');
  }
  if (deliverAt > now + config.maxDelayMs) {
    throw new PostOfficeError('定时投递最多安排在一年内');
  }
}

function isNightDelivery(deliverAt) {
  if (!deliverAt) return false;
  const hour = new Date(deliverAt).getHours();
  return hour >= 0 && hour <= 5;
}

function escapeLike(value) {
  return value.replace(/[\\%_]/g, (character) => `\\${character}`);
}

function encodeCursor(row, column) {
  return `${row[column]}:${row.id}`;
}

function decodeCursor(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !/^\d{1,16}:\d{1,16}$/.test(value)) {
    throw new PostOfficeError('分页游标无效');
  }
  const [sortAt, id] = value.split(':').map(Number);
  if (!Number.isSafeInteger(sortAt) || !Number.isSafeInteger(id)) {
    throw new PostOfficeError('分页游标无效');
  }
  return { sortAt, id };
}

function readLimit(value, config, fallback = config.pageSize) {
  if (value === undefined || value === null || value === '') return fallback;
  const limit = Number(value);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > config.maxPageSize) {
    throw new PostOfficeError('分页数量无效');
  }
  return limit;
}

function readOffset(value) {
  if (value === undefined || value === null || value === '') return 0;
  const offset = Number(value);
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100000) {
    throw new PostOfficeError('分页偏移无效');
  }
  return offset;
}

// 邮票 / 信纸的声明式规则求值。返回 null 表示未达成，否则返回“获得来源”信件 id。
function evaluateRule(rule, stats) {
  switch (rule.type) {
    case 'always':
      return {};
    case 'send_count':
      return stats.sent >= rule.n ? { letterId: stats.latestSentId } : null;
    case 'receive_count':
      return stats.received >= rule.n ? { letterId: stats.latestReceivedId } : null;
    case 'reply_count':
      return stats.replies >= rule.n ? { letterId: stats.latestReplyId } : null;
    case 'distinct_pen_pals':
      return stats.distinctPenPals >= rule.n ? {} : null;
    case 'self_letter':
      return stats.selfLetter ? {} : null;
    case 'night_delivery':
      return stats.nightDelivery ? {} : null;
    case 'month_first':
      return stats.monthLetter ? {} : null;
    case 'thread_length':
      return stats.maxThreadLength >= rule.n ? {} : null;
    default:
      return null;
  }
}

function buildSerializationContext(database, rows, viewer, now, mode = 'user') {
  const localIds = [];
  const rootIds = [];
  const senderIds = [];
  for (const row of rows) {
    const parsed = parseTrackKey(row.track_key);
    if (parsed?.source === 'local') localIds.push(parsed.sourceId);
    rootIds.push(row.root_id ?? row.id);
    senderIds.push(row.sender_id);
  }
  return {
    mode,
    viewer,
    now,
    localTracks: repository.localTrackSnapshots(database, localIds),
    threadLengths:
      mode === 'wall' ? new Map() : repository.threadLengths(database, rootIds, viewer.id, now),
    firstDeliveries: repository.firstDeliveries(database, senderIds, now),
    attachments: mode === 'wall' ? new Map() : groupAttachments(database, rows),
  };
}

function senderView(row, context) {
  const { viewer, mode } = context;
  const anonymous = Boolean(row.anon_name);
  if (mode === 'wall') {
    return {
      id: anonymous ? null : row.sender_id,
      nickname: anonymous ? row.anon_name : row.sender_nickname,
      anonymous,
    };
  }
  if (row.sender_id === viewer.id) {
    return { id: row.sender_id, nickname: row.sender_nickname, anonymous };
  }
  if (anonymous) {
    return { id: null, nickname: row.anon_name, anonymous: true };
  }
  return { id: row.sender_id, nickname: row.sender_nickname, anonymous: false };
}

function resolveTrack(row, context) {
  if (!row.track_key) return null;
  const parsed = parseTrackKey(row.track_key);
  if (!parsed) return null;
  if (parsed.source === 'local') {
    const local = context.localTracks.get(parsed.sourceId);
    if (!local) {
      return {
        key: parsed.trackKey,
        source: 'local',
        sourceId: parsed.sourceId,
        title: row.track_title || '此曲已失联',
        artist: row.track_artist || '未知艺术家',
        coverUrl: null,
        playable: false,
        reason: '此曲已失联，原件可能已被下架或清理',
        playback: null,
      };
    }
    return {
      key: parsed.trackKey,
      source: 'local',
      sourceId: parsed.sourceId,
      title: local.title,
      artist: local.artist,
      coverUrl: local.cover_path ? `/api/local/music/${parsed.sourceId}/cover` : null,
      playable: true,
      reason: null,
      playback: { kind: 'local-stream', url: `/api/local/music/${parsed.sourceId}/stream` },
    };
  }
  // 在线源推迟到播放动作发生时再解析，解析失败由播放器给出不可播提示。
  return {
    key: parsed.trackKey,
    source: 'netease',
    sourceId: parsed.sourceId,
    title: row.track_title || '未知歌曲',
    artist: row.track_artist || '未知艺术家',
    coverUrl: null,
    playable: true,
    reason: null,
    playback: { kind: 'netease-resolve', id: parsed.sourceId, level: 'standard' },
  };
}

function derivePostmarks(row, context) {
  if (row.deliver_at === null || row.deliver_at === undefined) return [];
  if (row.deliver_at > context.now) return [];
  const rootId = row.root_id ?? row.id;
  const length = context.threadLengths.get(rootId) ?? 1;
  const remarks = [];
  if (isNightDelivery(row.deliver_at)) remarks.push(POSTMARKS.find((item) => item.id === 'night'));
  if (context.firstDeliveries.get(row.sender_id) === row.deliver_at) {
    remarks.push(POSTMARKS.find((item) => item.id === 'first'));
  }
  if (length >= 3) remarks.push(POSTMARKS.find((item) => item.id === 'scroll'));
  if (row.sender_id === row.recipient_id) {
    remarks.push(POSTMARKS.find((item) => item.id === 'capsule'));
  }
  return remarks.filter(Boolean).map(({ id, name, english, glyph }) => ({
    id,
    name,
    english,
    glyph,
  }));
}

function serializeLetter(row, context) {
  const { viewer, now } = context;
  const status = effectiveStatus(row, now);
  const isSender = row.sender_id === viewer.id;
  const isRecipient = row.recipient_id === viewer.id;
  const delivered = status === 'delivered' || status === 'read';
  const recipientVisible = isRecipient && repository.isVisibleToRecipient(row, now);
  const maskRecipient = row.recipient_alias && !isRecipient;
  const stationery = row.stationery_id ? findStationery(row.stationery_id) : null;
  const stamp = row.stamp_id ? findStamp(row.stamp_id) : null;
  return {
    id: row.id,
    direction: isSender ? 'out' : isRecipient ? 'in' : 'public',
    status,
    note: row.note,
    track: resolveTrack(row, context),
    stationery: stationery
      ? { id: stationery.id, name: stationery.name, className: stationery.className }
      : null,
    stamp: stamp
      ? { id: stamp.id, name: stamp.name, english: stamp.english, glyph: stamp.glyph }
      : null,
    sender: senderView(row, context),
    recipient: maskRecipient
      ? { id: null, nickname: row.recipient_alias }
      : { id: row.recipient_id, nickname: row.recipient_nickname },
    deliverAt: row.deliver_at,
    createdAt: row.created_at,
    readAt: context.mode === 'wall' ? null : row.read_at,
    deletedAt: isRecipient ? row.deleted_at : null,
    parentId: context.mode === 'wall' ? null : row.parent_id,
    rootId: context.mode === 'wall' ? row.id : (row.root_id ?? row.id),
    threadLength: context.threadLengths.get(row.root_id ?? row.id) ?? 1,
    postmarks: derivePostmarks(row, context),
    published: {
      senderOk: row.pub_sender_ok === 1,
      recipientOk: row.pub_recipient_ok === 1,
      onWall:
        row.pub_sender_ok === 1 &&
        row.pub_recipient_ok === 1 &&
        repository.isVisibleToRecipient(row, now),
    },
    permissions:
      context.mode === 'wall'
        ? {
            edit: false,
            withdraw: false,
            reschedule: false,
            delete: false,
            restore: false,
            read: false,
            reply: recipientVisible,
            publishSender: false,
            publishRecipient: false,
          }
        : {
            edit: isSender && status === 'draft',
            withdraw: isSender && status === 'scheduled' && row.deliver_at > now,
            reschedule: isSender && status === 'scheduled' && row.deliver_at > now,
            delete: (isSender && status === 'draft') || recipientVisible,
            restore: isRecipient && row.deleted_at !== null && row.purged_at === null,
            read: recipientVisible && status === 'delivered',
            reply: recipientVisible,
            publishSender: isSender && delivered,
            publishRecipient: recipientVisible,
          },
    removedByAdmin: status === 'hidden',
    // 墙上展示不暴露附件；详情与列表只回传元数据，下载要再走鉴权接口。
    attachments: context.mode === 'wall' ? [] : (context.attachments?.get(row.id) ?? []),
  };
}

function groupAttachments(database, rows) {
  const grouped = new Map();
  const ids = rows.map((row) => row.id);
  if (!ids.length) return grouped;
  for (const row of repository.listAttachmentsForLetters(database, ids)) {
    if (!grouped.has(row.letter_id)) grouped.set(row.letter_id, []);
    grouped.get(row.letter_id).push(serializeAttachment(row));
  }
  return grouped;
}

function createPostOfficeService({
  database,
  config = createPostOfficeConfig(),
  logger,
  clock = () => Date.now(),
} = {}) {
  const now = () => clock();
  const attachmentStore = createAttachmentStore({ database, config, clock: now, logger });
  const friends = createFriendsRepository(database);

  function limitsFromDatabase() {
    const stored = repository.readConfig(database);
    const limits = {};
    for (const [name, key] of Object.entries(config.configKeys)) {
      const parsed = validateLimitValue(name, stored[key]);
      limits[name] = parsed ?? config.limits[name];
    }
    return limits;
  }

  function quotaState(userId, nowMs) {
    const limits = limitsFromDatabase();
    const since = startOfDay(nowMs);
    const sentToday = repository.countSentSince(database, userId, since);
    const inFlight = repository.countInFlight(database, userId, nowMs);
    return {
      limits,
      sentToday,
      inFlight,
      remainingToday: Math.max(0, limits.dailySendLimit - sentToday),
    };
  }

  function assertQuota(userId, recipientId, nowMs, scheduled) {
    const limits = limitsFromDatabase();
    const since = startOfDay(nowMs);
    const sentToday = repository.countSentSince(database, userId, since);
    if (sentToday >= limits.dailySendLimit) {
      throw new PostOfficeError(`今天已经寄出 ${limits.dailySendLimit} 封信，明天再来吧`, 429);
    }
    const toRecipient = repository.countSentToRecipientSince(database, userId, recipientId, since);
    if (toRecipient >= limits.dailyRecipientLimit) {
      throw new PostOfficeError(
        `今天已经给这位笔友寄了 ${limits.dailyRecipientLimit} 封信，先等回信吧`,
        429,
      );
    }
    if (scheduled) {
      const inFlight = repository.countInFlight(database, userId, nowMs);
      if (inFlight >= limits.inFlightLimit) {
        throw new PostOfficeError(
          `在途信件已达 ${limits.inFlightLimit} 封上限，请等待送达或先撤回`,
          429,
        );
      }
    }
    return limits;
  }

  function assertRecipient(user, recipientId, { checkBlock = true } = {}) {
    if (recipientId !== user.id && !friends.hasFriend(user.id, recipientId)) {
      throw new PostOfficeError('只能给好友寄信，请先在用户页添加好友', 403);
    }
    const recipient = findUserById(database, recipientId);
    if (!recipient || recipient.status !== 'active') {
      throw new PostOfficeError('收件人不存在或账号已停用', 404);
    }
    if (
      checkBlock &&
      recipientId !== user.id &&
      repository.isBlocked(database, recipientId, user.id)
    ) {
      throw new PostOfficeError('对方设置了拒收，这封信暂时寄不出去', 403);
    }
    return recipient;
  }

  function resolveStationeryId(user, value) {
    if (value === undefined || value === null || value === '') return null;
    if (typeof value !== 'string') throw new PostOfficeError('信纸格式无效');
    const stationery = findStationery(value);
    if (!stationery) throw new PostOfficeError('信纸不存在');
    if (value !== 'plain' && !repository.hasStationery(database, user.id, value)) {
      throw new PostOfficeError('这张信纸还没有解锁', 403);
    }
    return value;
  }

  function resolveStampId(user, value) {
    if (value === undefined || value === null || value === '') return null;
    if (typeof value !== 'string') throw new PostOfficeError('邮票格式无效');
    const stamp = findStamp(value);
    if (!stamp) throw new PostOfficeError('邮票不存在');
    if (!repository.hasStamp(database, user.id, value)) {
      throw new PostOfficeError('还没有获得这张邮票', 403);
    }
    return value;
  }

  function resolveTrackInput(body, parent) {
    const raw = body.trackKey === undefined ? (parent?.track_key ?? null) : body.trackKey;
    if (raw === null || raw === '') {
      return { trackKey: null, trackTitle: null, trackArtist: null };
    }
    const parsed = parseTrackKey(raw);
    if (!parsed) throw new PostOfficeError('歌曲标识无效，应为“来源:编号”');
    if (parsed.source === 'local') {
      const snapshot = repository
        .localTrackSnapshots(database, [parsed.sourceId])
        .get(parsed.sourceId);
      if (!snapshot) throw new PostOfficeError('这首本地音乐不存在', 404);
      return {
        trackKey: parsed.trackKey,
        trackTitle: snapshot.title,
        trackArtist: snapshot.artist,
      };
    }
    const title = readOptionalText(
      body.trackTitle === undefined ? parent?.track_title : body.trackTitle,
      '歌曲标题',
    );
    const artist = readOptionalText(
      body.trackArtist === undefined ? parent?.track_artist : body.trackArtist,
      '歌手名',
    );
    return { trackKey: parsed.trackKey, trackTitle: title, trackArtist: artist };
  }

  function settleCollection(userId, nowMs) {
    const stats = repository.collectionStats(database, userId, nowMs, startOfMonth(nowMs));
    for (const stamp of STAMPS) {
      const matched = evaluateRule(stamp.rule, stats);
      if (matched) {
        repository.grantStamp(database, userId, stamp.id, matched.letterId ?? null, nowMs);
      }
    }
    for (const stationery of STATIONERY) {
      if (evaluateRule(stationery.rule, stats)) {
        repository.grantStationery(database, userId, stationery.id, nowMs);
      }
    }
    return stats;
  }

  function serializeRows(rows, viewer, mode = 'user', nowMs = now()) {
    const context = buildSerializationContext(database, rows, viewer, nowMs, mode);
    return rows.map((row) => serializeLetter(row, context));
  }

  function serializeOne(row, viewer) {
    return serializeRows([row], viewer)[0];
  }

  function findOrThrow(letterId) {
    const row = repository.findLetter(database, letterId);
    if (!row) throw new PostOfficeError('信件不存在', 404);
    return row;
  }

  function deliverableLetter(row, user) {
    if (!row.track_key) throw new PostOfficeError('请先选择一首要寄出的歌曲');
    const track = parseTrackKey(row.track_key);
    if (!track) throw new PostOfficeError('歌曲标识无效');
    if (track.source === 'local') {
      const snapshot = repository
        .localTrackSnapshots(database, [track.sourceId])
        .get(track.sourceId);
      if (!snapshot) throw new PostOfficeError('这首本地音乐已经不存在', 400);
    }
    const recipient = assertRecipient(user, row.recipient_id);
    resolveStationeryId(user, row.stationery_id);
    resolveStampId(user, row.stamp_id);
    return recipient;
  }

  function syncAttachments(user, letterId, attachmentIds) {
    if (attachmentIds === undefined) return;
    try {
      attachmentStore.syncLetterAttachments(user, letterId, attachmentIds);
    } catch (error) {
      if (error instanceof AttachmentError) throw new PostOfficeError(error.message, error.status);
      throw error;
    }
  }

  function createLetter(user, body = {}) {
    const nowMs = now();
    let recipientId = null;
    let parent = null;
    if (body.parentId !== undefined && body.parentId !== null) {
      parent = findOrThrow(readId(body.parentId, '回信目标无效'));
      if (parent.recipient_id !== user.id || !repository.isVisibleToRecipient(parent, nowMs)) {
        throw new PostOfficeError('原信不存在或还没有送达', 404);
      }
      recipientId = parent.sender_id;
    } else {
      recipientId = readId(body.recipientId, '收件人无效');
    }
    const action = body.action === 'draft' ? 'draft' : 'send';
    const recipient = assertRecipient(user, recipientId, {
      // 草稿仅寄件人可见，实际发送时再检查对方是否拒收。
      checkBlock: action === 'send',
    });
    const note = sanitizeNote(body.note, config.noteMaxLength);
    const track = resolveTrackInput(body, parent);
    const stationeryId = resolveStationeryId(user, body.stationeryId);
    const stampId = resolveStampId(user, body.stampId);
    const anonymous = readBoolean(body.anonymous, false);
    const requestedAt =
      body.deliverAt === undefined || body.deliverAt === null
        ? null
        : readTimestamp(body.deliverAt);

    let status = 'draft';
    let deliverAt = requestedAt;
    if (action === 'send') {
      if (!track.trackKey) throw new PostOfficeError('请选择要寄出的歌曲');
      if (recipient.id === user.id) {
        if (requestedAt === null) {
          throw new PostOfficeError('写给自己的时光信必须选择未来送达时间');
        }
        assertDeliveryWindow(requestedAt, nowMs, config);
        status = 'scheduled';
        deliverAt = requestedAt;
      } else if (requestedAt !== null) {
        assertDeliveryWindow(requestedAt, nowMs, config);
        status = 'scheduled';
      } else {
        status = 'delivered';
        deliverAt = nowMs;
      }
      assertTransition('draft', status);
    }

    const row = database
      .transaction(() => {
        if (action === 'send') assertQuota(user.id, recipient.id, nowMs, status === 'scheduled');
        const created = repository.createLetter(database, {
          senderId: user.id,
          recipientId: recipient.id,
          parentId: parent?.id ?? null,
          rootId: parent ? (parent.root_id ?? parent.id) : null,
          trackKey: track.trackKey,
          trackTitle: track.trackTitle,
          trackArtist: track.trackArtist,
          note,
          stationeryId,
          stampId,
          anonName: parent?.recipient_alias ?? (anonymous ? randomAnonymousName() : null),
          recipientAlias: parent?.anon_name ?? null,
          deliverAt,
          status,
          createdAt: nowMs,
          updatedAt: nowMs,
        });
        syncAttachments(user, created.id, body.attachmentIds);
        if (action === 'send')
          repository.recordSend(database, user.id, recipient.id, nowMs, startOfDay(nowMs));
        if (status === 'delivered') settleCollection(user.id, nowMs);
        return created;
      })
      .immediate();

    attachmentStore.flushCleanup();
    return serializeOne(row, user);
  }

  function buildDraftChanges(user, row, body) {
    const changes = {};
    if (body.recipientId !== undefined) {
      const recipientId = readId(body.recipientId, '收件人无效');
      if (row.root_id !== null && recipientId !== row.recipient_id) {
        throw new PostOfficeError('回信的收件人不能更改');
      }
      assertRecipient(user, recipientId, { checkBlock: false });
      changes.recipientId = recipientId;
    }
    if (body.trackKey !== undefined) {
      const track = resolveTrackInput(body, null);
      changes.trackKey = track.trackKey;
      changes.trackTitle = track.trackTitle;
      changes.trackArtist = track.trackArtist;
    } else if (body.trackTitle !== undefined || body.trackArtist !== undefined) {
      changes.trackTitle = readOptionalText(body.trackTitle, '歌曲标题');
      changes.trackArtist = readOptionalText(body.trackArtist, '歌手名');
    }
    if (body.note !== undefined) {
      changes.note = sanitizeNote(body.note, config.noteMaxLength);
    }
    if (body.stationeryId !== undefined) {
      changes.stationeryId = resolveStationeryId(user, body.stationeryId);
    }
    if (body.stampId !== undefined) {
      changes.stampId = resolveStampId(user, body.stampId);
    }
    if (body.anonymous !== undefined) {
      const inheritedAlias =
        row.parent_id === null
          ? null
          : repository.findLetter(database, row.parent_id)?.recipient_alias;
      const anonymous = readBoolean(body.anonymous);
      changes.anonName =
        inheritedAlias ?? (anonymous ? (row.anon_name ?? randomAnonymousName()) : null);
    }
    if (body.deliverAt !== undefined) {
      changes.deliverAt = body.deliverAt === null ? null : readTimestamp(body.deliverAt);
    }
    return changes;
  }

  function projectRow(row, changes) {
    // 数据库行使用 snake_case，草稿改动是 camelCase；统一成一份“候选行”再校验。
    const projected = { ...row };
    const mapping = {
      recipientId: 'recipient_id',
      trackKey: 'track_key',
      trackTitle: 'track_title',
      trackArtist: 'track_artist',
      note: 'note',
      stationeryId: 'stationery_id',
      stampId: 'stamp_id',
      anonName: 'anon_name',
      deliverAt: 'deliver_at',
    };
    for (const [source, target] of Object.entries(mapping)) {
      if (changes[source] !== undefined) projected[target] = changes[source];
    }
    return projected;
  }

  function sendDraft(row, user, changes, nowMs) {
    const candidate = projectRow(row, changes);
    const recipient = deliverableLetter(candidate, user);

    let deliverAt = changes.deliverAt !== undefined ? changes.deliverAt : row.deliver_at;
    let status = 'delivered';

    if (recipient.id === user.id) {
      if (deliverAt === null) {
        throw new PostOfficeError('写给自己的时光信必须选择未来送达时间');
      }
      assertDeliveryWindow(deliverAt, nowMs, config);
      status = 'scheduled';
    } else if (deliverAt !== null && deliverAt >= nowMs + config.minDelayMs) {
      assertDeliveryWindow(deliverAt, nowMs, config);
      status = 'scheduled';
    } else if (deliverAt !== null && deliverAt > nowMs) {
      throw new PostOfficeError('定时投递至少需要 60 秒后送达');
    } else {
      deliverAt = nowMs;
    }

    assertQuota(user.id, recipient.id, nowMs, status === 'scheduled');
    assertTransition('draft', status);

    const updated = repository.updateLetter(database, row.id, {
      ...changes,
      status,
      deliverAt,
      updatedAt: nowMs,
    });
    repository.recordSend(database, user.id, recipient.id, nowMs, startOfDay(nowMs));
    if (status === 'delivered') settleCollection(user.id, nowMs);
    return updated;
  }

  const updateLetterTransaction = database.transaction((user, letterId, body) => {
    const row = findOrThrow(letterId);
    if (row.status === 'hidden') throw new PostOfficeError('信件不存在', 404);
    const nowMs = now();
    const isSender = row.sender_id === user.id;
    const isRecipient = row.recipient_id === user.id;
    if (!isSender && !(isRecipient && repository.isVisibleToRecipient(row, nowMs))) {
      throw new PostOfficeError('信件不存在', 404);
    }

    const status = effectiveStatus(row, nowMs);
    const consent = {};
    if (isSender && typeof body.pubSenderOk === 'boolean') {
      consent.pubSenderOk = body.pubSenderOk;
    }
    if (
      isRecipient &&
      repository.isVisibleToRecipient(row, nowMs) &&
      typeof body.pubRecipientOk === 'boolean'
    ) {
      consent.pubRecipientOk = body.pubRecipientOk;
    }

    if (status === 'draft') {
      const changes = { ...buildDraftChanges(user, row, body), ...consent };
      syncAttachments(user, row.id, body.attachmentIds);
      const updated =
        body.send === true
          ? sendDraft(row, user, changes, nowMs)
          : repository.updateLetter(database, row.id, { ...changes, updatedAt: nowMs });
      return serializeOne(updated, user);
    }

    if (status === 'scheduled' && isSender && row.deliver_at > nowMs) {
      const forbidden = ['trackKey', 'note', 'recipientId', 'stationeryId', 'stampId', 'anonymous'];
      if (forbidden.some((key) => body[key] !== undefined)) {
        throw new PostOfficeError('已预约的信件只能改期或撤回，不能改写内容', 409);
      }
      if (body.withdraw === true) {
        assertTransition('scheduled', 'draft');
        const updated = repository.updateLetter(database, row.id, {
          ...consent,
          status: 'draft',
          deliverAt: null,
          pubSenderOk: false,
          pubRecipientOk: false,
          updatedAt: nowMs,
        });
        return serializeOne(updated, user);
      }
      if (body.deliverAt !== undefined) {
        const deliverAt = readTimestamp(body.deliverAt);
        assertDeliveryWindow(deliverAt, nowMs, config);
        assertTransition('scheduled', 'scheduled');
        const updated = repository.updateLetter(database, row.id, {
          ...consent,
          deliverAt,
          updatedAt: nowMs,
        });
        return serializeOne(updated, user);
      }
      if (Object.keys(consent).length > 0) {
        const updated = repository.updateLetter(database, row.id, {
          ...consent,
          updatedAt: nowMs,
        });
        return serializeOne(updated, user);
      }
      return serializeOne(row, user);
    }

    // 已送达 / 已读：只允许双方各自切换“是否同意上墙”。
    const forbidden = [
      'trackKey',
      'note',
      'recipientId',
      'stationeryId',
      'stampId',
      'deliverAt',
      'withdraw',
      'send',
      'anonymous',
      'attachmentIds',
    ];
    if (forbidden.some((key) => body[key] !== undefined)) {
      throw new PostOfficeError('信件已经送达，不能再改写内容', 409);
    }
    if (Object.keys(consent).length === 0) {
      throw new PostOfficeError('没有可更新的内容', 400);
    }
    const updated = repository.updateLetter(database, row.id, {
      ...consent,
      updatedAt: nowMs,
    });
    return serializeOne(updated, user);
  });

  function updateLetter(user, letterId, body = {}) {
    // 状态校验与修改持有同一把写锁，其他连接无法同时寄出或改写这封草稿。
    const letter = updateLetterTransaction.immediate(user, letterId, body);
    attachmentStore.flushCleanup();
    return letter;
  }

  const deleteLetterTransaction = database.transaction((user, letterId) => {
    const row = findOrThrow(letterId);
    const nowMs = now();
    if (row.status === 'hidden') throw new PostOfficeError('信件不存在', 404);
    if (row.sender_id === user.id && (row.recipient_id !== user.id || row.status === 'draft')) {
      if (row.status !== 'draft') {
        throw new PostOfficeError('已寄出的信件不能删除；预约中的信请先撤回为草稿', 409);
      }
      repository.deleteLetter(database, row.id);
      return { deleted: true, mode: 'hard' };
    }
    if (row.recipient_id === user.id) {
      if (!repository.isVisibleToRecipient(row, nowMs)) {
        throw new PostOfficeError('信件不存在', 404);
      }
      repository.updateLetter(database, row.id, {
        deletedAt: nowMs,
        pubRecipientOk: false,
        updatedAt: nowMs,
      });
      return { deleted: true, mode: 'soft' };
    }
    throw new PostOfficeError('信件不存在', 404);
  });

  function deleteLetter(user, letterId) {
    const result = deleteLetterTransaction.immediate(user, letterId);
    if (result.mode === 'hard') attachmentStore.flushCleanup();
    return result;
  }

  const markReadTransaction = database.transaction((user, letterId) => {
    const row = findOrThrow(letterId);
    const nowMs = now();
    if (row.recipient_id !== user.id || !repository.isVisibleToRecipient(row, nowMs)) {
      throw new PostOfficeError('信件不存在', 404);
    }
    if (row.read_at !== null) {
      return { letter: serializeOne(row, user), stampsGained: [] };
    }
    const before = new Set(
      repository.listUserStamps(database, user.id).map((stamp) => stamp.stamp_id),
    );
    const updated = repository.updateLetter(database, row.id, {
      readAt: nowMs,
      status: 'read',
      updatedAt: nowMs,
    });
    settleCollection(user.id, nowMs);
    const stampsGained = repository
      .listUserStamps(database, user.id)
      .map((stamp) => stamp.stamp_id)
      .filter((id) => !before.has(id));
    return { letter: serializeOne(updated, user), stampsGained };
  });

  function markRead(user, letterId) {
    return markReadTransaction.immediate(user, letterId);
  }

  function getLetter(user, letterId) {
    const row = findOrThrow(letterId);
    const nowMs = now();
    const isSender = row.sender_id === user.id;
    const isRecipient = row.recipient_id === user.id;
    if (!isSender && !(isRecipient && repository.isVisibleToRecipient(row, nowMs))) {
      throw new PostOfficeError('信件不存在', 404);
    }
    return serializeOne(row, user);
  }

  function listInbox(user, query = {}) {
    const nowMs = now();
    const limit = readLimit(query.limit, config);
    const rows = repository.listInbox(database, user.id, {
      now: nowMs,
      limit,
      cursor: decodeCursor(query.cursor),
      unreadOnly: query.unread === '1' || query.unread === 'true',
      penPalId: query.penPalId ? readId(query.penPalId, '笔友 ID 无效') : null,
      source: ['local', 'netease'].includes(query.source) ? query.source : null,
    });
    return {
      letters: serializeRows(rows, user),
      nextCursor: rows.length === limit ? encodeCursor(rows[rows.length - 1], 'deliver_at') : null,
      unread: repository.countInboxUnread(database, user.id, nowMs),
    };
  }

  function listOutbox(user, query = {}) {
    const nowMs = now();
    const limit = readLimit(query.limit, config);
    const status = ['draft', 'scheduled', 'delivered', 'read', 'hidden'].includes(query.status)
      ? query.status
      : null;
    const rows = repository.listOutbox(database, user.id, {
      now: nowMs,
      limit,
      cursor: decodeCursor(query.cursor),
      status,
    });
    return {
      letters: serializeRows(rows, user, 'user', nowMs),
      nextCursor: rows.length === limit ? encodeCursor(rows[rows.length - 1], 'created_at') : null,
      counts: repository.countOutboxByStatus(database, user.id, nowMs),
    };
  }

  function getOverview(user) {
    const nowMs = now();
    const unread = repository.countInboxUnread(database, user.id, nowMs);
    const outbox = repository.countOutboxByStatus(database, user.id, nowMs);
    const quota = quotaState(user.id, nowMs);
    settleCollection(user.id, nowMs);
    const stamps = repository.listUserStamps(database, user.id);
    const stationery = repository.listUserStationery(database, user.id);
    return {
      userId: user.id,
      unread,
      outbox,
      // 每日定额固定 20 封：直接回传上限与剩余，前端不再自己算。
      quota: { ...quota, dailyLimit: quota.limits.dailySendLimit },
      notifyInApp: getSettings(user.id).notifyInApp,
      collection: {
        stamps: stamps.length,
        stationery: stationery.length,
        totalStamps: STAMPS.length,
        totalStationery: STATIONERY.length,
      },
    };
  }

  function listThread(user, rootId) {
    const nowMs = now();
    const rows = repository.listThread(database, rootId, user.id, nowMs);
    if (rows.length === 0) throw new PostOfficeError('往来长卷不存在', 404);
    return {
      rootId,
      letters: serializeRows(rows, user),
      length: rows.length,
    };
  }

  function listPenPals(user) {
    const nowMs = now();
    const sent = repository.listPenPalsSent(database, user.id, nowMs);
    const received = repository.listPenPalsReceived(database, user.id, nowMs);
    const entries = new Map();
    for (const row of sent) {
      entries.set(row.user_id, {
        userId: row.user_id,
        sent: row.count,
        received: 0,
        anonymousSent: row.anonymous_count,
        anonymousReceived: 0,
        firstAt: row.first_at,
        lastAt: row.last_at,
      });
    }
    for (const row of received) {
      const entry = entries.get(row.user_id) || {
        userId: row.user_id,
        sent: 0,
        received: 0,
        anonymousSent: 0,
        anonymousReceived: 0,
        firstAt: row.first_at,
        lastAt: row.last_at,
      };
      entry.received = row.count;
      entry.anonymousReceived = row.anonymous_count;
      entry.firstAt = Math.min(entry.firstAt ?? row.first_at, row.first_at);
      entry.lastAt = Math.max(entry.lastAt ?? row.last_at, row.last_at);
      entries.set(row.user_id, entry);
    }
    const users = new Map(
      repository
        .listUsersByIds(
          database,
          [...entries.keys()].filter((id) => id !== null),
        )
        .map((row) => [row.id, row]),
    );
    const penPals = [...entries.values()]
      .map((entry) => {
        const profile = users.get(entry.userId);
        // 匿名对方的往来只汇总为一个独立条目，不和已知好友身份关联。
        const hiddenIdentity = entry.userId === null;
        return {
          ...entry,
          nickname: hiddenIdentity ? '神秘笔友' : (profile?.nickname ?? '未知成员'),
          hiddenIdentity,
        };
      })
      .sort((left, right) => (right.lastAt ?? 0) - (left.lastAt ?? 0));
    return { penPals };
  }

  function listWall(user, query = {}) {
    const limit = readLimit(query.limit, config, config.wallPageSize);
    const rows = repository.listWall(database, {
      now: now(),
      limit,
      cursor: decodeCursor(query.cursor),
    });
    return {
      letters: serializeRows(rows, user, 'wall'),
      nextCursor: rows.length === limit ? encodeCursor(rows[rows.length - 1], 'deliver_at') : null,
    };
  }

  function search(user, query = {}) {
    const keyword = typeof query.q === 'string' ? query.q.trim() : '';
    if (!keyword) throw new PostOfficeError('请输入检索关键词');
    if ([...keyword].length > 100) throw new PostOfficeError('检索关键词过长');
    const limit = readLimit(query.limit, config);
    const rows = repository.searchLetters(database, user.id, {
      now: now(),
      limit,
      cursor: decodeCursor(query.cursor),
      pattern: `%${escapeLike(keyword)}%`,
    });
    return {
      letters: serializeRows(rows, user),
      nextCursor:
        rows.length === limit
          ? `${rows[rows.length - 1].deliver_at ?? rows[rows.length - 1].created_at}:${rows[rows.length - 1].id}`
          : null,
    };
  }

  function getCollection(user) {
    const nowMs = now();
    const stats = settleCollection(user.id, nowMs);
    const stamps = new Map(
      repository.listUserStamps(database, user.id).map((row) => [row.stamp_id, row]),
    );
    const stationery = new Map(
      repository.listUserStationery(database, user.id).map((row) => [row.stationery_id, row]),
    );
    return {
      stamps: STAMPS.map((stamp) => ({
        id: stamp.id,
        name: stamp.name,
        english: stamp.english,
        glyph: stamp.glyph,
        rule: stamp.rule,
        acquired: stamps.has(stamp.id),
        acquiredAt: stamps.get(stamp.id)?.acquired_at ?? null,
        letterId: stamps.get(stamp.id)?.letter_id ?? null,
      })),
      stationery: STATIONERY.map((item) => ({
        id: item.id,
        name: item.name,
        english: item.english,
        className: item.className,
        rule: item.rule,
        unlocked: stationery.has(item.id),
        acquiredAt: stationery.get(item.id)?.acquired_at ?? null,
      })),
      postmarks: POSTMARKS,
      stats: {
        sent: stats.sent,
        received: stats.received,
        replies: stats.replies,
        distinctPenPals: stats.distinctPenPals,
        maxThreadLength: stats.maxThreadLength,
      },
    };
  }

  function listMembers(user) {
    const blockedIds = new Set(repository.listBlocks(database, user.id).map((row) => row.user_id));
    return {
      members: friends.listFriends(user.id).map(({ userId, nickname }) => ({
        id: userId,
        nickname,
        blocked: blockedIds.has(userId),
      })),
    };
  }

  function listTrash(user) {
    const before = now() - config.trashRetentionMs;
    return {
      letters: serializeRows(repository.listTrash(database, user.id, before), user),
      retentionDays: Math.round(config.trashRetentionMs / (24 * 60 * 60 * 1000)),
    };
  }

  function restoreTrash(user, letterId) {
    const nowMs = now();
    if (
      !repository.restoreTrash(database, user.id, letterId, nowMs - config.trashRetentionMs, nowMs)
    ) {
      throw new PostOfficeError('回收站中没有这封信', 404);
    }
    return { restored: true };
  }

  function purgeTrash(user, letterId) {
    const nowMs = now();
    if (
      !repository.purgeTrash(database, user.id, letterId, nowMs - config.trashRetentionMs, nowMs)
    ) {
      throw new PostOfficeError('回收站中没有这封信', 404);
    }
    return { deleted: true };
  }

  async function uploadAttachments(user, files) {
    try {
      return await attachmentStore.save(user, files);
    } catch (error) {
      if (error instanceof AttachmentError) throw new PostOfficeError(error.message, error.status);
      throw error;
    }
  }

  function deletePendingAttachment(user, attachmentId) {
    try {
      return attachmentStore.removePending(user, attachmentId);
    } catch (error) {
      if (error instanceof AttachmentError) throw new PostOfficeError(error.message, error.status);
      throw error;
    }
  }

  function attachmentForDownload(user, attachmentId) {
    try {
      const row = attachmentStore.getForDownload(user, attachmentId);
      return { row, filePath: attachmentStore.filePathOf(row) };
    } catch (error) {
      if (error instanceof AttachmentError) throw new PostOfficeError(error.message, error.status);
      throw error;
    }
  }

  function defaultSettings() {
    return {
      notifyInApp: config.notifyInApp,
      // 城市只用于笔友航线里程统计；不填也能正常收发信。
      cityId: null,
    };
  }

  function getSettings(userId) {
    const row = repository.readSettings(database, userId);
    if (!row) return defaultSettings();
    try {
      const parsed = JSON.parse(row.settings_json);
      return {
        notifyInApp:
          typeof parsed?.notifyInApp === 'boolean' ? parsed.notifyInApp : config.notifyInApp,
        cityId:
          typeof parsed?.cityId === 'string' && findCity(parsed.cityId) ? parsed.cityId : null,
      };
    } catch {
      return defaultSettings();
    }
  }

  function saveSettings(user, body = {}) {
    const allowed = new Set(['notifyInApp', 'cityId']);
    const updates = {};
    for (const [key, value] of Object.entries(body)) {
      if (!allowed.has(key)) throw new PostOfficeError('设置项无效');
      if (key === 'cityId') {
        if (value === null || value === '') {
          updates.cityId = null;
          continue;
        }
        if (typeof value !== 'string' || !findCity(value)) {
          throw new PostOfficeError('城市不存在，请从列表里选择');
        }
        updates.cityId = value;
        continue;
      }
      if (typeof value !== 'boolean') throw new PostOfficeError('设置项必须是布尔值');
      updates[key] = value;
    }
    if (Object.keys(updates).length === 0) {
      throw new PostOfficeError('没有可保存的设置');
    }
    const settings = { ...getSettings(user.id), ...updates };
    repository.writeSettings(database, user.id, settings, now());
    return settings;
  }

  function listCities() {
    return {
      cities: CITIES.map(({ id, name, country, lat, lon }) => ({ id, name, country, lat, lon })),
    };
  }

  // 取某人的城市，未设置时返回 null。
  function cityOf(userId) {
    return findCity(getSettings(userId).cityId);
  }

  // 笔友航线：两人之间的全部信件 + 里程/次数/城市统计，供前端画连线图。
  function penPalRoute(user, penPalId) {
    const targetId = readId(penPalId, '笔友 ID 无效');
    if (targetId === user.id) throw new PostOfficeError('不能查看自己的航线', 400);
    const target = findUserById(database, targetId);
    if (!target || target.status !== 'active') throw new PostOfficeError('笔友航线不存在', 404);

    const rows = repository.listLettersBetween(database, user.id, targetId, now());
    // 没有可见往来时统一返回相同结果，避免用 ID 探测成员。
    if (rows.length === 0) throw new PostOfficeError('笔友航线不存在', 404);
    const mine = cityOf(user.id);
    const theirs = cityOf(targetId);
    const segmentKm = mine && theirs ? haversineKm(mine, theirs) : 0;
    const cities = new Set();
    const countries = new Set();
    for (const city of [mine, theirs]) {
      if (!city) continue;
      cities.add(city.name);
      countries.add(city.country);
    }

    const letters = rows.map((row) => ({
      id: row.id,
      direction: row.sender_id === user.id ? 'out' : 'in',
      note: row.note,
      trackTitle: row.track_title,
      trackArtist: row.track_artist,
      deliverAt: row.deliver_at,
      distanceKm: segmentKm,
    }));

    return {
      penPal: { id: target.id, nickname: target.nickname },
      me: {
        city: mine
          ? { id: mine.id, name: mine.name, country: mine.country, lat: mine.lat, lon: mine.lon }
          : null,
      },
      penPalCity: theirs
        ? {
            id: theirs.id,
            name: theirs.name,
            country: theirs.country,
            lat: theirs.lat,
            lon: theirs.lon,
          }
        : null,
      missingCity: { me: !mine, penPal: !theirs },
      stats: {
        letters: rows.length,
        distanceKm: Math.round(segmentKm * rows.length),
        cities: cities.size,
        countries: countries.size,
        firstAt: rows.length ? rows[rows.length - 1].deliver_at : null,
        lastAt: rows.length ? rows[0].deliver_at : null,
      },
      letters: letters.slice(0, 10),
    };
  }

  function listBlocks(user) {
    return {
      blocks: repository.listBlocks(database, user.id).map((row) => ({
        id: row.user_id,
        nickname: row.nickname,
        createdAt: row.created_at,
      })),
    };
  }

  function blockUser(user, targetId) {
    const id = readId(targetId, '成员 ID 无效');
    if (id === user.id) throw new PostOfficeError('不能拒收自己的信');
    if (!friends.hasFriend(user.id, id)) {
      throw new PostOfficeError('成员不存在', 404);
    }
    repository.addBlock(database, user.id, id, now());
    return { blocked: true, userId: id };
  }

  function unblockUser(user, targetId) {
    const id = readId(targetId, '成员 ID 无效');
    const removed = repository.removeBlock(database, user.id, id);
    return { blocked: false, userId: id, removed };
  }

  return {
    attachmentForDownload,
    blockUser,
    createLetter,
    deletePendingAttachment,
    deleteLetter,
    getCollection,
    getLetter,
    getOverview,
    getSettings,
    listBlocks,
    listCities,
    listInbox,
    listMembers,
    listOutbox,
    listPenPals,
    penPalRoute,
    listThread,
    listTrash,
    listWall,
    markRead,
    purgeTrash,
    restoreTrash,
    saveSettings,
    search,
    unblockUser,
    updateLetter,
    uploadAttachments,
  };
}

module.exports = {
  PostOfficeError,
  TRACK_KEY_PATTERN,
  assertTransition,
  createPostOfficeService,
  decodeCursor,
  effectiveStatus,
  encodeCursor,
  evaluateRule,
  isNightDelivery,
  parseTrackKey,
  sanitizeNote,
  serializeLetter,
};
