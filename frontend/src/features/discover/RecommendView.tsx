// 发现页 · 推荐板块：每日推荐横幅、新歌速递、猜你喜欢、曲风推荐。
// 数据来自发现接口；任何一路失败都渲染可读空态，不阻塞其他板块。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Icon } from '../../shared/react/ui.tsx'
import { usePageVisibility } from '../../shared/react/hooks.ts'
import type { MusicActions } from '../../shared/music.ts'
import {
  createDiscoverClient,
  toDiscoverSong,
  type DiscoverClient,
  type DiscoverGenre,
  type DiscoverSong,
} from '../../services/music/discover.ts'
import { createBlindBoxClient, type BlindBoxStyle } from '../../services/music/blind-box.ts'

const FRESH_LIMIT = 12
const GUESS_LIMIT = 8
const GENRE_LIMIT = 6
const FALLBACK_GENRES = ['pop', 'folk']

// 每日横幅的日期只在进入板块时算一次，避免午夜跨天引起无意义重渲染。
function dailyCaption() {
  const now = new Date()
  const week = '日一二三四五六'[now.getDay()]
  return { day: now.getDate(), caption: `星期${week} · ${now.getMonth() + 1}月${now.getDate()}日` }
}

// 曲风选择：优先用用户曲库里数量最多的两个风格（排除全部/综合）。
// 曲风选择：优先用用户曲库里数量最多的风格；不足两个时用默认风格补齐，
// 否则只抽过一种风格时推荐页会只剩一个曲风。
function pickGenres(styles: BlindBoxStyle[]): string[] {
  const usable = styles
    .filter((style) => style.key !== 'all' && style.key !== 'other' && style.count > 0)
    .sort((a, b) => b.count - a.count)
    .map((style) => style.key)
  const merged = [...usable, ...FALLBACK_GENRES.filter((key) => !usable.includes(key))]
  return merged.slice(0, 2)
}

export interface RecommendViewProps {
  active?: boolean
  play?: (song: Parameters<MusicActions['play']>[0]) => Promise<unknown> | void
  enqueue?: (song: Parameters<MusicActions['enqueue']>[0]) => void
  client?: DiscoverClient
  stylesClient?: { styles(): Promise<{ styles: BlindBoxStyle[]; total: number }> }
}

