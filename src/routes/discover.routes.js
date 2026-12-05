const express = require('express')

const { DiscoverError, createDiscoverService } = require('../services/discover.service')

function isPositiveInteger(value) {
  return /^[1-9]\d*$/.test(value)
}

function createDiscoverRouter({ database, neteaseService }) {
  const router = express.Router()
  const service = createDiscoverService({ database, neteaseService })

  // 推荐每次刷新都要换一批，禁止浏览器/代理缓存。
  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store')
    next()
  })

  function parseLimit(value, fallback, maximum) {
    if (value === undefined) return fallback
    if (!isPositiveInteger(value) || Number(value) > maximum) return null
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

  router.use((req, res) => {
    return res.status(404).json({ success: false, message: '发现接口不存在' })
  })

  return router
}

module.exports = { createDiscoverRouter }
