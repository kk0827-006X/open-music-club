const express = require('express');

const PLAYBACK_LEVELS = new Set([
  'standard',
  'exhigh',
  'lossless',
  'hires',
  'jyeffect',
  'vivid',
  'jymaster',
  'sky',
]);
const SEARCH_TYPES = new Set(['1', '10', '100']);
// 发现页使用网易云的曲风标签，查询范围由本站固定。
const STYLE_TAGS = new Map([
  ['pop', 1000],
  ['rock', 1008],
  ['jazz', 1011],
  ['folk', 1003],
  ['hip-hop', 1017],
  ['electronic', 1015],
  ['rnb', 1028],
  ['chinese-style', 10119],
  ['classical', 1022],
  ['anime', 1252],
  ['light-music', 1006],
  ['country', 1077],
  ['metal', 1041],
  ['blues', 1037],
]);

function readSingleQueryValue(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function isPositiveInteger(value) {
  return /^[1-9]\d*$/.test(value);
}

function parseIntegerParameter(value, { minimum, maximum }) {
  if (value === undefined) return undefined;

  const normalized = readSingleQueryValue(value);
  if (!/^\d+$/.test(normalized)) return null;

  const parsed = Number(normalized);
  if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum) {
    return null;
  }
  return parsed;
}

function parameterError(res, message) {
  return res.status(400).json({ success: false, message });
}

function createNeteaseRouter(neteaseService) {
  const router = express.Router();

  async function callModule(res, moduleName, parameters, mapBody = (body) => body) {
    try {
      res.set('Cache-Control', 'private, no-store');
      const body = await neteaseService.call(moduleName, parameters, res.req.user.id);
      return res.status(200).json(mapBody(body));
    } catch (error) {
      return res.status(502).json({
        success: false,
        message: '网易云服务暂时不可用',
      });
    }
  }

  router.get('/search', (req, res) => {
    const keywords = readSingleQueryValue(req.query.keywords);
    if (!keywords) return parameterError(res, 'keywords 不能为空');
    const type = req.query.type === undefined ? '1' : readSingleQueryValue(req.query.type);
    if (!SEARCH_TYPES.has(type)) return parameterError(res, '搜索类型无效');

    const limit = parseIntegerParameter(req.query.limit, {
      minimum: 1,
      maximum: 100,
    });
    const offset = parseIntegerParameter(req.query.offset, {
      minimum: 0,
      maximum: Number.MAX_SAFE_INTEGER,
    });
    if (limit === null || offset === null) {
      return parameterError(res, '分页参数无效');
    }

    return callModule(res, 'search', {
      keywords,
      type: Number(type),
      ...(limit === undefined ? {} : { limit }),
      ...(offset === undefined ? {} : { offset }),
    });
  });

  router.get('/style/songs', (req, res) => {
    const tagId = STYLE_TAGS.get(readSingleQueryValue(req.query.style));
    if (tagId === undefined) return parameterError(res, '曲风无效');
    const limit = parseIntegerParameter(req.query.limit, { minimum: 1, maximum: 20 });
    if (limit === null) return parameterError(res, '曲目数量无效');

    const size = limit ?? 10;
    return callModule(res, 'styleSongs', { tagId, size, cursor: 0, sort: 0 }, (body) => {
      if (body?.code !== 200 || !Array.isArray(body.data?.songs))
        throw new Error('网易云曲风响应无效');
      return { code: 200, data: { songs: body.data.songs.slice(0, size) } };
    });
  });

  router.get('/song/detail', (req, res) => {
    const ids = readSingleQueryValue(req.query.ids);
    const normalizedIds = ids
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean);
    if (normalizedIds.length === 0 || normalizedIds.some((id) => !isPositiveInteger(id))) {
      return parameterError(res, 'ids 必须是逗号分隔的正整数');
    }

    return callModule(res, 'songDetail', { ids: normalizedIds.join(',') });
  });

  router.get('/song/url/v1', (req, res) => {
    const id = readSingleQueryValue(req.query.id);
    const level = readSingleQueryValue(req.query.level) || 'standard';
    if (!isPositiveInteger(id)) return parameterError(res, 'id 必须是正整数');
    if (!PLAYBACK_LEVELS.has(level)) {
      return parameterError(res, 'level 参数无效');
    }

    return callModule(res, 'songUrlV1', { id, level });
  });

  router.get('/lyric', (req, res) => {
    const id = readSingleQueryValue(req.query.id);
    if (!isPositiveInteger(id)) return parameterError(res, 'id 必须是正整数');

    return callModule(res, 'lyric', { id });
  });

  router.get('/playlist/detail', (req, res) => {
    const id = readSingleQueryValue(req.query.id);
    if (!isPositiveInteger(id)) return parameterError(res, 'id 必须是正整数');

    return callModule(res, 'playlistDetail', { id });
  });

  router.get('/artist/songs', (req, res) => {
    const id = readSingleQueryValue(req.query.id);
    if (!isPositiveInteger(id)) return parameterError(res, 'id 必须是正整数');
    const limit = parseIntegerParameter(req.query.limit, { minimum: 1, maximum: 100 });
    const offset = parseIntegerParameter(req.query.offset, {
      minimum: 0,
      maximum: Number.MAX_SAFE_INTEGER,
    });
    if (limit === null || offset === null) return parameterError(res, '分页参数无效');
    return callModule(res, 'artistSongs', {
      id,
      order: 'hot',
      limit: limit ?? 30,
      offset: offset ?? 0,
    });
  });

  router.get('/album', (req, res) => {
    const id = readSingleQueryValue(req.query.id);
    if (!isPositiveInteger(id)) return parameterError(res, 'id 必须是正整数');

    return callModule(res, 'album', { id });
  });

  router.use((req, res) => {
    return res.status(404).json({
      success: false,
      message: '网易云接口不存在',
    });
  });

  return router;
}

module.exports = { createNeteaseRouter };
