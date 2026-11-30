// 发现页：一个页面装三个板块（推荐 / 音乐盲盒 / 歌手），顶部大 tab 切换。
// 盲盒整页原样嵌入（保留抽取轨道与右侧榜单）；歌手页占位待后续版本实现。
import { Suspense, lazy, useEffect, useMemo, useState } from 'react'
import { usePageVisibility } from '../../shared/react/hooks.ts'
import { RecommendView, type RecommendViewProps } from './RecommendView.tsx'

const BlindBoxPage = lazy(() => import('../blind-box/BlindBoxPage.tsx'))

type DiscoverTab = 'rec' | 'box' | 'artist'

const TABS: Array<[DiscoverTab, string, string]> = [
  ['rec', '推荐', 'RECOMMEND'],
  ['box', '音乐盲盒', 'BLIND BOX'],
  ['artist', '歌手', 'ARTISTS'],
]

const TAB_META: Record<DiscoverTab, string> = {
  rec: 'RECOMMEND · 每日更新',
  box: 'BLIND BOX · 封面轨道',
  artist: 'ARTISTS · 敬请期待',
}

export interface DiscoverPageProps {
  active?: boolean
  play?: (song: Parameters<NonNullable<RecommendViewProps['play']>>[0]) => Promise<unknown> | void
  enqueue?: (song: Parameters<NonNullable<RecommendViewProps['enqueue']>>[0]) => void
  onNavigateUpload?: () => void
}

export default function DiscoverPage({ active = true, play, enqueue, onNavigateUpload }: DiscoverPageProps) {
  const visible = usePageVisibility(active, 280)
  const [tab, setTab] = useState<DiscoverTab>('rec')
  // 板块懒挂载：第一次切到才挂载，之后保留状态（盲盒抽到一半不会丢）。
  const [visited, setVisited] = useState<Set<DiscoverTab>>(() => new Set<DiscoverTab>(['rec']))
  useEffect(() => {
    setVisited(previous => previous.has(tab) ? previous : new Set(previous).add(tab))
  }, [tab])
  const boxActive = active && tab === 'box'

  const tabButtons = useMemo(() => TABS.map(([key, label, sub]) => (
    <button
      key={key} type="button" role="tab"
      data-discover-tab={key}
      aria-selected={tab === key}
      className={tab === key ? 'is-active' : undefined}
      onClick={() => setTab(key)}
    >
      <span>{label}</span><i>{sub}</i>
    </button>
  )), [tab])

  return (
    <section className="discover-page" data-discover-page hidden={!visible} inert={!active} aria-label="发现">
      <header className="discover-heading">
        <p>DISCOVER / 好音乐在这里</p>
        <h2>DISCOVER <span>/</span> 发现</h2>
        <small>新歌、猜你喜欢、曲风推荐都在「推荐」；不知道听什么就进「音乐盲盒」抽一箱。</small>
      </header>

      <nav className="discover-tabs" role="tablist" aria-label="发现页板块">
        {tabButtons}
        <span className="discover-tabs-meta">{TAB_META[tab]}</span>
      </nav>

      <div className="discover-body">
        <div className="discover-tab-panel" data-discover-panel="rec" hidden={tab !== 'rec'} inert={tab !== 'rec'}>
          {visited.has('rec') && (
            <RecommendView active={active && tab === 'rec'} play={play} enqueue={enqueue} />
          )}
        </div>
        <div className="discover-tab-panel is-box" data-discover-panel="box" hidden={tab !== 'box'} inert={tab !== 'box'}>
          {visited.has('box') && (
            <Suspense fallback={null}>
              <BlindBoxPage active={boxActive} play={play} enqueue={enqueue} onNavigateUpload={onNavigateUpload} />
            </Suspense>
          )}
        </div>
        <div className="discover-tab-panel" data-discover-panel="artist" hidden={tab !== 'artist'} inert={tab !== 'artist'}>
          {visited.has('artist') && (
            <div className="discover-artist-hold">
              <p className="discover-artist-big">歌手 · ARTISTS</p>
              <p>歌手页面正在筹备中：歌手卡片、热门歌曲、相似歌手推荐会在这里出现，敬请期待。</p>
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
