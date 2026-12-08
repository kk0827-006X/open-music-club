const express = require('express');
const multer = require('multer');
const { UploadValidationError } = require('../middleware/uploadGuard');
const { sendSecurityError } = require('../middleware/security');
const { DanmakuError } = require('../services/danmaku.service');
const { declaredFormat, MAX_MEDIA_BYTES } = require('../services/danmakuMedia');

const MAX_CONCURRENT_MEDIA = 4;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_MEDIA_BYTES, files: 1, fields: 5, fieldSize: 1024, parts: 7 },
  fileFilter(req, file, callback) {
    try {
      declaredFormat(file);
      callback(null, true);
    } catch (error) {
      callback(error);
    }
  },
}).single('file');

function createDanmakuRouter({ service, uploadLimiter, downloadLimiter }) {
  const router = express.Router();
  let concurrentMedia = 0;
  router.use((req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  });

  function handle(handler) {
    return async (req, res, next) => {
      try {
        return await handler(req, res, next);
      } catch (error) {
        if (error instanceof DanmakuError || error instanceof UploadValidationError)
          return sendSecurityError(res, error.status, error.message);
        return next(error);
      }
    };
  }

  const sendMessage = handle(async (req, res) => {
    if (!req.is(['application/json', 'multipart/form-data']))
      return sendSecurityError(res, 415, '弹幕请求类型无效');
    const fields = req.body;
    if (!fields || typeof fields !== 'object' || Array.isArray(fields))
      return sendSecurityError(res, 400, '弹幕内容无效');
    const message = await service.send({ userId: req.user.id, fields, file: req.file });
    return res.status(201).json({ message });
  });

  function receiveMessage(req, res, next) {
    if (!req.is('multipart/form-data')) return sendMessage(req, res, next);

    function readUpload(error) {
      if (error) return next(error);
      // 从读取文件到验真都占用名额，限制内存缓冲和图片解码的并发数。
      if (concurrentMedia >= MAX_CONCURRENT_MEDIA)
        return sendSecurityError(res, 429, '媒体上传繁忙，请稍后重试');
      concurrentMedia += 1;
      let released = false;
      function release() {
        if (released) return;
        released = true;
        concurrentMedia -= 1;
      }
      res.once('close', release);
      return upload(req, res, async (uploadError) => {
        res.off('close', release);
        try {
          if (res.destroyed) return;
          if (!uploadError) return await sendMessage(req, res, next);
          if (uploadError.code === 'LIMIT_FILE_SIZE')
            return sendSecurityError(res, 413, '上传文件过大');
          if (uploadError instanceof UploadValidationError)
            return sendSecurityError(res, uploadError.status, uploadError.message);
          return sendSecurityError(res, 400, '弹幕上传内容无效');
        } finally {
          release();
        }
      });
    }

    return uploadLimiter ? uploadLimiter(req, res, readUpload) : readUpload();
  }

  router.get(
    '/',
    handle((req, res) =>
      res.json({ messages: service.list({ userId: req.user.id, query: req.query }) }),
    ),
  );

  router.post('/', receiveMessage);

  router.delete(
    '/:id',
    handle((req, res) => {
      service.remove({ userId: req.user.id, id: req.params.id });
      return res.status(204).end();
    }),
  );

  router.get(
    '/:id/media',
    ...(downloadLimiter ? [downloadLimiter] : []),
    handle((req, res, next) => {
      const media = service.getMedia(req.params.id);
      res.type(media.mime);
      return res.sendFile(media.path, { cacheControl: false, lastModified: false }, (error) => {
        if (!error) return;
        if (!res.headersSent && error.status === 416) {
          const range = error.headers?.['Content-Range'] ?? error.headers?.['content-range'];
          if (range) res.set('Content-Range', range);
          return res.status(416).end();
        }
        if (!res.headersSent && (error.code === 'ENOENT' || error.status === 404)) {
          res.removeHeader('Content-Type');
          return sendSecurityError(res, 404, '弹幕媒体不存在');
        }
        return next(error);
      });
    }),
  );

  return router;
}

module.exports = { createDanmakuRouter };
