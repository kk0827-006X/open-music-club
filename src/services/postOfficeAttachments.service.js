// 附件仅保留白名单格式，存储文件名由服务端生成，下载仍经过信件权限校验。
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const sharp = require('sharp');
const repository = require('../db/postOffice');

const PENDING_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_PENDING_LETTERS = 3;
const MAX_IMAGE_PIXELS = 16_000_000;
const CLEANUP_BATCH_SIZE = 100;
const STORED_NAME = /^[a-f0-9-]{36}\.[a-z0-9]+$/;
const IMAGE_FORMATS = { jpg: 'jpeg', png: 'png', gif: 'gif', webp: 'webp' };
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

class AttachmentError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function sniffMagic(buffer, magic) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return false;
  if (magic === 'jpg') return buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
  if (magic === 'png') return buffer.subarray(0, 8).equals(PNG_SIGNATURE);
  if (magic === 'gif') return /^GIF8[79]a$/.test(buffer.toString('ascii', 0, 6));
  if (magic === 'webp') {
    return buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';
  }
  if (magic === 'pdf') return /^%PDF-\d\.\d[\r\n]/.test(buffer.toString('latin1', 0, 9));
  if (magic === 'zip') {
    return ['504b0304', '504b0506'].includes(buffer.toString('hex', 0, 4));
  }
  if (magic === 'text') {
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(buffer);
      return !buffer.includes(0);
    } catch {
      return false;
    }
  }
  return false;
}

// 只解析 ZIP 目录、文件名和边界。附件始终原样下载，不在服务器解压。
function readZipEntries(buffer) {
  const endSignature = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
  const firstEnd = Math.max(0, buffer.length - 22 - 0xffff);
  for (
    let end = buffer.lastIndexOf(endSignature, buffer.length - 22);
    end >= firstEnd;
    end = end === 0 ? -1 : buffer.lastIndexOf(endSignature, end - 1)
  ) {
    if (end + 22 + buffer.readUInt16LE(end + 20) !== buffer.length) continue;
    const entries = buffer.readUInt16LE(end + 10);
    const start = buffer.readUInt32LE(end + 16);
    if (
      buffer.readUInt32LE(end + 4) !== 0 ||
      buffer.readUInt16LE(end + 8) !== entries ||
      start + buffer.readUInt32LE(end + 12) !== end
    )
      return null;

    const names = new Set();
    let offset = start;
    for (let index = 0; index < entries; index += 1) {
      if (offset + 46 > end || buffer.readUInt32LE(offset) !== 0x02014b50) return null;
      const nameStart = offset + 46;
      const nameEnd = nameStart + buffer.readUInt16LE(offset + 28);
      const next = nameEnd + buffer.readUInt16LE(offset + 30) + buffer.readUInt16LE(offset + 32);
      const local = buffer.readUInt32LE(offset + 42);
      if (next > end || nameEnd === nameStart || local + 30 > start) return null;
      if (buffer.readUInt32LE(local) !== 0x04034b50) return null;
      const localNameEnd = local + 30 + buffer.readUInt16LE(local + 26);
      const dataEnd =
        localNameEnd + buffer.readUInt16LE(local + 28) + buffer.readUInt32LE(offset + 20);
      const name = buffer.subarray(nameStart, nameEnd);
      if (dataEnd > start || !name.equals(buffer.subarray(local + 30, localNameEnd))) return null;
      names.add(name.toString('utf8'));
      offset = next;
    }
    return offset === end ? names : null;
  }
  return null;
}

function hasPdfCrossReference(buffer) {
  const endOffset = Math.max(0, buffer.length - 2048);
  const trailer = buffer.toString('latin1', endOffset);
  const match = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(trailer);
  if (!match) return false;
  const offset = Number(match[1]);
  if (!Number.isSafeInteger(offset) || offset < 9 || offset >= endOffset + match.index) {
    return false;
  }
  const reference = buffer.toString('latin1', offset, offset + 1024);
  return (
    /^xref\s+\d+\s+\d+/.test(reference) ||
    (/^\d+\s+\d+\s+obj\b/.test(reference) && /\/Type\s*\/XRef\b/.test(reference))
  );
}

async function validateFileContent(buffer, type) {
  if (!sniffMagic(buffer, type.magic)) return false;
  if (type.kind === 'image') {
    try {
      const image = sharp(buffer, {
        animated: true,
        limitInputPixels: MAX_IMAGE_PIXELS,
        failOn: 'warning',
      });
      const metadata = await image.metadata();
      if (metadata.format !== IMAGE_FORMATS[type.magic] || !metadata.width || !metadata.height) {
        return false;
      }
      // 小图解码复核实际像素，已限制输入像素，原始动画仍按原格式存储。
      await image.resize(1, 1, { fit: 'inside' }).toBuffer();
      return true;
    } catch {
      return false;
    }
  }
  if (type.magic === 'zip') {
    if (buffer.length < 22) return false;
    const entries = readZipEntries(buffer);
    return Boolean(
      entries &&
      (type.ext !== '.docx' ||
        (entries.has('[Content_Types].xml') && entries.has('word/document.xml'))),
    );
  }
  if (type.magic === 'pdf') {
    return hasPdfCrossReference(buffer);
  }
  return true;
}

