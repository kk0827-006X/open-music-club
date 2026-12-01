const assert = require('node:assert/strict')
const { describe, it } = require('node:test')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { withReactHarness } = require('./helpers/reactHarness')

function frontendModule(relativePath) {
  return `${pathToFileURL(path.resolve(__dirname, '../frontend/src', relativePath)).href}?test=${Date.now()}-${Math.random()}`
}

function rawArtist(id, name, extra = {}) {
  return { id, name, coverUrl: null, alias: [], region: '', kind: '', musicSize: 0, albumSize: 0, fansCount: 0, briefDesc: '', ...extra }
}

const JAY = rawArtist('1', '周杰伦', { region: '华语', kind: '男歌手', alias: ['Jay Chou'], musicSize: 128 })
const EASON = rawArtist('2', '陈奕迅', { region: '华语', kind: '男歌手', musicSize: 96 })
const ADELE = rawArtist('3', 'Adele', { region: '欧美', kind: '女歌手', musicSize: 40 })

const DETAIL_SONG = {
  key: 'netease:song:11', source: 'netease', sourceId: '11', title: '晴天', artist: '周杰伦', album: '叶惠美',
  coverUrl: null, durationMs: 269000, style: 'pop', styleLabel: '流行', reason: '这位歌手的热门单曲',
}

function stubClient(overrides = {}, log = []) {
  const base = {
    popularArtists: async (limit) => {
      log.push(['popular', limit])
      return [JAY, EASON].slice(0, limit)
    },
    artists: async (options) => {
      log.push(['artists', options])
      const pool = [JAY, EASON, ADELE].filter((artist) => options.area === 'all' || artist.region === ({ cn: '华语', us: '欧美' }[options.area] ?? ''))
      return { artists: pool, total: pool.length, more: false, degraded: false }
    },
    artist: async (id) => {
      log.push(['artist', id])
      return {
        artist: id === '1' ? JAY : EASON,
        songs: [{ ...DETAIL_SONG, title: id === '1' ? '晴天' : '十年' }],
        similar: [JAY, EASON].filter((artist) => artist.id !== id),
      }
    },
  }
  return { ...base, ...overrides }
}

