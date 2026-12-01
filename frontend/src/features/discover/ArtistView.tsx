// 发现页 · 歌手库：地区 / 类别 / 首字母三向筛选，热门歌手与全部歌手列表，
// 点开歌手看热门单曲与相似歌手。关注状态只存本地（localStorage），不写后端。
// 数据来自 /api/me/discover/artists 与 /api/me/discover/artist/:id，失败一律渲染可读空态。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Icon } from '../../shared/react/ui.tsx'
import { usePageVisibility } from '../../shared/react/hooks.ts'
import type { MusicActions } from '../../shared/music.ts'
import {
  createDiscoverClient,
  toDiscoverSong,
  type ArtistArea,
  type ArtistDetail,
  type ArtistKind,
  type DiscoverArtist,
  type DiscoverClient,
  type DiscoverSong,
} from '../../services/music/discover.ts'

const AREA_OPTIONS: Array<[ArtistArea, string]> = [
  ['all', '全部'], ['cn', '华语'], ['us', '欧美'], ['jp', '日本'], ['kr', '韩国'],
]
const KIND_OPTIONS: Array<[ArtistKind, string]> = [
  ['all', '全部'], ['male', '男歌手'], ['female', '女歌手'], ['band', '组合'],
]
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('')
const PAGE_SIZE = 30
const FOLLOW_KEY = 'omc.discover.followed-artists'
const AVATAR_VARIANTS = 8

// 头像没有图片时用「首字母 + 莫兰迪渐变」，同一个歌手每次都是同一档颜色。
function avatarVariant(id: string): number {
  let hash = 0
  for (let index = 0; index < id.length; index += 1) hash = (hash * 31 + id.charCodeAt(index)) % 9973
  return (hash % AVATAR_VARIANTS) + 1
}

function avatarInitial(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) return '?'
  return /^[a-z]/i.test(trimmed) ? trimmed[0].toUpperCase() : trimmed[0]
}

function artistTags(artist: DiscoverArtist): string[] {
  const tags = [artist.region, artist.kind, artist.alias[0]].filter((tag): tag is string => Boolean(tag))
  if (artist.musicSize > 0) tags.push(`${artist.musicSize} 首单曲`)
  return tags
}