function safeOriginalName(name) {
  const base = path
    .basename(String(name ?? '').replaceAll('\\', '/'))
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ')
    .trim();
  return Array.from(base || '附件')
    .slice(0, 120)
    .join('');
}

function validatedPath(directory, storedName) {
  if (typeof storedName !== 'string' || !STORED_NAME.test(storedName)) {
    throw new AttachmentError('附件不存在', 404);
  }
  return path.join(directory, storedName);
}

function removeStoredFile(directory, storedName) {
  try {
    fs.unlinkSync(validatedPath(directory, storedName));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

function flushAttachmentCleanup({ database, config, logger = console }) {
  // 队列由删除触发器同事务写入，文件只能在数据库提交后处理。
  if (database.inTransaction) return;
  try {
    const directory = path.resolve(config.attachmentDirectory);
    const end = database
      .prepare('SELECT MAX(rowid) AS id FROM post_attachment_file_cleanup')
      .get().id;
    if (end === null) return;
    const list = database.prepare(
      'SELECT rowid AS id, stored_name FROM post_attachment_file_cleanup WHERE rowid > ? AND rowid <= ? ORDER BY rowid LIMIT ?',
    );
    const drop = database.prepare('DELETE FROM post_attachment_file_cleanup WHERE stored_name = ?');
    let cursor = 0;
    while (cursor < end) {
      const batch = list.all(cursor, end, CLEANUP_BATCH_SIZE);
      if (!batch.length) break;
      for (const { id, stored_name: storedName } of batch) {
        cursor = id;
        try {
          removeStoredFile(directory, storedName);
          drop.run(storedName);
        } catch (error) {
          logger.warn?.({ event: 'post_attachment_file_cleanup_failed', errorName: error.name });
        }
      }
    }
  } catch (error) {
    logger.warn?.({ event: 'post_attachment_queue_unavailable', errorName: error.name });
  }
}

function serializeAttachment(row) {
  return {
    id: row.id,
    kind: row.kind,
    name: row.original_name,
    mime: row.mime_type,
    size: row.file_size,
    url: `/api/post/attachments/${row.id}`,
  };
}

function megabytes(size) {
  return `${size / (1024 * 1024)} MB`;
}

function createAttachmentStore({ database, config, clock = Date.now, logger = console }) {
  const directory = path.resolve(config.attachmentDirectory);
  const filePathOf = (row) => validatedPath(directory, row.stored_name);
  const flushCleanup = () => flushAttachmentCleanup({ database, config, logger });

  function cleanupStale() {
    database
      .prepare('DELETE FROM post_attachments WHERE letter_id IS NULL AND created_at < ?')
      .run(clock() - PENDING_TTL_MS);
    flushCleanup();
  }

  function rollBackUpload(storedNames) {
    for (const storedName of storedNames) {
      try {
        removeStoredFile(directory, storedName);
      } catch (error) {
        logger.warn?.({ event: 'post_attachment_upload_cleanup_failed', errorName: error.name });
        try {
          database
            .prepare('INSERT OR IGNORE INTO post_attachment_file_cleanup (stored_name) VALUES (?)')
            .run(storedName);
        } catch (queueError) {
          logger.warn?.({ event: 'post_attachment_queue_unavailable', errorName: queueError.name });
        }
      }
    }
  }

  async function save(user, files) {
    const list = Array.isArray(files) ? files : [];
    if (!list.length) throw new AttachmentError('请选择要上传的图片或文件');
    if (list.length > config.maxAttachments) {
      throw new AttachmentError(`一封信最多附 ${config.maxAttachments} 个文件`);
    }

    const total = list.reduce((sum, file) => sum + (file.buffer?.length ?? 0), 0);
    if (total > config.maxAttachmentTotalBytes) {
      throw new AttachmentError(`附件总大小超过 ${megabytes(config.maxAttachmentTotalBytes)}`, 413);
    }

    const checked = [];
    for (const { originalname, mimetype, buffer } of list) {
      const type =
        Object.hasOwn(config.attachmentTypes, mimetype) && config.attachmentTypes[mimetype];
      const extension = path
        .extname(String(originalname ?? '').replaceAll('\\', '/'))
        .toLowerCase();
      if (!type || (extension !== type.ext && !(type.ext === '.jpg' && extension === '.jpeg'))) {
        throw new AttachmentError('附件扩展名或类型不受支持');
      }
      if (!Buffer.isBuffer(buffer) || !buffer.length) throw new AttachmentError('文件内容为空');
      if (buffer.length > config.maxAttachmentBytes) {
        throw new AttachmentError(`单个文件不能超过 ${megabytes(config.maxAttachmentBytes)}`, 413);
      }
      if (!(await validateFileContent(buffer, type))) {
        throw new AttachmentError('文件内容与格式不匹配或文件已损坏');
      }
      checked.push({ type, name: safeOriginalName(originalname), mimetype, buffer });
    }

    // 完整批次校验通过才落盘；任一步失败时数据库回滚并移除已落盘文件。
    cleanupStale();
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const storedNames = [];
    try {
      return database
        .transaction(() => {
          const pending = database
            .prepare(
              `SELECT COUNT(*) AS count, COALESCE(SUM(file_size), 0) AS size
           FROM post_attachments WHERE uploader_id = ? AND letter_id IS NULL`,
            )
            .get(user.id);
          if (
            pending.count + checked.length > config.maxAttachments * MAX_PENDING_LETTERS ||
            pending.size + total > config.maxAttachmentTotalBytes * MAX_PENDING_LETTERS
          ) {
            throw new AttachmentError('未绑定的附件过多，请保存草稿或删除部分附件后再上传', 429);
          }

          const attachments = checked.map(({ type, name, mimetype, buffer }) => {
            const storedName = `${randomUUID()}${type.ext}`;
            const descriptor = fs.openSync(path.join(directory, storedName), 'wx', 0o600);
            storedNames.push(storedName);
            try {
              fs.writeFileSync(descriptor, buffer);
            } finally {
              fs.closeSync(descriptor);
            }
            const row = {
              letterId: null,
              uploaderId: user.id,
              kind: type.kind,
              originalName: name,
              storedName,
              mimeType: mimetype,
              fileSize: buffer.length,
              createdAt: clock(),
            };
            const id = repository.insertAttachment(database, row);
            return serializeAttachment({
              id,
              kind: row.kind,
              original_name: name,
              mime_type: mimetype,
              file_size: buffer.length,
            });
          });
          return { attachments };
        })
        .immediate();
    } catch (error) {
      rollBackUpload(storedNames);
      throw error;
    }
  }

  function removePending(user, attachmentId) {
    const result = database
      .prepare(
        'DELETE FROM post_attachments WHERE id = ? AND uploader_id = ? AND letter_id IS NULL',
      )
      .run(attachmentId, user.id);
    if (!result.changes) throw new AttachmentError('附件不存在', 404);
    flushCleanup();
    return { deleted: true };
  }

  // 先验证归属及总大小，再修改草稿关联，事务失败时原附件仍可访问。
  function syncLetterAttachments(user, letterId, ids) {
    if (!Array.isArray(ids) || ids.some((id) => !Number.isSafeInteger(id) || id < 1)) {
      throw new AttachmentError('附件 ID 无效');
    }
    const wanted = [...new Set(ids)];
    if (wanted.length > config.maxAttachments) {
      throw new AttachmentError(`一封信最多附 ${config.maxAttachments} 个文件`);
    }
    database
      .transaction(() => {
        const current = repository.listAttachmentsOfLetter(database, letterId);
        const existingIds = new Set(current.map((row) => row.id));
        const toLink = wanted.filter((id) => !existingIds.has(id));
        const pending = repository.listPendingAttachments(database, user.id, toLink);
        if (pending.length !== toLink.length) throw new AttachmentError('附件不存在或已被使用');
        const keep = new Set(wanted);
        const kept = current.filter((row) => keep.has(row.id));
        const total = [...kept, ...pending].reduce((sum, row) => sum + row.file_size, 0);
        if (total > config.maxAttachmentTotalBytes) {
          throw new AttachmentError(`附件总大小超过 ${megabytes(config.maxAttachmentTotalBytes)}`);
        }
        for (const row of current) {
          if (!keep.has(row.id)) repository.deleteAttachment(database, row.id);
        }
        repository.linkAttachments(database, toLink, letterId);
      })
      .immediate();
  }

  function getForDownload(user, attachmentId) {
    const row = repository.findAttachment(database, attachmentId);
    if (row?.letter_id === null && row.uploader_id === user.id) return row;
    if (row?.letter_id) {
      const letter = repository.findLetter(database, row.letter_id);
      if (
        letter?.status !== 'hidden' &&
        (letter?.sender_id === user.id ||
          (letter?.recipient_id === user.id && repository.isVisibleToRecipient(letter, clock())))
      )
        return row;
    }
    throw new AttachmentError('附件不存在', 404);
  }

  return {
    cleanupStale,
    filePathOf,
    flushCleanup,
    getForDownload,
    removePending,
    save,
    syncLetterAttachments,
  };
}

module.exports = {
  AttachmentError,
  createAttachmentStore,
  flushAttachmentCleanup,
  serializeAttachment,
};
