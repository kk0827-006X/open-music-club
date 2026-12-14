import { lazy, Suspense, useCallback, useState } from 'react';
import { SongSearchPanel } from '../features/search/SongSearchPanel';
import { GooeySearch } from '../shared/react/aceternity/GooeySearch';
import { ArchiveProgress } from '../features/music-library/ArchiveLoading';
import { LibraryView } from '../features/music-library/LibraryView.tsx';
import type { DemoAlbum } from '../features/music-library/album-data.ts';
import { albumTrack } from '../features/music-library/tracks.ts';
import { loadPersonalAlbum } from '../features/music-library/personal-albums.ts';
import { usePersonalAlbums } from '../features/music-library/use-personal-albums.ts';
import {
  createSearchAlbumSelection,
  type SearchAlbumSelection,
} from '../features/music-library/search-album.ts';
import { POST_SECTIONS, type PostSection } from '../features/post-office/types.ts';
import { PlayerView } from '../features/player/PlayerView.tsx';
import { SettingsDialog } from '../features/settings/SettingsDialog.tsx';
import {
  readKeepPlayerVisible,
  saveKeepPlayerVisible,
} from '../features/settings/player-visibility.ts';
import { Brand, Icon } from '../shared/react/ui.tsx';
import { ErrorBoundary } from '../shared/react/ErrorBoundary.tsx';
import type { PlayerCommands, WorkspaceProps, WorkspaceRefs } from './types.ts';
import type { useWorkspaceNavigation } from './hooks/use-workspace-navigation.ts';
import type { useWorkspaceScene } from './hooks/use-workspace-scene.ts';
import DiscoverWorkspace from './DiscoverWorkspace.tsx';

const UploadMusicForm = lazy(() => import('../features/upload/UploadMusicForm.tsx'));
const UserPage = lazy(() => import('../features/user/UserPage.tsx'));
const AvatarStudio = lazy(() => import('../features/avatar/AvatarStudio.tsx'));
const FootprintPage = lazy(() => import('../features/footprint/FootprintPage.tsx'));
const PostOfficePage = lazy(() => import('../features/post-office/PostOfficePage.tsx'));
const tabs = [
  ['library', '音乐库', 'library'],
  ['discover', '发现', 'discover'],
  ['search', '搜索', 'search'],
  ['footprint', '音乐足迹', 'route'],
  ['user', '用户', 'user'],
] as const;

interface WorkspaceViewProps {
  workspace: WorkspaceProps;
  refs: WorkspaceRefs;
  navigation: ReturnType<typeof useWorkspaceNavigation>;
  archiveScene: ReturnType<typeof useWorkspaceScene>;
  playerCommands: PlayerCommands;
  client: NonNullable<WorkspaceProps['personalLibrary']>;
  footprints: NonNullable<WorkspaceProps['footprintClient']>;
  selected: DemoAlbum;
  onSelected: (album: DemoAlbum) => void;
  expanded: boolean;
  onExpandedChanged: (open: boolean) => void;
  onSettingsOpenChanged: (open: boolean) => void;
}

