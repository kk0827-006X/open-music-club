const assert = require('node:assert/strict')
const { describe, it } = require('node:test')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { withReactHarness } = require('./helpers/reactHarness')

function frontendModule(relativePath) {
  return `${pathToFileURL(path.resolve(__dirname, '../frontend/src', relativePath)).href}?test=${Date.now()}-${Math.random()}`
}

const FRESH_SONG = {
  key: 'netease:song:11', source: 'netease', sourceId: '11', title: '新歌一', artist: '新人歌手', album: '新专辑',
  coverUrl: 'http://p1.music.126.net/fresh.jpg', durationMs: 181000,
  style: 'pop', styleLabel: '流行', reason: '最近上架的新歌',
}
const GUESS_SONG = {
  key: 'netease:song:22', source: 'netease', sourceId: '22', title: '相似歌', artist: '相似歌手', album: '相似专辑',
  coverUrl: null, durationMs: 200000, style: 'folk', styleLabel: '民谣', reason: '和你常听的《夜航星》很像',
}

function stubClient(overrides = {}, log = []) {
  const base = {
    newSongs: async (limit) => { log.push(['newSongs', limit]); return Array.from({ length: Math.min(limit, 12) }, (_, i) => ({ ...FRESH_SONG, key: `netease:song:${100 + i}`, sourceId: String(100 + i), title: `新歌${i + 1}` })) },
    guess: async (limit) => { log.push(['guess', limit]); return Array.from({ length: Math.min(limit, 2) }, (_, i) => ({ ...GUESS_SONG, key: `netease:song:${200 + i}`, sourceId: String(200 + i), title: `相似${i + 1}` })) },
    genres: async (keys, limit) => { log.push(['genres', keys.join(','), limit]); return keys.map((key) => ({ key, label: key === 'pop' ? '流行' : '民谣', songs: [{ ...GUESS_SONG, key: 'netease:song:301', sourceId: '301', title: `${key}曲目` }] })) },
  }
  return { ...base, ...overrides }
}

describe('发现页数据适配', () => {
  it('推荐歌曲与搜索页共用播放模型，封面走白名单、时长缺省回退', async () => {
    const { toDiscoverSong } = await import(frontendModule('services/music/discover.ts'))
    const song = toDiscoverSong({
      key: 'netease:song:11', source: 'netease', sourceId: '11', title: '新歌一',
      artist: '', album: '', coverUrl: 'http://p1.music.126.net/a.jpg',
      durationMs: 0, duration: '', style: 'pop', styleLabel: '流行', reason: '最近上架的新歌',
    })
    assert.equal(song.kind, 'song')
    assert.equal(song.artist, '未知艺术家')
    assert.equal(song.album, '未归档')
    assert.equal(song.coverUrl, 'https://p1.music.126.net/a.jpg')
    assert.equal(song.duration, '0:00')
    assert.match(song.description, /新歌/)

    const unsafe = toDiscoverSong({
      key: 'local:7', source: 'local', sourceId: '7', title: '站内歌',
      artist: '本地歌手', album: '本地专辑', coverUrl: 'javascript:alert(1)',
      durationMs: 65000, duration: '', style: 'jazz', styleLabel: '爵士', reason: '',
    })
    assert.match(unsafe.coverUrl, /album-placeholder/)
    assert.equal(unsafe.duration, '1:05')
    assert.match(unsafe.description, /爵士/)
  })

  it('发现客户端只发 GET 同源请求，错误按状态码脱敏，genres 逐项收口', async () => {
    const { createDiscoverClient, DiscoverError } = await import(frontendModule('services/music/discover.ts'))
    const requests = []
    const client = createDiscoverClient(async (url) => {
      requests.push(String(url))
      if (String(url).includes('/guess')) return { ok: false, status: 502, async json() { return { message: 'x' } } }
      if (String(url).includes('/genres')) {
        return {
          ok: true, status: 200,
          async json() {
            return { genres: [{ key: 'pop', label: '流行', songs: [{ source: 'netease', sourceId: '31', title: '曲风歌', artist: '歌手', album: '专辑', coverUrl: null, durationMs: 9000, style: 'pop', styleLabel: '流行', reason: '因为你常听「流行」' }] }] }
          },
        }
      }
      return { ok: true, status: 200, async json() { return { songs: [{ source: 'netease', sourceId: '32', title: '普通歌', artist: '歌手', album: '专辑', coverUrl: null, durationMs: 9000 }] } } }
    })
    const fresh = await client.newSongs(5)
    assert.equal(fresh.length, 1)
    assert.equal(fresh[0].key, 'netease:song:32')
    await client.guess(8).catch((error) => {
      assert.ok(error instanceof DiscoverError)
      assert.equal(error.status, 502)
      assert.doesNotMatch(error.message, /^x$/)
      assert.match(error.message, /音乐服务|稍后/)
    })
    const genres = await client.genres(['pop'], 6)
    assert.equal(genres.length, 1)
    assert.equal(genres[0].songs[0].key, 'netease:song:31')
    assert.match(genres[0].songs[0].reason, /流行/)
    assert.ok(requests.every((url) => url.startsWith('/api/me/discover/')), '请求应全部落在发现接口')
  })
})

