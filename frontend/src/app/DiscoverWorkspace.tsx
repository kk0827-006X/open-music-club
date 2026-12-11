import { lazy, Suspense, useId, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import type { PersonalTrack } from '../services/music/personal-library.ts';
import { createDiscoverClient } from '../services/music/discover.ts';
import { TabButtons } from '../shared/react/TabButtons.tsx';
import { usePageMotion } from '../shared/react/page-transitions.ts';
import type { PlayerCommands } from './types.ts';

const BlindBoxPage = lazy(() => import('../features/blind-box/BlindBoxPage.tsx'));
const RecommendView = lazy(() => import('../features/discover/RecommendView.tsx'));

const tabs = [
  ['recommend', '推荐'],
  ['blind-box', '音乐盲盒'],
] as const;
type Tab = (typeof tabs)[number][0];

export default function DiscoverWorkspace({
  active,
  player,
  recentPlayed,
  onNavigateUpload,
}: {
  active: boolean;
  player: Pick<PlayerCommands, 'play' | 'enqueue' | 'replaceAndPlay'>;
  recentPlayed: (signal?: AbortSignal) => Promise<PersonalTrack[]>;
  onNavigateUpload: () => void;
}) {
  const id = useId();
  const pageMotion = usePageMotion(active);
  const [tab, setTab] = useState<Tab>('recommend');
  const [visited, setVisited] = useState(() => new Set<Tab>(['recommend']));
  const client = useMemo(() => createDiscoverClient(undefined, recentPlayed), [recentPlayed]);
  const panelId = (value: Tab) => `${id}-panel-${value}`;

  return (
    <motion.section
      className="discover-workspace"
      data-discover-page
      {...pageMotion}
      aria-label="发现"
    >
      <TabButtons
        id={id}
        className="discover-mode-tabs"
        label="发现板块"
        selected={tab}
        options={tabs}
        panelId={panelId}
        dataAttribute="data-discover-tab"
        onSelect={(value) => {
          setTab(value);
          setVisited((previous) => (previous.has(value) ? previous : new Set(previous).add(value)));
        }}
      />
      {tabs.map(([value]) => (
        <div
          key={value}
          role="tabpanel"
          id={panelId(value)}
          aria-labelledby={`${id}-${value}`}
          hidden={tab !== value}
          tabIndex={0}
        >
          <Suspense
            fallback={
              <p className="discover-loading" role="status">
                正在加载…
              </p>
            }
          >
            {visited.has(value) &&
              (value === 'recommend' ? (
                <RecommendView
                  active={active && tab === value}
                  visible={!pageMotion.hidden && tab === value}
                  client={client}
                  play={player.play}
                  enqueue={player.enqueue}
                  playAll={(tracks) => player.replaceAndPlay(tracks, '推荐')}
                />
              ) : (
                <BlindBoxPage
                  active={active && tab === value}
                  presentationActive={tab === value}
                  play={player.play}
                  enqueue={player.enqueue}
                  onNavigateUpload={onNavigateUpload}
                />
              ))}
          </Suspense>
        </div>
      ))}
    </motion.section>
  );
}