describe('歌手库数据适配', () => {
  it('artists() 拼出筛选参数并收口歌手字段', async () => {
    const requests = []
    const { createDiscoverClient } = await import(frontendModule('services/music/discover.ts'))
    const client = createDiscoverClient(async (url) => {
      requests.push(String(url))
      return {
        ok: true, status: 200,
        async json() {
          return {
            artists: [
              { id: 7, name: ' 歌手甲 ', coverUrl: 'https://p1.music.126.net/a.jpg', alias: ['别名', '', 3, '再来一个'], musicSize: 12.9, albumSize: -2, briefDesc: '简介' },
              { id: 'abc', name: '脏数据' },
              null,
            ],
            total: 3, more: true, degraded: false,
          }
        },
      }
    })
    const payload = await client.artists({ area: 'cn', type: 'band', initial: 'B', keyword: '  陈  ', limit: 12, offset: 0 })
    const url = requests[0]
    assert.ok(url.startsWith('/api/me/discover/artists?'), url)
    assert.match(url, /area=cn/)
    assert.match(url, /type=band/)
    assert.match(url, /initial=B/)
    assert.match(url, /limit=12/)
    assert.match(url, /offset=0/)
    assert.match(decodeURIComponent(url), /keyword=陈/)
    // 脏数据被丢掉，别名只留前两个、数量转成正整数。
    assert.equal(payload.artists.length, 1)
    assert.equal(payload.artists[0].name, '歌手甲')
    assert.equal(payload.artists[0].id, '7')
    assert.deepEqual(payload.artists[0].alias, ['别名', '再来一个'])
    assert.equal(payload.artists[0].musicSize, 12)
    assert.equal(payload.artists[0].albumSize, 0)
    assert.equal(payload.more, true)
  })

  it('artist() 拉取详情：歌曲映射到播放模型，相似歌手剔除自己', async () => {
    const { createDiscoverClient } = await import(frontendModule('services/music/discover.ts'))
    const client = createDiscoverClient(async (url) => ({
      ok: true, status: 200,
      async json() {
        assert.match(String(url), /\/api\/me\/discover\/artist\/6452$/)
        return {
          artist: { id: 6452, name: '周杰伦', briefDesc: '华语流行', musicSize: 128 },
          songs: [{ source: 'netease', sourceId: '11', title: '晴天', artist: '周杰伦', album: '叶惠美', coverUrl: null, durationMs: 269000 }],
          similar: [{ id: 6453, name: '林俊杰' }, { id: 'x', name: '脏数据' }],
        }
      },
    }))
    const detail = await client.artist('6452')
    assert.equal(detail.artist.name, '周杰伦')
    assert.equal(detail.artist.musicSize, 128)
    assert.equal(detail.songs.length, 1)
    assert.equal(detail.songs[0].key, 'netease:song:11')
    assert.equal(detail.songs[0].duration, '4:29')
    assert.deepEqual(detail.similar.map((artist) => artist.name), ['林俊杰'])
  })

  it('歌手接口失败抛可读错误，不把服务端原文透给用户', async () => {
    const { createDiscoverClient, DiscoverError } = await import(frontendModule('services/music/discover.ts'))
    const client = createDiscoverClient(async () => ({ ok: false, status: 502, async json() { return { message: 'upstream boom' } } }))
    await assert.rejects(() => client.artists({}), (error) => {
      assert.ok(error instanceof DiscoverError)
      assert.equal(error.status, 502)
      assert.doesNotMatch(error.message, /upstream boom/)
      assert.match(error.message, /音乐服务|稍后/)
      return true
    })
  })
})

