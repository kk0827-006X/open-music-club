const express = require('express')

const { DiscoverError, createDiscoverService } = require('../services/discover.service')

function isPositiveInteger(value) {
  return /^[1-9]\d*$/.test(value)
}

function createDiscoverRouter({ database, neteaseService }) {
  const router = express.Router()
  const service = createDiscoverService({ database, neteaseService })

  function parseLimit(value, fallback, maximum) {
    if (value === undefined) return fallback
    if (!isPositiveInteger(value) || Number(value) > maximum) return null
    return Number(value)
  }

  // 分页偏移允许 0，和 limit 的正整数约束分开解析。
  function parseOffset(value) {
    if (value === undefined) return 0
    if (!/^\d+$/.test(value) || Number(value) > 600) return null
    return Number(value)
  }

  function handleError(res, error) {
    if (error instanceof DiscoverError) return res.status(error.status).json({ success: false, message: error.message })
    return res.status(502).json({ success: false, message: '音乐服务暂时不可用，请稍后重试' })
  }

  router.get('/discover/new-songs', async (req, res, next) => {
    const limit = parseLimit(req.query.limit, 12, 30)
    if (limit === null) return res.status(400).json({ success: false, message: 'limit 参数无效' })
    try {
      const songs = await service.newSongs(limit)
      return res.status(200).json({ songs })
    } catch (error) {
      return handleError(res, error)
    }
  })

  router.get('/discover/guess', async (req, res, next) => {
    const limit = parseLimit(req.query.limit, 8, 20)
    if (limit === null) return res.status(400).json({ success: false, message: 'limit 参数无效' })
    try {
      const songs = await service.guess(limit, req.user?.id)
      return res.status(200).json({ songs })
    } catch (error) {
      return handleError(res, error)
    }
  })

  router.get('/discover/genres', async (req, res, next) => {
    const limit = parseLimit(req.query.limit, 6, 12)
    if (limit === null) return res.status(400).json({ success: false, message: 'limit 参数无效' })
    try {
      const genres = await service.genres(req.query.keys, limit)
      return res.status(200).json({ genres })
    } catch (error) {
      return handleError(res, error)
    }
  })

  // 歌手库：area/type 用可读 key（all|cn|us|jp|kr / all|male|female|band），
  // initial 用 A-Z；非法值由服务端回落到「全部」，不返回 400。
  router.get('/discover/artists', async (req, res, next) => {
    const limit = parseLimit(req.query.limit, 24, 60)
    const offset = parseOffset(req.query.offset)
    if (limit === null) return res.status(400).json({ success: false, message: 'limit 参数无效' })
    if (offset === null) return res.status(400).json({ success: false, message: 'offset 参数无效' })
    try {
      const payload = await service.artists({
        area: req.query.area,
        type: req.query.type,
        initial: req.query.initial,
        keyword: req.query.keyword,
        limit,
        offset,
      })
      return res.status(200).json(payload)
    } catch (error) {
      return handleError(res, error)
    }
  })

  router.get('/discover/artists/popular', async (req, res, next) => {
    const limit = parseLimit(req.query.limit, 8, 20)
    if (limit === null) return res.status(400).json({ success: false, message: 'limit 参数无效' })
    try {
      const payload = await service.popularArtists(limit)
      return res.status(200).json(payload)
    } catch (error) {
      return handleError(res, error)
    }
  })

  router.get('/discover/artist/:id', async (req, res, next) => {
    try {
      const payload = await service.artistDetail(req.params.id)
      return res.status(200).json(payload)
    } catch (error) {
      return handleError(res, error)
    }
  })

  router.use((req, res) => {
    return res.status(404).json({ success: false, message: '发现接口不存在' })
  })

  return router
}

module.exports = { createDiscoverRouter }
