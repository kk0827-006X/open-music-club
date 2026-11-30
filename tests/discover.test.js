const assert = require('node:assert/strict')
const { describe, it } = require('node:test')

const { createDatabase, initializeSchema } = require('../src/db/database')
const { createUser } = require('../src/db/users')
const { createDiscoverService, neteaseSong } = require('../src/services/discover.service')

function stubNetease(handlers = {}) {
  return {
    async call(moduleName, parameters) {
      const handler = handlers[moduleName]
      if (!handler) throw new Error(`网易云模块未在白名单中：${moduleName}`)
      return handler(parameters)
    },
  }
}

function seed(database, userId, { source = 'netease', sourceId = '101', title = '夜航星', playedAt = null } = {}) {
  database.prepare(
    `INSERT INTO playback_events (user_id, source, source_id, title, artist, album, duration_ms, played_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, COALESCE(?, CURRENT_TIMESTAMP))`,
  ).run(userId, source, sourceId, title, '种子歌手', '种子专辑', 200000, playedAt)
}

describe('发现页推荐服务', () => {
  it('neteaseSong 归一化新旧字段协议，封面走白名单', () => {
    const modern = neteaseSong({
      id: 11, name: '十年', ar: [{ name: '陈奕迅' }], al: { name: '黑·白·灰', picUrl: 'http://p1.music.126.net/a.jpg' }, dt: 205000,
    }, 'pop', '理由')
    assert.equal(modern.source, 'netease')
    assert.equal(modern.sourceId, '11')
    assert.equal(modern.artist, '陈奕迅')
    assert.equal(modern.album, '黑·白·灰')
    assert.equal(modern.coverUrl, 'https://p1.music.126.net/a.jpg')
    assert.equal(modern.durationMs, 205000)
    assert.equal(modern.style, 'pop')
    assert.equal(modern.styleLabel, '流行')
    assert.equal(modern.reason, '理由')

    const legacy = neteaseSong({
      id: 12, name: '旧协议歌', artists: [{ name: '老歌手' }], album: { name: '旧专辑', picUrl: 'javascript:alert(1)' }, duration: 99000,
    }, null, '热度')
    assert.equal(legacy.artist, '老歌手')
    // 非白名单封面（javascript: 伪协议）直接丢弃，前端会回退占位图。
    assert.equal(legacy.coverUrl, null)
    assert.equal(legacy.durationMs, 99000)
    assert.equal(legacy.style, 'other')
  })

  it('新歌速递优先推荐新音乐，失败降级到新歌接口', async () => {
    let personalizedCalls = 0
    const netease = stubNetease({
      personalizedNewsong: () => {
        personalizedCalls += 1
        return { data: [{ id: 1, name: '歌单卡片名', picUrl: 'https://p1.music.126.net/card.jpg', song: { id: 1, name: '新歌一', ar: [{ name: '新人' }], al: { name: '新专辑' }, dt: 180000 } }] }
      },
      topSong: () => ({ data: [{ id: 2, name: '速递歌', ar: [{ name: '速递歌手' }], al: { name: '速递专辑', picUrl: 'https://p1.music.126.net/b.jpg' }, dt: 200000 }] }),
    })
    const service = createDiscoverService({ database: null, neteaseService: netease })
    const songs = await service.newSongs(12)
    assert.equal(personalizedCalls, 1)
    assert.equal(songs.length, 1)
    assert.equal(songs[0].title, '新歌一')
    assert.equal(songs[0].coverUrl, 'https://p1.music.126.net/card.jpg')
    assert.match(songs[0].reason, /新歌/)

    const fallbackNetease = stubNetease({
      personalizedNewsong: () => { throw new Error('boom') },
      topSong: () => ({ data: [{ id: 3, name: '降级歌', ar: [{ name: '降级歌手' }], al: { name: '降级专辑' }, dt: 1 }] }),
    })
    const fallbackService = createDiscoverService({ database: null, neteaseService: fallbackNetease })
    const fallback = await fallbackService.newSongs(5)
    assert.equal(fallback.length, 1)
    assert.equal(fallback[0].title, '降级歌')
  })

  it('猜你喜欢基于最近播放种子做相似推荐，无种子退回新歌池', async () => {
    const database = createDatabase(':memory:')
    initializeSchema(database)
    createUser(database, { email: 'guess@example.com', nickname: '猜猜', passwordHash: 'x', status: 'active', role: 'user', mustChangePassword: false })
    const row = database.prepare('SELECT id FROM users WHERE email=?').get('guess@example.com')
    seed(database, row.id, { sourceId: '101', title: '夜航星' })
    seed(database, row.id, { sourceId: '102', title: '雾里看花' })
    seed(database, row.id, { source: 'local', sourceId: '7', title: '本地歌' })

    const netease = stubNetease({
      simiSong: ({ id }) => ({
        songs: [{ id: Number(id) * 10, name: `相似${id}`, ar: [{ name: '相似歌手' }], al: { name: '相似专辑' }, dt: 210000 }],
      }),
    })
    const service = createDiscoverService({ database, neteaseService: netease })
    const songs = await service.guess(8, row.id)
    assert.equal(songs.length, 2)
    assert.deepEqual(songs.map((song) => song.sourceId), ['1010', '1020'])
    assert.match(songs[0].reason, /夜航星/)
    assert.match(songs[1].reason, /雾里看花/)

    const emptyService = createDiscoverService({ database, neteaseService: stubNetease({ personalizedNewsong: () => ({ data: [] }), topSong: () => ({ data: [] }) }) })
    const fallback = await emptyService.guess(6, row.id)
    assert.deepEqual(fallback, [])
    database.close()
  })

  it('曲风推荐校验风格白名单，搜索结果带风格标签与推荐理由', async () => {
    const netease = stubNetease({
      search: ({ keywords, limit }) => ({
        result: {
          songs: [
            { id: 21, name: `古典曲·${keywords}`, ar: [{ name: '古典歌手' }], al: { name: '古典专辑' }, dt: 300000 },
          ],
        },
      }),
    })
    const service = createDiscoverService({ database: null, neteaseService: netease })
    const genres = await service.genres('classical,folk', 6)
    assert.deepEqual(genres.map((genre) => genre.key), ['classical', 'folk'])
    assert.equal(genres[0].label, '古典')
    assert.equal(genres[0].songs.length, 1)
    assert.equal(genres[0].songs[0].style, 'classical')
    assert.match(genres[0].songs[0].reason, /古典/)
    // 桩对民谣关键词也返回同一首歌，风格标签应跟随请求的曲风。
    assert.equal(genres[1].songs.length, 1)
    assert.equal(genres[1].songs[0].style, 'folk')
    assert.match(genres[1].songs[0].reason, /民谣/)

    await assert.rejects(() => service.genres('nope', 6), /曲风参数无效/)
    await assert.rejects(() => service.genres('', 6), /keys 不能为空/)
  })

  it('上游全挂时猜你喜欢与新歌不抛错，曲风返回空列表', async () => {
    const netease = stubNetease({
      personalizedNewsong: () => { throw new Error('boom') },
      topSong: () => { throw new Error('boom') },
      simiSong: () => { throw new Error('boom') },
      search: () => { throw new Error('boom') },
    })
    const service = createDiscoverService({ database: null, neteaseService: netease })
    assert.deepEqual(await service.newSongs(4), [])
    assert.deepEqual(await service.guess(4, 1), [])
    const genres = await service.genres('pop', 4)
    assert.deepEqual(genres, [{ key: 'pop', label: '流行', songs: [] }])
  })
})
