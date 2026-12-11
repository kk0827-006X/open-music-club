const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { createDanmakuRepository } = require('../db/danmaku');
const { findMusicById } = require('../db/localMusic');
const { findUserById } = require('../db/users');
const { resolveStoredPath } = require('./localMusic.service');
const { validateDanmakuMedia } = require('./danmakuMedia');

const SOURCE_TYPES = new Set(['local', 'netease']);
const MESSAGE_TYPES = new Set(['text', 'image', 'voice']);
const MAX_POSITION_MS = 24 * 60 * 60 * 1000;
const PAST_WINDOW_MS = 5_000;
const FUTURE_WINDOW_MS = 15_000;
const SEND_COOLDOWN_MS = 2_000;
const RESERVATION_DELAY_MS = 60_000;
const CLEANUP_RETRY_MS = 60_000;
const CLEANUP_BATCH_SIZE = 64;
const MEDIA_NAME =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(?:jpg|png|webp|wav)$/;

class DanmakuError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function parseInteger(value, minimum = 1, maximum = Number.MAX_SAFE_INTEGER) {
  if (typeof value === 'string' && /^(?:0|[1-9]\d*)$/.test(value)) value = Number(value);
  return Number.isSafeInteger(value) && value >= minimum && value <= maximum ? value : null;
}

function readTarget({ source, sourceId, positionMs }) {
  const id = parseInteger(sourceId);
  if (!SOURCE_TYPES.has(source) || id === null) throw new DanmakuError('歌曲标识无效');
  const position = parseInteger(positionMs, 0, MAX_POSITION_MS);
  if (position === null) throw new DanmakuError('弹幕进度无效');
  return { source, sourceId: String(id), positionMs: position };
}

function readContent(value, kind) {
  if (value !== undefined && typeof value !== 'string') throw new DanmakuError('弹幕内容无效');
  const content = (value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  if (kind === 'text' && !content) throw new DanmakuError('弹幕内容不能为空');
  if (Array.from(content).length > 60) throw new DanmakuError('弹幕最长 60 个字符');
  return content;
}

function toMessage(row, userId) {
  return {
    id: row.id,
    content: row.content,
    kind: row.kind,
    nickname: row.nickname,
    mine: row.user_id === userId,
    positionMs: row.position_ms,
    mediaUrl: row.media_name ? `/api/me/danmaku/${row.id}/media` : null,
    mediaDurationMs: row.media_duration_ms,
  };
}

function createDanmakuService({ database, storageRoot, logger = console, now = Date.now }) {
  const repository = createDanmakuRepository(database);
  const directory = resolveStoredPath(storageRoot, 'danmaku');

  function assertTrackExists({ source, sourceId }) {
    if (source === 'local' && !findMusicById(database, sourceId))
      throw new DanmakuError('音乐不存在', 404);
  }

  function filePath(name) {
    if (typeof name !== 'string' || !MEDIA_NAME.test(name))
      throw new DanmakuError('弹幕媒体不存在', 404);
    const directoryStat = fs.lstatSync(directory, { throwIfNoEntry: false });
    if (directoryStat && !directoryStat.isDirectory()) throw new Error('弹幕媒体存储目录无效');
    return resolveStoredPath(directory, name);
  }

  // 持锁检查并移除任务，避免另一个进程同时发布或清理同一媒体。
  const collectMedia = database.transaction(() => {
    const time = now();
    for (const { media_name: name } of repository.dueMedia(time, CLEANUP_BATCH_SIZE)) {
      try {
        try {
          fs.unlinkSync(filePath(name));
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
        repository.releaseMedia(name);
      } catch {
        repository.deferMedia(name, time + CLEANUP_RETRY_MS);
        logger.warn?.({ event: 'danmaku_media_cleanup_failed' });
      }
    }
  });

  function drainMedia() {
    try {
      collectMedia.immediate();
    } catch {
      logger.warn?.({ event: 'danmaku_media_cleanup_deferred' });
    }
  }

  const createMessage = database.transaction((fields, file) => {
    const user = findUserById(database, fields.userId);
    if (user?.status !== 'active') throw new DanmakuError('请先登录', 401);
    assertTrackExists(fields);
    const allowed = repository.advanceSendState({
      userId: fields.userId,
      now: now(),
      cooldown: SEND_COOLDOWN_MS,
    });
    if (!allowed) throw new DanmakuError('发送太快，请稍后再试', 429);
    if (file) {
      // 提交成功后预约随事务删除；中间任一步失败时预约仍可用于回收文件。
      if (!repository.releaseMedia(fields.mediaName)) throw new Error('弹幕媒体预约已失效');
      const target = filePath(fields.mediaName);
      fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
      fs.writeFileSync(target, file.buffer, { flag: 'wx', mode: 0o600 });
    }
    return toMessage({ ...repository.insert(fields), nickname: user.nickname }, fields.userId);
  });

  async function send({ userId, fields, file }) {
    const target = readTarget(fields);
    const { kind = 'text' } = fields;
    if (!MESSAGE_TYPES.has(kind)) throw new DanmakuError('弹幕类型无效');
    const content = readContent(fields.content, kind);
    if (Boolean(file) !== (kind !== 'text'))
      throw new DanmakuError(kind === 'text' ? '文字弹幕不能附带文件' : '请选择弹幕文件');
    assertTrackExists(target);
    const media = file ? await validateDanmakuMedia(file, kind) : null;
    const mediaName = media ? `${randomUUID()}.${media.extension}` : null;
    if (mediaName) repository.reserveMedia(mediaName, now() + RESERVATION_DELAY_MS);
    try {
      return createMessage.immediate(
        {
          ...target,
          userId,
          kind,
          content,
          mediaName,
          mediaMime: media?.mime ?? null,
          mediaDurationMs: media?.durationMs ?? 0,
        },
        media,
      );
    } catch (error) {
      if (mediaName) {
        try {
          repository.deferMedia(mediaName, 0);
          drainMedia();
        } catch {
          logger.warn?.({ event: 'danmaku_media_cleanup_deferred' });
        }
      }
      throw error;
    }
  }

  function list({ userId, query }) {
    const target = readTarget(query);
    assertTrackExists(target);
    return repository
      .list({
        ...target,
        start: Math.max(0, target.positionMs - PAST_WINDOW_MS),
        end: target.positionMs + FUTURE_WINDOW_MS,
      })
      .map((row) => toMessage(row, userId));
  }

  function remove({ userId, id }) {
    const messageId = parseInteger(id);
    if (messageId === null) throw new DanmakuError('弹幕 ID 无效');
    if (!repository.remove(messageId, userId)) throw new DanmakuError('弹幕不存在', 404);
    drainMedia();
  }

  function getMedia(id) {
    const messageId = parseInteger(id);
    const media = messageId === null ? null : repository.findMedia(messageId);
    if (!media) throw new DanmakuError('弹幕媒体不存在', 404);
    const target = filePath(media.media_name);
    const stats = fs.lstatSync(target, { throwIfNoEntry: false });
    if (!stats?.isFile()) throw new DanmakuError('弹幕媒体不存在', 404);
    return { path: target, mime: media.media_mime };
  }

  return { list, send, remove, getMedia, drainMedia };
}

module.exports = { createDanmakuService, DanmakuError };
