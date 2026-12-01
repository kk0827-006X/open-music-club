const assert = require('node:assert/strict')
const { describe, it } = require('node:test')

const { createDiscoverService, neteaseArtist } = require('../src/services/discover.service')

function stubNetease(handlers = {}) {
  return {
    async call(moduleName, parameters) {
      const handler = handlers[moduleName]
      if (!handler) throw new Error(`网易云模块未在白名单中：${moduleName}`)
      return handler(parameters)
    },
  }
}

const RAW_ARTIST = {
  id: 6452, name: '周杰伦', picUrl: 'http://p1.music.126.net/jay.jpg',
  alias: ['Jay Chou', '  ', '周董'], musicSize: 128, albumSize: 9,
}

describe('歌手库服务', () => {
  it('neteaseArtist 收口字段：头像走白名单、别名去空、数量非负', () => {
    const artist = neteaseArtist(RAW_ARTIST, { region: '华语', kind: '男歌手' })
    assert.equal(artist.id, '6452')
    assert.equal(artist.name, '周杰伦')
    assert.equal(artist.coverUrl, 'https://p1.music.126.net/jay.jpg')
    assert.deepEqual(artist.alias, ['Jay Chou', '周董'])
    assert.equal(artist.region, '华语')
    assert.equal(artist.kind, '男歌手')
    assert.equal(artist.musicSize, 128)
    assert.equal(artist.albumSize, 9)

    // 非法数据直接丢弃，避免前端渲染出 undefined 卡片。
    assert.equal(neteaseArtist({ id: 'abc', name: '无名' }), null)
    assert.equal(neteaseArtist({ id: 1, name: '   ' }), null)

    const unsafe = neteaseArtist({ id: 2, name: '图外歌手', picUrl: 'javascript:alert(1)', musicSize: -5 })
    assert.equal(unsafe.coverUrl, null)
    assert.equal(unsafe.musicSize, 0)
  })

  it('分类列表把地区/类别/首字母翻译成网易云编码，并带上可读标签', async () => {
    let received = null
    const netease = stubNetease({
      artistList: (parameters) => {
        received = parameters
        return { artists: [RAW_ARTIST], more: true, total: 87 }
      },
    })
    const service = createDiscoverService({ database: null, neteaseService: netease })
    const payload = await service.artists({ area: 'cn', type: 'male', initial: 'z', limit: 24, offset: 0 })
    assert.equal(received.area, 7)
    assert.equal(received.type, 1)
    assert.equal(received.initial, 'Z')
    assert.equal(received.limit, 24)
    assert.equal(payload.artists.length, 1)
    assert.equal(payload.artists[0].region, '华语')
    assert.equal(payload.artists[0].kind, '男歌手')
    assert.equal(payload.total, 87)
    assert.equal(payload.more, true)
    assert.equal(payload.degraded, false)

    // 全部 / 非法参数都回落到 -1，不把脏参数转给上游。
    await service.artists({ area: 'nope', type: 'nope', initial: '热', limit: 60 })
    assert.equal(received.area, -1)
    assert.equal(received.type, -1)
    assert.equal(received.initial, undefined)
  })

  it('关键词搜索走歌手搜索接口（type=100）', async () => {
    let received = null
    const netease = stubNetease({
      search: (parameters) => {
        received = parameters
        return { result: { artists: [{ id: 111, name: '陈奕迅', alias: ['Eason'] }] } }
      },
    })
    const service = createDiscoverService({ database: null, neteaseService: netease })
    const payload = await service.artists({ keyword: '  陈奕迅  ', limit: 12 })
    assert.equal(received.keywords, '陈奕迅')
    assert.equal(received.type, 100)
    assert.equal(payload.artists[0].name, '陈奕迅')
    assert.deepEqual(payload.artists[0].alias, ['Eason'])
  })

  it('分类接口失败降级到热门歌手，并按首字母本地过滤', async () => {
    const netease = stubNetease({
      artistList: () => { throw new Error('boom') },
      topArtists: () => ({
        artists: [
          { id: 1, name: 'Adele', picUrl: 'https://p1.music.126.net/a.jpg' },
          { id: 2, name: 'Beyond' },
          { id: 3, name: '周杰伦' },
        ],
      }),
    })
    const service = createDiscoverService({ database: null, neteaseService: netease })
    const payload = await service.artists({ initial: 'b', limit: 24 })
    assert.equal(payload.degraded, true)
    assert.deepEqual(payload.artists.map((artist) => artist.name), ['Beyond'])
    assert.equal(payload.total, 1)

    // 空列表是合法结果，不应该误判成失败去降级。
    const emptyNetease = stubNetease({
      artistList: () => ({ artists: [], more: false, total: 0 }),
      topArtists: () => { throw new Error('不该被调用') },
    })
    const emptyService = createDiscoverService({ database: null, neteaseService: emptyNetease })
    const empty = await emptyService.artists({ initial: 'q' })
    assert.deepEqual(empty, { artists: [], total: 0, more: false, degraded: false })
  })

  it('上游全挂时返回空列表并标记降级，不抛错', async () => {
    const netease = stubNetease({
      artistList: () => { throw new Error('boom') },
      topArtists: () => { throw new Error('boom') },
      search: () => { throw new Error('boom') },
    })
    const service = createDiscoverService({ database: null, neteaseService: netease })
    assert.deepEqual(await service.artists({}), { artists: [], total: 0, more: false, degraded: true })
    assert.deepEqual(await service.artists({ keyword: '谁' }), { artists: [], total: 0, more: false, degraded: true })
    assert.deepEqual(await service.popularArtists(6), { artists: [] })
  })

  it('热门歌手取 top/artists 并按 limit 截断', async () => {
    let received = null
    const netease = stubNetease({
      topArtists: (parameters) => {
        received = parameters
        return { artists: Array.from({ length: 10 }, (_, index) => ({ id: index + 1, name: `歌手${index + 1}` })) }
      },
    })
    const service = createDiscoverService({ database: null, neteaseService: netease })
    const payload = await service.popularArtists(6)
    assert.equal(received.limit, 6)
    assert.equal(payload.artists.length, 6)
  })

  it('歌手详情合并热门歌曲、资料与相似歌手，资料接口失败用歌曲里的歌手信息兜底', async () => {
    const netease = stubNetease({
      artistSongs: ({ id, limit, order }) => {
        assert.equal(id, '6452')
        assert.equal(limit, 5)
        assert.equal(order, 'hot')
        return {
          songs: [
            { id: 11, name: '晴天', ar: [{ id: 6452, name: '周杰伦', picUrl: 'http://p1.music.126.net/jay2.jpg' }], al: { name: '叶惠美', picUrl: 'http://p1.music.126.net/al.jpg' }, dt: 269000 },
            { id: 12, name: '七里香', ar: [{ id: 6452, name: '周杰伦' }], al: { name: '七里香' }, dt: 299000 },
          ],
        }
      },
      simiArtist: () => ({ artists: [{ id: 6452, name: '周杰伦' }, { id: 6453, name: '林俊杰' }] }),
      artistDetail: () => { throw new Error('资料接口不稳定') },
    })
    const service = createDiscoverService({ database: null, neteaseService: netease })
    const payload = await service.artistDetail('6452')
    assert.equal(payload.songs.length, 2)
    assert.equal(payload.songs[0].title, '晴天')
    assert.equal(payload.songs[0].coverUrl, 'https://p1.music.126.net/al.jpg')
    assert.equal(payload.artist.name, '周杰伦')
    assert.equal(payload.artist.coverUrl, 'https://p1.music.126.net/jay2.jpg')
    // 相似歌手要排除歌手本人。
    assert.deepEqual(payload.similar.map((artist) => artist.id), ['6453'])
  })

  it('歌手详情：资料接口可用时优先用资料，全挂时返回空壳但 id 非法直接报错', async () => {
    const netease = stubNetease({
      artistSongs: () => { throw new Error('boom') },
      simiArtist: () => { throw new Error('boom') },
      artistDetail: () => ({ data: { id: 999, name: '有资料歌手', briefDesc: '简介', musicSize: 30 } }),
    })
    const service = createDiscoverService({ database: null, neteaseService: netease })
    const payload = await service.artistDetail('999')
    assert.equal(payload.artist.name, '有资料歌手')
    assert.equal(payload.artist.briefDesc, '简介')
    assert.equal(payload.artist.musicSize, 30)
    assert.deepEqual(payload.songs, [])
    assert.deepEqual(payload.similar, [])

    await assert.rejects(() => service.artistDetail('abc'), /歌手 id 无效/)
    await assert.rejects(() => service.artistDetail('0'), /歌手 id 无效/)
  })
})