export function WorkspaceView({
  workspace,
  refs,
  navigation,
  archiveScene,
  playerCommands,
  client,
  footprints,
  selected,
  onSelected,
  expanded,
  onExpandedChanged,
  onSettingsOpenChanged,
}: WorkspaceViewProps) {
  const {
    role = 'user',
    player,
    queue,
    footprintRevision = 0,
    recentPlaybackRevision = 0,
    onLogout,
    onAccountClosed,
    onOpenRoom,
    onPersonalQueueReady,
    initialIndex = 0,
  } = workspace;
  const {
    archive,
    sceneContainer,
    library,
    playerView,
    settings,
    user,
    footprint,
    post,
    inputRef,
  } = refs;
  const { page, route, visited, show, songQuery, setSongQuery } = navigation;
  const postActive = route === 'post';
  const [postSection, setPostSection] = useState<PostSection>('inbox');
  const [postUnread, setPostUnread] = useState(0);
  const [searchAlbum, setSearchAlbum] = useState<SearchAlbumSelection>();
  const [keepPlayerVisible, setKeepPlayerVisible] = useState(readKeepPlayerVisible);
  const changePlayerVisibility = (enabled: boolean) => {
    saveKeepPlayerVisible(enabled);
    setKeepPlayerVisible(enabled);
  };
  const closeSearch = () => setSongQuery(null);
  const openFriends = useCallback(() => show('user'), [show]);
  const { scene, entryPhase, pageEntryPhase, entering } = archiveScene;
  const { albums, refresh } = usePersonalAlbums(client, page === 'archive', recentPlaybackRevision);
  const collectionChanged = useCallback(() => {
    refresh();
    if (page === 'user') void user.current?.refresh();
  }, [page, refresh, user]);
  return (
    <main
      ref={archive}
      className="album-archive"
      data-album-archive
      data-view={page}
      data-entry-phase={pageEntryPhase}
      data-archive-list={entryPhase === 'failed' || undefined}
      data-layout={entering ? 'opening' : undefined}
      onErrorCapture={(event) => {
        const image = event.target;
        if (
          image instanceof HTMLImageElement &&
          !image.src.endsWith('/images/album-placeholder-01.svg')
        )
          image.src = '/images/album-placeholder-01.svg';
      }}
    >
      <Brand statistics />
      {entering && (
        <ArchiveProgress
          phase={entryPhase}
          stage={archiveScene.loadStage}
          received={archiveScene.modelProgress}
          onSkip={entryPhase === 'loading' ? scene?.useList : scene?.skipEntry}
        />
      )}
      <nav
        className="archive-nav"
        data-archive-navigation
        inert={entering ? true : undefined}
        aria-label="音乐功能预览"
      >
        {tabs.map(([id, label, icon]) =>
          id === 'search' ? (
            <GooeySearch
              key={id}
              inputRef={inputRef}
              onDismissResults={songQuery && !expanded ? closeSearch : undefined}
              onSearch={(term) => {
                library.current?.cancelSearchJump();
                playerCommands.closeQueue();
                setSongQuery((previous) => ({ term, serial: (previous?.serial ?? 0) + 1 }));
              }}
            />
          ) : (
            <button
              key={id}
              type="button"
              data-nav={id}
              aria-label={label}
              aria-current={page === (id === 'library' ? 'archive' : id) ? 'page' : undefined}
              onClick={() => show(id === 'library' ? 'archive' : id)}
            >
              <Icon name={icon} />
              <span>{label}</span>
            </button>
          ),
        )}
        <i aria-hidden="true" />
        <button
          type="button"
          data-nav="settings"
          aria-label="设置"
          onClick={(event) => {
            playerCommands.closeQueue();
            settings.current?.show(event.currentTarget);
          }}
        >
          <Icon name="settings" />
          <span>设置</span>
        </button>
      </nav>
      <section
        className="album-wave-stage"
        data-wave-field
        tabIndex={0}
        aria-label="三维专辑档案选择"
        inert={page !== 'archive' || entering || entryPhase === 'failed'}
      >
        <div ref={sceneContainer} className="archive-three-scene" data-three-scene />
      </section>
      <LibraryView
        ref={library}
        scene={scene}
        actions={playerCommands}
        onPlayAlbum={playerCommands.replaceAndPlay}
        onSelected={onSelected}
        onModeChanged={() => undefined}
        active={page === 'archive' && !entering}
        initialIndex={initialIndex}
        fallback={archiveScene.failure}
        onRetry={archiveScene.retry}
        personalAlbums={albums}
        searchAlbum={searchAlbum}
        recentPlaybackRevision={recentPlaybackRevision}
        loadPersonalTracks={(album, signal) => loadPersonalAlbum(client, album, signal)}
      />
      <ErrorBoundary>
        <Suspense fallback={null}>
          <div data-user-host>
            {visited.has('user') && (
              <UserPage
                ref={user}
                active={page === 'user'}
                role={role}
                play={playerCommands.play}
                enqueue={playerCommands.enqueue}
                client={client}
                uploadView={
                  route === 'userUpload' ? 'form' : route === 'userUploads' ? 'list' : undefined
                }
                onUploadViewChange={(view) =>
                  show(view === 'form' ? 'userUpload' : view === 'list' ? 'userUploads' : 'user')
                }
                renderUpload={(props) => <UploadMusicForm {...props} />}
                renderAvatar={(active, onDialogChange) => (
                  <AvatarStudio
                    active={active}
                    onDialogChange={onDialogChange}
                    song={{
                      player,
                      read: async (...args) => {
                        const { readSongSamples } =
                          await import('../features/player/lab/source.ts');
                        return readSongSamples(...args);
                      },
                    }}
                  />
                )}
                choosePlaylist={(track) => {
                  void playerCommands.choosePlaylist(track);
                }}
                changed={() => {
                  void playerCommands.syncLiked();
                }}
              />
            )}
          </div>
          <div data-discover-host>
            {visited.has('discover') && (
              <DiscoverWorkspace
                active={page === 'discover'}
                player={playerCommands}
                recentPlayed={client.recentPlayed}
                onNavigateUpload={() => show('userUpload')}
              />
            )}
          </div>
          <div data-footprint-host>
            {visited.has('footprint') && (
              <FootprintPage
                ref={footprint}
                active={page === 'footprint'}
                play={playerCommands.play}
                enqueue={playerCommands.enqueue}
                client={footprints}
                revision={footprintRevision}
                postOffice={{
                  active: postActive,
                  onLeave: () => show('footprint'),
                  section: postSection,
                  items: POST_SECTIONS.map((entry) => ({
                    ...entry,
                    data: { 'data-post-tab': entry.id },
                    unread: entry.id === 'inbox' ? postUnread : 0,
                    select: () => {
                      if (post.current) post.current.selectSection(entry.id);
                      else setPostSection(entry.id);
                      if (!postActive) show('post');
                    },
                  })),
                  content: (
                    <Suspense fallback={null}>
                      <PostOfficePage
                        ref={post}
                        active={postActive}
                        section={postSection}
                        onSectionChange={setPostSection}
                        onUnreadChange={setPostUnread}
                        openFriends={openFriends}
                        role={role}
                        play={playerCommands.play}
                        enqueue={playerCommands.enqueue}
                        personalLibrary={client}
                      />
                    </Suspense>
                  ),
                }}
              />
            )}
          </div>
        </Suspense>
      </ErrorBoundary>
      <div className="archive-player-layer" inert={entering ? true : undefined}>
        <PlayerView
          ref={playerView}
          player={player}
          queue={queue}
          personalLibrary={client}
          root={archive}
          selectedAlbum={selected}
          defaultTrack={albumTrack(selected)}
          keepPlayerVisible={keepPlayerVisible}
          onExpandedChanged={onExpandedChanged}
          collectionChanged={collectionChanged}
          onOpenRoom={onOpenRoom}
          onPersonalQueueReady={onPersonalQueueReady}
        />
      </div>
      {songQuery && (
        <SongSearchPanel
          query={songQuery}
          open={!expanded}
          onClose={closeSearch}
          onFocusToggle={() => {
            const input = inputRef.current;
            if (input && !input.disabled) input.focus({ preventScroll: true });
            else
              archive.current
                ?.querySelector<HTMLButtonElement>('[data-nav="search"]')
                ?.focus({ preventScroll: true });
          }}
          onPlay={playerCommands.play}
          onAlbumSelected={(result) => {
            playerCommands.closeQueue();
            setSearchAlbum(createSearchAlbumSelection(result));
            show('archive');
          }}
          onSave={(track) => {
            void playerCommands.choosePlaylist(track);
          }}
        />
      )}
      <SettingsDialog
        qualityPlayer={player}
        lowPerformance={archiveScene.lowPerformance}
        onLowPerformanceChange={archiveScene.changeLowPerformance}
        role={role}
        playbackMotion={archiveScene.playbackMotion}
        onPlaybackMotionChange={archiveScene.changePlaybackMotion}
        lowArchiveQuality={archiveScene.lowArchiveQuality}
        onLowArchiveQualityChange={archiveScene.changeLowArchiveQuality}
        keepPlayerVisible={keepPlayerVisible}
        onKeepPlayerVisibleChange={changePlayerVisibility}
        ref={settings}
        logout={onLogout}
        onAccountClosed={onAccountClosed}
        onOpen={() => onSettingsOpenChanged(true)}
        onClose={() => onSettingsOpenChanged(false)}
      />
    </main>
  );
}