describe('歌手库 React 渲染', () => {
  async function mount(h, client, props = {}) {
    const { ArtistView } = await import(frontendModule('features/discover/ArtistView.tsx'))
    await h.render(h.React.createElement(ArtistView, { active: true, client, ...props }))
  }

  it('首屏渲染热门歌手与全部歌手，地区/类别标签来自接口', async () => {
    await withReactHarness(async (h) => {
      await mount(h, stubClient())
      await h.until(() => h.query('[data-artist-grid]'), '歌手列表未渲染')
      const popular = h.require('[data-artist-popular]')
      assert.match(popular.textContent, /周杰伦/)
      assert.match(popular.textContent, /热门歌手/)
      const grid = h.require('[data-artist-grid]')
      assert.match(grid.textContent, /陈奕迅/)
      assert.match(grid.textContent, /128 首单曲/)
      assert.match(h.require('[data-artist-count]').textContent, /共 3 位/)
      assert.equal(h.query('[data-artist-empty]'), null)
      assert.doesNotMatch(h.document.body.innerHTML, /undefined/)
    })
  })

  it('地区/类别/首字母筛选都会带着条件重新请求', async () => {
    const log = []
    await withReactHarness(async (h) => {
      await mount(h, stubClient({}, log))
      await h.until(() => h.query('[data-artist-grid]'), '歌手列表未渲染')

      await h.click('[data-artist-area="cn"]')
      assert.equal(log.at(-1)[1].area, 'cn')
      await h.until(() => h.query('[data-artist-grid]')?.textContent.includes('周杰伦'), '华语筛选没有结果')
      assert.equal(h.require('[data-artist-area="cn"]').getAttribute('aria-pressed'), 'true')

      await h.click('[data-artist-kind="male"]')
      assert.equal(log.at(-1)[1].type, 'male')

      await h.click('[data-artist-letter="Z"]')
      assert.equal(log.at(-1)[1].initial, 'Z')

      // 有筛选条件时热门歌手区收起，避免和下表重复。
      assert.equal(h.query('[data-artist-popular]'), null)
    })
  })

  it('搜索停顿后按关键词请求，并能在空结果时给可读空态', async () => {
    const log = []
    await withReactHarness(async (h) => {
      await mount(h, stubClient({
        artists: async (options) => {
          log.push(['artists', options])
          return options.keyword ? { artists: [], total: 0, more: false, degraded: false } : { artists: [JAY], total: 1, more: false, degraded: false }
        },
      }, log))
      await h.until(() => h.query('[data-artist-grid]'), '歌手列表未渲染')
      await h.input('[data-artist-search]', '不存在的人')
      await h.wait(360)
      const last = log.at(-1)[1]
      assert.equal(last.keyword, '不存在的人')
      await h.until(() => h.query('[data-artist-empty]'), '空态未出现')
      assert.match(h.require('[data-artist-empty]').textContent, /换个地区|还没有歌手/)
    })
  })

  it('关注按钮切换文案与 aria-pressed，并给出提示', async () => {
    await withReactHarness(async (h) => {
      await mount(h, stubClient())
      await h.until(() => h.query('[data-artist-grid]'), '歌手列表未渲染')
      const button = () => h.require('[data-artist-follow="2"]')
      assert.equal(button().getAttribute('aria-pressed'), 'false')
      assert.match(button().textContent, /关注/)
      await h.click('[data-artist-follow="2"]')
      assert.equal(button().getAttribute('aria-pressed'), 'true')
      assert.match(button().textContent, /已关注/)
      assert.match(h.require('[data-artist-tip]').textContent, /已关注 陈奕迅/)
      await h.click('[data-artist-follow="2"]')
      assert.equal(button().getAttribute('aria-pressed'), 'false')
      assert.match(h.require('[data-artist-tip]').textContent, /已取消关注/)
    })
  })

  it('点歌手打开详情：热门歌曲可播放，相似歌手可以继续跳转', async () => {
    const played = []
    const log = []
    await withReactHarness(async (h) => {
      await mount(h, stubClient({}, log), { play: async (song) => { played.push(song) } })
      await h.until(() => h.query('[data-artist-grid]'), '歌手列表未渲染')
      await h.click('[data-artist-card="1"] .discover-artist-open')
      await h.until(() => h.query('[data-artist-detail]'), '详情浮层未打开')
      assert.deepEqual(log.at(-1), ['artist', '1'])
      const detail = h.require('[data-artist-detail]')
      assert.match(detail.textContent, /周杰伦/)
      assert.match(detail.textContent, /晴天/)
      assert.match(detail.textContent, /热门歌曲 TOP 1/)

      await h.click('[data-artist-song="netease:song:11"] button')
      assert.equal(played.length, 1)
      assert.equal(played[0].key, 'netease:song:11')
      assert.equal(played[0].kind, 'song')

      await h.click('[data-artist-similar="2"]')
      await h.until(() => h.query('[data-artist-detail]')?.textContent.includes('陈奕迅'), '相似歌手没有切换')
      assert.deepEqual(log.at(-1), ['artist', '2'])
      assert.equal(h.query('[data-artist-detail]')?.textContent.includes('周杰伦'), true)
    })
  })

  it('详情可以关闭，接口失败时详情里有可读提示', async () => {
    await withReactHarness(async (h) => {
      await mount(h, stubClient({
        artist: async () => { throw new Error('歌手资料暂时拿不到，稍后再试试') },
      }))
      await h.until(() => h.query('[data-artist-grid]'), '歌手列表未渲染')
      await h.click('[data-artist-card="1"] .discover-artist-open')
      await h.until(() => h.query('[data-artist-detail]'), '详情浮层未打开')
      assert.match(h.require('[data-artist-detail]').textContent, /歌手资料暂时拿不到/)
      await h.click('[data-artist-close]')
      assert.equal(h.query('[data-artist-detail]'), null)
    })
  })
})
