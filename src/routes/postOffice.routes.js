const express = require('express');
const fs = require('node:fs');
const multer = require('multer');
const { PostOfficeError, createPostOfficeService } = require('../services/postOffice.service');
const { createPostOfficeConfig } = require('../config/postOffice');
const { sendSecurityError } = require('../middleware/security');

function readId(value, message = '信件 ID 无效') {
  if (
    typeof value !== 'string' ||
    !/^[1-9]\d*$/.test(value) ||
    !Number.isSafeInteger(Number(value))
  ) {
    throw new PostOfficeError(message);
  }
  return Number(value);
}

function queryOf(req) {
  const query = {};
  for (const key of [
    'limit',
    'cursor',
    'unread',
    'penPalId',
    'source',
    'status',
    'q',
    'offset',
    'reported',
  ]) {
    const value = req.query[key];
    if (typeof value === 'string') query[key] = value;
  }
  return query;
}

function errorHandler(error, req, res, next) {
  if (error instanceof PostOfficeError && !res.headersSent) {
    return sendSecurityError(res, error.status, error.message);
  }
  return next(error);
}

function createPostOfficeRouter({
  database,
  config = createPostOfficeConfig(),
  clock,
  logger,
  attachmentUploadLimiter,
  attachmentDownloadLimiter,
} = {}) {
  const router = express.Router();
  const service = createPostOfficeService({ database, config, clock, logger });

  // 先限制 multipart 内容，再校验实际格式。附件请求只包含文件。
  const parseAttachments = multer({
    storage: multer.memoryStorage(),
    // 浏览器以 UTF-8 发送中文文件名，multer 默认按 latin1 解码会变成乱码。
    defParamCharset: 'utf8',
    limits: {
      fileSize: config.maxAttachmentBytes,
      files: config.maxAttachments,
      fields: 0,
      parts: config.maxAttachments + 1,
    },
  }).array('files', config.maxAttachments);
  const uploadAttachments = (req, res, next) => {
    parseAttachments(req, res, (error) => {
      if (!error) return next();
      if (error.code === 'LIMIT_FILE_SIZE') {
        return sendSecurityError(
          res,
          413,
          `单个文件不能超过 ${config.maxAttachmentBytes / (1024 * 1024)} MB`,
        );
      }
      if (error.code === 'LIMIT_FILE_COUNT') {
        return sendSecurityError(res, 400, `一封信最多附 ${config.maxAttachments} 个文件`);
      }
      return sendSecurityError(res, 400, '上传内容无效');
    });
  };

  // 私人信件一律不进入浏览器缓存或共享缓存。
  router.use((req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  });

  router.get('/members', (req, res) => {
    res.json({ success: true, ...service.listMembers(req.user) });
  });

  router.get('/overview', (req, res) => {
    res.json({ success: true, ...service.getOverview(req.user) });
  });

  router.get('/catalog', (req, res) => {
    res.json({ success: true, ...service.getCollection(req.user) });
  });

  router.get('/collection', (req, res) => {
    res.json({ success: true, ...service.getCollection(req.user) });
  });

  router.post(
    '/attachments',
    ...(attachmentUploadLimiter ? [attachmentUploadLimiter] : []),
    uploadAttachments,
    async (req, res) => {
      const result = await service.uploadAttachments(req.user, req.files);
      return res.status(201).json({ success: true, ...result });
    },
  );

  router.delete('/attachments/:id', (req, res) => {
    res.json({
      success: true,
      ...service.deletePendingAttachment(req.user, readId(req.params.id)),
    });
  });

  router.get(
    '/attachments/:id',
    ...(attachmentDownloadLimiter ? [attachmentDownloadLimiter] : []),
    (req, res, next) => {
      const { row, filePath } = service.attachmentForDownload(req.user, readId(req.params.id));
      if (!fs.lstatSync(filePath, { throwIfNoEntry: false })?.isFile()) {
        throw new PostOfficeError('附件不存在', 404);
      }
      const options = {
        acceptRanges: false,
        cacheControl: false,
        headers: { 'Content-Type': row.mime_type, 'X-Content-Type-Options': 'nosniff' },
      };
      const onComplete = (error) => {
        if (!error || req.aborted || res.destroyed) return;
        if (!res.headersSent && (error.code === 'ENOENT' || error.status === 404)) {
          res.removeHeader('Content-Disposition');
          res.removeHeader('Content-Type');
          return next(new PostOfficeError('附件不存在', 404));
        }
        return next(error);
      };
      if (row.kind === 'image') {
        options.headers['Content-Disposition'] = 'inline';
        return res.sendFile(filePath, options, onComplete);
      }
      return res.download(filePath, row.original_name, options, onComplete);
    },
  );

  router.get('/inbox', (req, res) => {
    res.json({ success: true, ...service.listInbox(req.user, queryOf(req)) });
  });

  router.get('/outbox', (req, res) => {
    res.json({ success: true, ...service.listOutbox(req.user, queryOf(req)) });
  });

  router.get('/pen-pals', (req, res) => {
    res.json({ success: true, ...service.listPenPals(req.user) });
  });

  // 城市目录 + 笔友航线：前端据此画连线图与里程统计
  router.get('/cities', (req, res) => {
    res.json({ success: true, ...service.listCities() });
  });

  router.get('/pen-pals/:userId/route', (req, res) => {
    const userId = readId(req.params.userId, '成员 ID 无效');
    res.json({ success: true, ...service.penPalRoute(req.user, userId) });
  });

  router.get('/wall', (req, res) => {
    res.json({ success: true, ...service.listWall(req.user, queryOf(req)) });
  });

  router.get('/search', (req, res) => {
    res.json({ success: true, ...service.search(req.user, queryOf(req)) });
  });

  router.get('/trash', (req, res) => {
    res.json({ success: true, ...service.listTrash(req.user) });
  });

  router.post('/trash/:id/restore', (req, res) => {
    const letterId = readId(req.params.id);
    res.json({ success: true, ...service.restoreTrash(req.user, letterId) });
  });

  router.delete('/trash/:id', (req, res) => {
    const letterId = readId(req.params.id);
    res.json({ success: true, ...service.purgeTrash(req.user, letterId) });
  });

  router.get('/settings', (req, res) => {
    res.json({ success: true, settings: service.getSettings(req.user.id) });
  });

  router.put('/settings', (req, res) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      throw new PostOfficeError('设置内容无效');
    }
    res.json({ success: true, settings: service.saveSettings(req.user, req.body) });
  });

  router.get('/blocks', (req, res) => {
    res.json({ success: true, ...service.listBlocks(req.user) });
  });

  router.put('/blocks/:userId', (req, res) => {
    const userId = readId(req.params.userId, '成员 ID 无效');
    res.json({ success: true, ...service.blockUser(req.user, userId) });
  });

  router.delete('/blocks/:userId', (req, res) => {
    const userId = readId(req.params.userId, '成员 ID 无效');
    res.json({ success: true, ...service.unblockUser(req.user, userId) });
  });

  router.post('/letters', (req, res) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      throw new PostOfficeError('信件内容无效');
    }
    const letter = service.createLetter(req.user, req.body);
    res.status(201).json({ success: true, letter });
  });

  router.get('/letters/:id', (req, res) => {
    const letterId = readId(req.params.id);
    res.json({ success: true, letter: service.getLetter(req.user, letterId) });
  });

  router.patch('/letters/:id', (req, res) => {
    const letterId = readId(req.params.id);
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      throw new PostOfficeError('信件内容无效');
    }
    res.json({ success: true, letter: service.updateLetter(req.user, letterId, req.body) });
  });

  router.delete('/letters/:id', (req, res) => {
    const letterId = readId(req.params.id);
    res.json({ success: true, ...service.deleteLetter(req.user, letterId) });
  });

  router.post('/letters/:id/read', (req, res) => {
    const letterId = readId(req.params.id);
    res.json({ success: true, ...service.markRead(req.user, letterId) });
  });

  router.get('/threads/:rootId', (req, res) => {
    const rootId = readId(req.params.rootId);
    res.json({ success: true, ...service.listThread(req.user, rootId) });
  });

  router.use(errorHandler);
  return router;
}

module.exports = {
  createPostOfficeRouter,
};