describe('推荐板块 React 渲染', () => {
  async function mount(h, client, props = {}) {
    const { RecommendView } = await import(frontendModule('features/discover/RecommendView.tsx'))
    await h.render(h.React.createElement(RecommendView, { active: true, client, stylesClient: { styles: async () => ({ styles: [{ key: 'pop', label: '流行', count: 4 }, { key: 'all', label: '全部', count: 9 }, { key: 'folk', label: '民谣', count: 2 }], total: 6 }) }, ...props }))
  }

  it('首屏渲染新歌、猜你喜欢与曲风推荐，播放/入队走统一播放模型', async () => {
    const played = [], enqueued = []
    const log = []
    await withReactHarness(async (h) => {
      await mount(h, stubClient({}, log), { play: async (song) => { played.push(song) }, enqueue: (song) => { enqueued.push(song) } })
      assert.ok(h.require('[data-discover-daily]'))
      const fresh = h.require('[data-discover-fresh]')
      assert.match(fresh.textContent, /新歌1/)
      const guess = h.require('[data-discover-guess]')
      assert.match(guess.textContent, /和你常听的《夜航星》很像/)
      const genres = h.require('[data-discover-genres]')
      // stylesClient 里 pop(4) 与 folk(2) 数量最多，被选为曲风推荐列。
      assert.match(genres.textContent, /流行/)
      assert.match(genres.textContent, /民谣/)
      // 点击卡片里的封面播放按钮（事件断言统一走 h.click 的 act 包装）。
      await h.click('[data-discover-song="netease:song:100"] .discover-cover')
      assert.equal(played.length, 1, `played=${played.length} enqueued=${enqueued.length}`)
      assert.equal(played[0].key, 'netease:song:100')
      assert.equal(played[0].kind, 'song')
      await h.click('[data-discover-enqueue="netease:song:101"]')
      assert.equal(enqueued.length, 1)
      assert.equal(enqueued[0].key, 'netease:song:101')
      // 正常路径没有错误文案。
      assert.equal(h.require('[data-discover-status]').textContent, '')
      assert.doesNotMatch(h.document.body.innerHTML, /undefined/)
    })
  })

  it('换一批会重新请求猜你喜欢并替换列表', async () => {
    let guessCalls = 0
    await withReactHarness(async (h) => {
      await mount(h, stubClient({ guess: async (limit) => { guessCalls += 1; return guessCalls > 1 ? [{ ...GUESS_SONG, sourceId: '999', title: '换一批的歌' }] : [{ ...GUESS_SONG }] } }))
      await h.click('[data-discover-guess-refresh]')
      assert.match(h.require('[data-discover-guess]').textContent, /换一批的歌/)
      assert.equal(guessCalls, 2)
    })
  })

  it('接口失败与空数据渲染可读空态，不阻塞横幅', async () => {
    await withReactHarness(async (h) => {
      await mount(h, stubClient({
        newSongs: async () => { throw new Error('音乐服务暂时不可用，请稍后重试') },
        guess: async () => [],
        genres: async () => [],
      }))
      assert.ok(h.require('[data-discover-daily]'))
      assert.match(h.require('[data-discover-recommend]').textContent, /稍后再看看|听几首歌|越来越懂你/)
    })
  })
})

describe('发现页壳与板块切换', () => {
  it('顶部三大切换可用：推荐 / 盲盒嵌入 / 歌手占位', async () => {
    await withReactHarness(async (h) => {
      const DiscoverPage = (await import(frontendModule('features/discover/DiscoverPage.tsx'))).default
      await h.render(h.React.createElement(DiscoverPage, { active: true }))
      const page = h.require('[data-discover-page]')
      assert.equal(page.hidden, false)
      for (const key of ['rec', 'box', 'artist']) assert.ok(h.require(`[data-discover-tab="${key}"]`), `缺少 tab ${key}`)
      // 默认落在推荐板块；默认 fetch 不可用属于预期，推荐板块仍要挂出来。
      assert.equal(h.require('[data-discover-panel="rec"]').hidden, false)
      await h.click('[data-discover-tab="artist"]')
      assert.equal(h.require('[data-discover-panel="artist"]').hidden, false)
      assert.match(h.require('[data-discover-panel="artist"]').textContent, /歌手|ARTISTS/)
      await h.click('[data-discover-tab="box"]')
      assert.equal(h.require('[data-discover-panel="box"]').hidden, false)
      // 盲盒整页懒挂载：Suspense 解析后出现盲盒页面壳。
      await h.until(() => h.query('[data-blind-box-page]'), '盲盒页面未挂载')
      await h.click('[data-discover-tab="rec"]')
      assert.equal(h.require('[data-discover-panel="rec"]').hidden, false)
      assert.equal(h.require('[data-discover-panel="box"]').hidden, true)
    })
  })
})