function readFollowed(): Set<string> {
  try {
    const raw = globalThis.localStorage?.getItem(FOLLOW_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return new Set(Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [])
  } catch {
    return new Set()
  }
}

function persistFollowed(followed: Set<string>) {
  try {
    globalThis.localStorage?.setItem(FOLLOW_KEY, JSON.stringify([...followed]))
  } catch { /* 无痕模式或禁用存储时只保留内存状态 */ }
}

function ArtistAvatar({ artist, size = '' }: { artist: DiscoverArtist; size?: string }) {
  const className = `discover-artist-avatar${size ? ` is-${size}` : ''}`
  if (artist.coverUrl) {
    return (
      <span className={className}>
        <img src={artist.coverUrl} alt="" loading="lazy" />
      </span>
    )
  }
  return (
    <span className={`${className} av-${avatarVariant(artist.id)}`} aria-hidden="true">
      <i>{avatarInitial(artist.name)}</i>
    </span>
  )
}

export interface ArtistViewProps {
  active?: boolean
  play?: (song: Parameters<MusicActions['play']>[0]) => Promise<unknown> | void
  client?: DiscoverClient
}

export function ArtistView({ active = true, play, client: injectedClient }: ArtistViewProps) {
  const visible = usePageVisibility(active, 280)
  const client = useMemo(() => injectedClient ?? createDiscoverClient(), [injectedClient])

  const [area, setArea] = useState<ArtistArea>('all')
  const [kind, setKind] = useState<ArtistKind>('all')
  const [letter, setLetter] = useState('all')
  const [keyword, setKeyword] = useState('')
  const [query, setQuery] = useState('')

  const [list, setList] = useState<DiscoverArtist[]>([])
  const [total, setTotal] = useState(0)
  const [degraded, setDegraded] = useState(false)
  const [loading, setLoading] = useState(true)
  const [status, setStatus] = useState('')
  const [popular, setPopular] = useState<DiscoverArtist[]>([])

  const [followed, setFollowed] = useState<Set<string>>(readFollowed)
  const [tip, setTip] = useState('')

  const [detailArtist, setDetailArtist] = useState<DiscoverArtist | null>(null)
  const [detail, setDetail] = useState<ArtistDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailStatus, setDetailStatus] = useState('')

  const listSeq = useRef(0)
  const detailSeq = useRef(0)
  const detailCache = useRef(new Map<string, ArtistDetail>())

  // 输入停顿 280ms 再请求，避免每敲一个字都打一次接口。
  useEffect(() => {
    const timer = setTimeout(() => setQuery(keyword.trim()), 280)
    return () => clearTimeout(timer)
  }, [keyword])

  useEffect(() => {
    let disposed = false
    const load = client.popularArtists
    if (typeof load !== 'function') return () => { disposed = true }
    void load.call(client, 6)
      .then((artists) => { if (!disposed) setPopular(artists) })
      .catch(() => { if (!disposed) setPopular([]) })
    return () => { disposed = true }
  }, [client])

  useEffect(() => {
    const seq = ++listSeq.current
    setLoading(true)
    void (async () => {
      try {
        const payload = await client.artists({
          area, type: kind, initial: letter === 'all' ? 'all' : letter, keyword: query, limit: PAGE_SIZE,
        })
        if (seq !== listSeq.current) return
        setList(payload.artists)
        setTotal(payload.total)
        setDegraded(payload.degraded)
        setStatus('')
      } catch (error) {
        if (seq !== listSeq.current) return
        setList([])
        setTotal(0)
        setStatus(error instanceof Error ? error.message : '歌手列表暂时拿不到，稍后再试试')
      } finally {
        if (seq === listSeq.current) setLoading(false)
      }
    })()
  }, [client, area, kind, letter, query])

  const showPopular = !query && area === 'all' && kind === 'all' && letter === 'all'

  const playSong = useCallback((song: DiscoverSong) => {
    if (play) void play(toDiscoverSong(song))
  }, [play])

  const toggleFollow = useCallback((artist: DiscoverArtist) => {
    const isFollowing = followed.has(artist.id)
    const next = new Set(followed)
    if (isFollowing) next.delete(artist.id)
    else next.add(artist.id)
    setFollowed(next)
    persistFollowed(next)
    setTip(isFollowing ? `已取消关注 ${artist.name}` : `已关注 ${artist.name}，上新会提醒你`)
  }, [followed])

  useEffect(() => {
    if (!tip) return
    const timer = setTimeout(() => setTip(''), 2200)
    return () => clearTimeout(timer)
  }, [tip])

  const closeDetail = useCallback(() => {
    detailSeq.current += 1
    setDetailArtist(null)
    setDetail(null)
    setDetailStatus('')
    setDetailLoading(false)
  }, [])

  const openDetail = useCallback((artist: DiscoverArtist) => {
    const seq = ++detailSeq.current
    setDetailArtist(artist)
    setDetailStatus('')
    const cached = detailCache.current.get(artist.id)
    if (cached) {
      setDetail(cached)
      setDetailLoading(false)
      return
    }
    setDetail(null)
    setDetailLoading(true)
    void (async () => {
      try {
        const payload = await client.artist(artist.id)
        if (seq !== detailSeq.current) return
        detailCache.current.set(artist.id, payload)
        setDetail(payload)
      } catch (error) {
        if (seq !== detailSeq.current) return
        setDetailStatus(error instanceof Error ? error.message : '歌手资料暂时拿不到，稍后再试试')
      } finally {
        if (seq === detailSeq.current) setDetailLoading(false)
      }
    })()
  }, [client])

  // Esc 关闭浮层；只在浮层打开时挂监听。
  useEffect(() => {
    if (!detailArtist) return
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') closeDetail() }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [detailArtist, closeDetail])

  const activeDetail = detail?.artist ?? detailArtist
  const emptyHint = loading ? '正在找歌手…' : '这个筛选下还没有歌手，换个地区、类别或首字母试试'

  return (
    <div className="discover-artist" data-discover-artist hidden={!visible} inert={!active}>
      <header className="discover-artist-head">
        <div className="discover-artist-title">
          <p className="is-kick">ARTISTS / 歌手库</p>
          <h3>找到你喜欢的声音<span>按地区 · 类别 · 首字母</span></h3>
          <p>按地区、类别和首字母浏览，点开歌手可看热门歌曲与相似歌手；关注后在这里留个记号。</p>
        </div>
        <label className="discover-artist-search">
          <Icon name="search" />
          <input
            type="search"
            data-artist-search
            value={keyword}
            placeholder="搜索歌手名字…"
            aria-label="搜索歌手"
            onChange={(event) => setKeyword(event.target.value)}
          />
        </label>
      </header>

      <div className="discover-artist-filters">
        <div className="discover-artist-frow">
          <span className="discover-artist-label">地区</span>
          <div className="discover-artist-chips">
            {AREA_OPTIONS.map(([key, label]) => (
              <button
                key={key} type="button" data-artist-area={key}
                aria-pressed={area === key}
                className={area === key ? 'is-on' : undefined}
                onClick={() => setArea(key)}
              >{label}</button>
            ))}
          </div>
        </div>
        <div className="discover-artist-frow">
          <span className="discover-artist-label">类别</span>
          <div className="discover-artist-chips">
            {KIND_OPTIONS.map(([key, label]) => (
              <button
                key={key} type="button" data-artist-kind={key}
                aria-pressed={kind === key}
                className={kind === key ? 'is-on' : undefined}
                onClick={() => setKind(key)}
              >{label}</button>
            ))}
          </div>
        </div>
        <div className="discover-artist-frow">
          <span className="discover-artist-label">首字母</span>
          <div className="discover-artist-letters">
            <button
              type="button" data-artist-letter="all"
              aria-pressed={letter === 'all'}
              className={letter === 'all' ? 'is-on' : undefined}
              onClick={() => setLetter('all')}
            >全部</button>
            {LETTERS.map((item) => (
              <button
                key={item} type="button" data-artist-letter={item}
                aria-pressed={letter === item}
                className={letter === item ? 'is-on' : undefined}
                onClick={() => setLetter(item)}
              >{item}</button>
            ))}
          </div>
        </div>
      </div>

      <p className="discover-artist-status" data-artist-status role="status">
        {status || (degraded ? '分类筛选暂时不可用，先列出能拿到的歌手' : '')}
      </p>

      {showPopular && popular.length > 0 && (
        <section className="discover-artist-block" data-artist-popular>
          <header className="discover-artist-block-head">
            <b><i>#</i>热门歌手</b><span>POPULAR NOW</span><span className="is-line" />
          </header>
          <div className="discover-artist-featured">
            {popular.map((artist) => (
              <article key={artist.id} className="discover-artist-card" data-artist-card={artist.id}>
                <button type="button" className="discover-artist-open" onClick={() => openDetail(artist)} aria-label={`查看 ${artist.name}`}>
                  <ArtistAvatar artist={artist} />
                  <b className="is-name">{artist.name}</b>
                  <span className="discover-artist-tags">
                    {artistTags(artist).map((tag) => <i key={tag}>{tag}</i>)}
                  </span>
                </button>
                <button
                  type="button"
                  className={`discover-artist-follow${followed.has(artist.id) ? ' is-on' : ''}`}
                  data-artist-follow={artist.id}
                  aria-pressed={followed.has(artist.id)}
                  onClick={() => toggleFollow(artist)}
                >{followed.has(artist.id) ? '✓ 已关注' : '＋ 关注'}</button>
              </article>
            ))}
          </div>
        </section>
      )}

      <section className="discover-artist-block">
        <header className="discover-artist-block-head">
          <b><i>#</i>全部歌手</b>
          <span data-artist-count>{loading && !list.length ? '正在加载…' : `共 ${total} 位`}</span>
          <span className="is-line" />
        </header>
        {list.length > 0 ? (
          <div className="discover-artist-grid" data-artist-grid>
            {list.map((artist) => (
              <div key={artist.id} className="discover-artist-row" data-artist-card={artist.id}>
                <button type="button" className="discover-artist-open" onClick={() => openDetail(artist)} aria-label={`查看 ${artist.name}`}>
                  <ArtistAvatar artist={artist} size="small" />
                  <span className="discover-artist-copy">
                    <b>{artist.name}</b>
                    <small>{artistTags(artist).join(' · ') || '暂无资料'}</small>
                  </span>
                </button>
                <button
                  type="button"
                  className={`discover-artist-follow${followed.has(artist.id) ? ' is-on' : ''}`}
                  data-artist-follow={artist.id}
                  aria-pressed={followed.has(artist.id)}
                  onClick={() => toggleFollow(artist)}
                >{followed.has(artist.id) ? '已关注' : '＋ 关注'}</button>
              </div>
            ))}
          </div>
        ) : (
          <p className="discover-artist-empty" data-artist-empty role="status">{emptyHint}</p>
        )}
      </section>

      {detailArtist && (
        <div
          className="discover-artist-mask" data-artist-mask
          onClick={(event) => { if (event.target === event.currentTarget) closeDetail() }}
        >
          <div className="discover-artist-detail" data-artist-detail role="dialog" aria-modal="true" aria-label={`${detailArtist.name} 的资料`}>
            <button type="button" className="discover-artist-close" data-artist-close aria-label="关闭" onClick={closeDetail}>×</button>
            <div className="discover-artist-dtop">
              <ArtistAvatar artist={activeDetail ?? detailArtist} size="large" />
              <div className="discover-artist-dinfo">
                <h3>{activeDetail?.name ?? detailArtist.name}</h3>
                <span className="discover-artist-tags">
                  {artistTags(activeDetail ?? detailArtist).map((tag) => <i key={tag}>{tag}</i>)}
                </span>
                <p>{activeDetail?.briefDesc || '这位歌手还没有公开简介，先从热门单曲听起。'}</p>
                <button
                  type="button"
                  className={`discover-artist-dfollow${followed.has(detailArtist.id) ? ' is-on' : ''}`}
                  data-artist-follow={detailArtist.id}
                  aria-pressed={followed.has(detailArtist.id)}
                  onClick={() => toggleFollow(activeDetail ?? detailArtist)}
                >{followed.has(detailArtist.id) ? '✓ 已关注' : '＋ 关注'}</button>
              </div>
            </div>

            <p className="discover-artist-dstatus" role="status">{detailStatus}</p>

            <section className="discover-artist-dsec">
              <h4>{detail?.songs.length ? `热门歌曲 TOP ${detail.songs.length}` : '热门歌曲'}</h4>
              {detail?.songs.length ? (
                <ul className="discover-artist-songs">
                  {detail.songs.map((song, index) => (
                    <li key={song.key} data-artist-song={song.key}>
                      <span className="discover-artist-no">{String(index + 1).padStart(2, '0')}</span>
                      <span className="discover-artist-copy"><b>{song.title}</b><small>{song.album}</small></span>
                      <span className="discover-artist-dur">{song.duration}</span>
                      <button type="button" aria-label={`播放 ${song.title}`} onClick={() => playSong(song)}><Icon name="play" /></button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="discover-artist-empty">{detailLoading ? '正在取热门歌曲…' : '暂时拿不到这位歌手的歌曲'}</p>
              )}
            </section>

            <section className="discover-artist-dsec">
              <h4>相似歌手</h4>
              {detail?.similar.length ? (
                <div className="discover-artist-similar">
                  {detail.similar.map((artist) => (
                    <button key={artist.id} type="button" data-artist-similar={artist.id} onClick={() => openDetail(artist)}>
                      <ArtistAvatar artist={artist} size="mini" />{artist.name}
                    </button>
                  ))}
                </div>
              ) : (
                <p className="discover-artist-empty">{detailLoading ? '正在找相似歌手…' : '暂时没有相似歌手推荐'}</p>
              )}
            </section>
          </div>
        </div>
      )}

      {tip && <p className="discover-artist-tip" data-artist-tip role="status">{tip}</p>}
    </div>
  )
}