export function RecommendView({ active = true, play, enqueue, client: injectedClient, stylesClient: injectedStylesClient }: RecommendViewProps) {
  const visible = usePageVisibility(active, 280)
  const client = useMemo(() => injectedClient ?? createDiscoverClient(), [injectedClient])
  const stylesClient = useMemo(() => injectedStylesClient ?? createBlindBoxClient(), [injectedStylesClient])
  const caption = useMemo(dailyCaption, [])
  const disposedRef = useRef(false)
  const [fresh, setFresh] = useState<DiscoverSong[]>([])
  const [guess, setGuess] = useState<DiscoverSong[]>([])
  const [genres, setGenres] = useState<DiscoverGenre[]>([])
  const [loading, setLoading] = useState(true)
  const [status, setStatus] = useState('')
  const [guessSerial, setGuessSerial] = useState(0)

  const loadGuess = useCallback(async () => {
    try {
      const songs = await client.guess(GUESS_LIMIT)
      if (disposedRef.current) return
      setGuess(songs)
      setGuessSerial(previous => previous + 1)
    } catch (error) {
      if (!disposedRef.current) setStatus(error instanceof Error ? error.message : '推荐暂时拿不到，稍后再试试')
    }
  }, [client])

  useEffect(() => {
    disposedRef.current = false
    void (async () => {
      try {
        const [newSongs, stylePayload] = await Promise.all([
          client.newSongs(FRESH_LIMIT),
          stylesClient.styles().catch(() => ({ styles: [], total: 0 })),
        ])
        if (disposedRef.current) return
        setFresh(newSongs)
        const keys = pickGenres(stylePayload.styles)
        const genrePayload = await client.genres(keys, GENRE_LIMIT).catch(() => [])
        if (disposedRef.current) return
        setGenres(genrePayload)
        setLoading(false)
      } catch (error) {
        if (!disposedRef.current) {
          setLoading(false)
          setStatus(error instanceof Error ? error.message : '推荐暂时拿不到，稍后再试试')
        }
      }
    })()
    void loadGuess()
    return () => { disposedRef.current = true }
  }, [client, stylesClient, loadGuess])

  const songOf = (track: DiscoverSong) => toDiscoverSong(track)
  const playSong = (track: DiscoverSong) => { if (play) void play(songOf(track)) }
  const enqueueSong = (track: DiscoverSong) => { enqueue?.(songOf(track)) }
  const playAll = useCallback(() => {
    const first = guess[0] ?? fresh[0]
    if (first) playSong(first)
    else setStatus('推荐还在准备中，稍等一下')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guess, fresh, play])

  const emptyHint = (text: string) => <p className="discover-empty" role="status">{text}</p>

  return (
    <div className="discover-recommend" data-discover-recommend hidden={!visible} inert={!active}>
      {/* 每日推荐横幅 */}
      <section className="discover-daily" data-discover-daily>
        <div className="discover-daily-date"><b>{caption.day}</b><span>{caption.caption}</span></div>
        <div className="discover-daily-copy">
          <p>DAILY MIX / 每日推荐</p>
          <h3>今天适合听的 30 首</h3>
          <p>根据你最近的播放记录和收藏口味，每天更新一次。先从「猜你喜欢」挑一首开始吧。</p>
        </div>
        <div className="discover-daily-acts">
          <button type="button" className="is-primary" data-discover-play-all onClick={playAll}>
            <Icon name="play" /> 全部播放
          </button>
          <button type="button" data-discover-guess-refresh onClick={() => void loadGuess()}>↻ 换一批</button>
        </div>
      </section>

      <p className="discover-status" data-discover-status role="status">{status}</p>

      {/* 新歌速递 */}
      <section className="discover-section">
        <header className="discover-section-head">
          <div><h3>新歌速递</h3><p>NEW RELEASES / 最近上架</p></div>
        </header>
        {fresh.length ? (
          <div className="discover-fresh" data-discover-fresh>
            {fresh.map((song) => (
              <article key={song.key} className="discover-fresh-card" data-discover-song={song.key}>
                <button type="button" className="discover-cover" aria-label={`播放 ${song.title}`} onClick={() => playSong(song)}>
                  <img src={song.coverUrl || undefined} alt="" loading="lazy" />
                  <span className="discover-cover-fresh-tag">NEW</span>
                  <span className="discover-cover-play"><Icon name="play" /></span>
                </button>
                <h4>{song.title}</h4>
                <p className="discover-who">{song.artist}</p>
                <p className="discover-why">{song.reason || '最近上架的新歌'}</p>
                <button type="button" className="discover-enqueue" data-discover-enqueue={song.key} onClick={() => enqueueSong(song)}>＋ 队列</button>
              </article>
            ))}
          </div>
        ) : emptyHint(loading ? '正在准备推荐…' : '暂时没有新歌推荐，稍后再来看看')}
      </section>

      {/* 猜你喜欢 */}
      <section className="discover-section">
        <header className="discover-section-head">
          <div><h3>猜你喜欢</h3><p>GUESS YOU LIKE / 按口味推荐</p></div>
        </header>
        {guess.length ? (
          <div className="discover-guess" data-discover-guess data-guess-serial={guessSerial}>
            {guess.map((song) => (
              <div key={song.key} className="discover-guess-row" data-discover-song={song.key}>
                <button type="button" className="discover-cover is-small" aria-label={`播放 ${song.title}`} onClick={() => playSong(song)}>
                  <img src={song.coverUrl || undefined} alt="" loading="lazy" />
                </button>
                <span className="discover-copy"><b>{song.title}</b><small>{song.artist} · {song.duration}</small></span>
                <span className="discover-reason">为什么推荐：<i>{song.reason || '根据你的听歌口味'}</i></span>
                <span className="discover-row-acts">
                  <button type="button" className="is-solid" aria-label={`播放 ${song.title}`} onClick={() => playSong(song)}><Icon name="play" /></button>
                  <button type="button" aria-label={`加入队列 ${song.title}`} data-discover-enqueue={song.key} onClick={() => enqueueSong(song)}><Icon name="plus" /></button>
                </span>
              </div>
            ))}
          </div>
        ) : emptyHint(loading ? '正在准备推荐…' : '听几首歌之后，这里会越来越懂你')}
      </section>

      {/* 曲风推荐 */}
      <section className="discover-section">
        <header className="discover-section-head">
          <div><h3>风格推荐</h3><p>BY GENRE / 因为你常听</p></div>
        </header>
        {genres.length ? (
          <>
            <p className="discover-genre-lead">
              根据你的听歌曲风，这些歌你可能也会喜欢：
              {genres.map((genre) => <span key={genre.key} className="discover-chip">{genre.label}</span>)}
            </p>
            <div className="discover-genre-cols" data-discover-genres>
              {genres.map((genre) => (
                <div key={genre.key} className="discover-genre-col" data-discover-genre={genre.key}>
                  <header className="discover-genre-head"><b>{genre.label}</b><span>{genre.songs.length} 首</span></header>
                  {genre.songs.length ? (
                    <ul>
                      {genre.songs.map((song, index) => (
                        <li key={song.key} data-discover-song={song.key} onClick={() => playSong(song)}>
                          <span className="discover-idx">{String(index + 1).padStart(2, '0')}</span>
                          <span className="discover-cover is-tiny"><img src={song.coverUrl || undefined} alt="" loading="lazy" /></span>
                          <span className="discover-copy"><b>{song.title}</b><small>{song.artist}</small></span>
                          <span className="discover-dur">{song.duration}</span>
                        </li>
                      ))}
                    </ul>
                  ) : <p className="discover-empty">这个曲风暂时拿不到推荐</p>}
                </div>
              ))}
            </div>
          </>
        ) : emptyHint(loading ? '正在准备推荐…' : '曲风推荐暂时拿不到，稍后再试试')}
      </section>
    </div>
  )
}
