import { forwardRef, useImperativeHandle, useMemo } from 'react';
import { motion } from 'motion/react';
import { CollapsibleSidebarLayout } from '../../shared/react/CollapsibleSidebarLayout.tsx';
import LineSidebar from '../../shared/react/LineSidebar.tsx';
import { usePageMotion, useSectionTransition } from '../../shared/react/page-transitions.ts';
import { Icon, IconButton } from '../../shared/react/ui.tsx';
import { createPostOfficeClient, type PostLetter } from '../../services/post-office.ts';
import { ComposeView } from './ComposeView.tsx';
import { ConfirmDeleteModal } from './ConfirmDeleteModal.tsx';
import { GalleryView } from './GalleryView.tsx';
import { LetterDetail } from './LetterDetail.tsx';
import { MailboxView } from './MailboxView.tsx';
import { PenPalsView } from './PenPalsView.tsx';
import { PreferencesModal } from './PreferencesModal.tsx';
import { TrashView } from './TrashView.tsx';
import {
  POST_SECTIONS,
  type ComposeInitial,
  type MailboxDirection,
  type PostOfficePageHandle,
  type PostOfficePageProps,
  type PostSection,
} from './types.ts';
import { usePostOfficeState } from './usePostOfficeState.ts';

export const PostOfficePage = forwardRef<PostOfficePageHandle, PostOfficePageProps>(
  function PostOfficePage(
    { active, role = 'user', play, enqueue, openFriends, client, personalLibrary },
    ref,
  ) {
    const api = useMemo(() => client ?? createPostOfficeClient(), [client]);
    const pageMotion = usePageMotion(active);
    const {
      changing,
      run: transitionSection,
      finish: finishSection,
    } = useSectionTransition(active);

    const state = usePostOfficeState({
      active,
      api,
      play,
      enqueue,
      loadProfile: personalLibrary?.profile ? () => personalLibrary.profile() : undefined,
      finishSection,
    });

    useImperativeHandle(
      ref,
      () => ({
        get hasOpenDialog() {
          return state.prefsOpen || state.confirmDialog !== null;
        },
      }),
      [state.prefsOpen, state.confirmDialog],
    );

    const switchSection = (next: PostSection) => {
      if (next === state.section && !state.composing && !state.route) return;
      transitionSection(() => {
        state.setComposing(null);
        state.setSection(next);
        state.setSelectedLetter(null);
        state.setThread(null);
        state.setRoute(null);
        state.setFeedback({ text: '', error: false });
        if (next === 'inbox') {
          state.setPenPalFilter(null);
          state.setActiveSearch('');
          state.setSearchDraft('');
          state.setFilter('');
        }
      });
    };

    const switchBox = (next: MailboxDirection) => {
      if (next === state.box && !state.activeSearch) return;
      state.setBox(next);
      state.setFilter('');
      state.setActiveSearch('');
      state.setSearchDraft('');
      state.setSelectedLetter(null);
      state.setThread(null);
      state.setFeedback({ text: '', error: false });
    };

    const openCompose = (initial: ComposeInitial = {}) => {
      transitionSection(() => {
        state.setSelectedLetter(null);
        state.setThread(null);
        state.setComposing(initial);
        state.setFeedback({ text: '', error: false });
      });
    };

    const openReply = (letter: PostLetter) => {
      openCompose({
        parentId: letter.id,
        recipientId: letter.sender.id ?? undefined,
        recipientName: letter.sender.nickname,
        trackKey: letter.track?.key ?? null,
        trackTitle: letter.track?.title ?? null,
        trackArtist: letter.track?.artist ?? null,
      });
    };

    const openEditDraft = (letter: PostLetter) => {
      openCompose({
        draftId: letter.id,
        recipientId: letter.recipient.id ?? undefined,
        parentId: letter.parentId ?? undefined,
        trackKey: letter.track?.key ?? null,
        trackTitle: letter.track?.title ?? null,
        trackArtist: letter.track?.artist ?? null,
        note: letter.note,
        attachments: letter.attachments ?? [],
        recipientName: letter.recipient.nickname,
      });
    };

    const showUnread = (state.settings?.notifyInApp ?? state.overview?.notifyInApp) !== false;
    const unreadCount = state.overview?.unread ?? 0;
    const remainingQuota =
      state.overview?.quota?.remainingToday ??
      (state.overview?.quota as { remaining?: number } | undefined)?.remaining;

    return (
      <motion.section
        className="post-office-page"
        data-post-page
        data-active={active}
        data-role={role}
        {...pageMotion}
        aria-label="乐笺邮局"
      >
        <CollapsibleSidebarLayout
          active={active}
          variant="post"
          sidebarClassName="post-sidebar"
          sidebar={(expanded) => (
            <>
              <p className="post-eyebrow">MUSIC POST OFFICE / 乐笺邮局</p>
              <LineSidebar
                ariaLabel="邮局功能"
                items={POST_SECTIONS.map((item) => item.label)}
                activeIndex={POST_SECTIONS.findIndex((item) => item.id === state.section)}
                enabled={active && expanded}
                showIndex={false}
                markerLength={26}
                markerGap={12}
                maxShift={12}
                itemGap={20}
                fontSize={0.83}
                className="member-line-sidebar"
                getItemProps={(index) => ({
                  'data-post-tab': POST_SECTIONS[index].id,
                  title: POST_SECTIONS[index].label,
                })}
                renderLabel={(label, index) => (
                  <>
                    <strong>
                      {label}
                      {POST_SECTIONS[index].id === 'inbox' && showUnread && unreadCount > 0 ? (
                        <em className="post-sidebar-unread">{unreadCount}</em>
                      ) : null}
                    </strong>
                    <small>{POST_SECTIONS[index].english}</small>
                  </>
                )}
                onItemClick={(index) => switchSection(POST_SECTIONS[index].id)}
              />
              <p className="post-sidebar-foot">
                <i />
                把一首歌和一句话，
                <br />
                寄给具体的人。
              </p>
            </>
          )}
        >
          <div className="post-shell">
            <header className="post-top-bar">
              <h2 className="sr-only">
                {state.composing
                  ? '写一封信'
                  : POST_SECTIONS.find((item) => item.id === state.section)?.label}
              </h2>
              <div className="post-top-meta">
                {typeof remainingQuota === 'number' && (
                  <span data-post-quota>今日余量 {remainingQuota} 封</span>
                )}
              </div>
              {!state.composing && (
                <div className="post-top-actions">
                  {state.section === 'inbox' && (
                    <IconButton
                      icon="settings"
                      className="post-ghost-button"
                      data-post-prefs-open
                      onClick={() => void state.openPreferences()}
                    >
                      <span>偏好</span>
                    </IconButton>
                  )}
                  <button
                    type="button"
                    className="post-primary-button"
                    data-post-new
                    onClick={() => openCompose({})}
                  >
                    <Icon name="plus" />
                    <span>写一封信</span>
                  </button>
                </div>
              )}
            </header>

            <div
              className={`post-content section-content${changing ? ' is-changing' : ''}`}
              data-post-content
              inert={changing}
              aria-busy={state.loading || changing}
            >
              {state.composing ? (
                <ComposeView
                  client={api}
                  members={state.members}
                  selfId={state.overview?.userId ?? 0}
                  senderName={state.senderName}
                  initial={state.composing}
                  openFriends={openFriends}
                  onCancel={() => transitionSection(() => state.setComposing(null))}
                  onSent={(letter) => {
                    transitionSection(() => {
                      state.setComposing(null);
                      state.setSection('inbox');
                      state.setBox('out');
                      state.setFilter('');
                      state.setActiveSearch('');
                      state.setSearchDraft('');
                      state.setPenPalFilter(null);
                      state.setFeedback({
                        text: letter.status === 'draft' ? '草稿已保存。' : '信件已寄出。',
                        error: false,
                      });
                    });
                    void state.refreshOverview();
                  }}
                />
              ) : state.section === 'inbox' ? (
                <MailboxView
                  box={state.box}
                  filter={state.filter}
                  searchDraft={state.searchDraft}
                  activeSearch={state.activeSearch}
                  penPalFilter={state.penPalFilter}
                  letters={state.letters}
                  selectedId={state.selectedLetter?.id ?? null}
                  hasMore={Boolean(state.cursor)}
                  loading={state.loading}
                  unreadCount={unreadCount}
                  showUnread={showUnread}
                  onChangeBox={switchBox}
                  onChangeFilter={(next) => {
                    state.setFilter(next);
                    state.setSelectedLetter(null);
                    state.setThread(null);
                  }}
                  onChangeSearchDraft={state.setSearchDraft}
                  onSubmitSearch={(keyword) => {
                    state.setActiveSearch(keyword);
                    state.setSelectedLetter(null);
                    state.setThread(null);
                    if (!keyword) state.setPenPalFilter(null);
                  }}
                  onClearPenPal={() => state.setPenPalFilter(null)}
                  onOpenLetter={(id) => void state.openLetter(id)}
                  onLoadMore={() => void state.loadMoreLetters()}
                  detail={
                    <LetterDetail
                      letter={state.selectedLetter}
                      thread={state.thread}
                      status={state.detailStatus}
                      busy={state.busy}
                      onBack={() => {
                        state.setSelectedLetter(null);
                        state.setThread(null);
                      }}
                      onPlay={(letter) => void state.playLetter(letter, 'detail')}
                      onEnqueue={state.enqueueLetter}
                      onReply={openReply}
                      onOpenThread={(rootId) => void state.openThread(rootId)}
                      onCloseThread={() => state.setThread(null)}
                      onSelectThreadLetter={(item) => {
                        state.setSelectedLetter(item);
                        state.setThread(null);
                      }}
                      onPlayThread={(items) => void state.playThread(items)}
                      onEditDraft={openEditDraft}
                      onUpdateLetter={(id, changes, failure) =>
                        void state.updateLetter(id, changes, failure)
                      }
                      onRequestDelete={(letter) =>
                        state.setConfirmDialog({ kind: 'delete-letter', letter })
                      }
                    />
                  }
                />
              ) : state.section === 'gallery' ? (
                <GalleryView
                  letters={state.wallLetters}
                  hasMore={Boolean(state.wallCursor)}
                  collection={state.collection}
                  loading={state.loading}
                  status={state.wallStatus}
                  onPlay={(letter) => void state.playLetter(letter, 'wall')}
                  onReply={openReply}
                  onLoadMore={() => void state.loadMoreWall()}
                />
              ) : state.section === 'penpals' ? (
                <PenPalsView
                  penPals={state.penPals}
                  route={state.route}
                  cities={state.cities}
                  cityId={state.settings?.cityId ?? ''}
                  cityBusy={state.busy}
                  cityStatus={state.cityStatus}
                  loading={state.loading}
                  onSaveCity={(cityId) => void state.saveCity(cityId)}
                  onOpenRoute={(userId) => void state.openRoute(userId)}
                  onBackFromRoute={() => state.setRoute(null)}
                  onOpenRouteLetters={(userId, nickname) => {
                    transitionSection(() => {
                      state.setRoute(null);
                      state.setSection('inbox');
                      state.setBox('in');
                      state.setFilter('');
                      state.setActiveSearch('');
                      state.setSearchDraft('');
                      state.setPenPalFilter({ id: userId, name: nickname });
                    });
                  }}
                />
              ) : (
                <TrashView
                  letters={state.trashLetters}
                  loading={state.loading}
                  busy={state.busy}
                  onRestore={(id) => void state.restoreTrash(id)}
                  onRequestPurge={(letter) =>
                    state.setConfirmDialog({ kind: 'purge-trash', letter })
                  }
                />
              )}
            </div>

            <p
              className="post-feedback"
              data-post-feedback
              data-error={state.feedback.error}
              role="status"
            >
              {state.feedback.text}
            </p>
          </div>
        </CollapsibleSidebarLayout>

        <PreferencesModal
          open={state.prefsOpen && active}
          busy={state.busy}
          settings={state.settings}
          blocks={state.blocks}
          members={state.members}
          status={state.prefsStatus}
          onClose={() => state.setPrefsOpen(false)}
          onToggleNotify={(enabled) => void state.toggleNotify(enabled)}
          onBlock={(id) => void state.blockMember(id)}
          onUnblock={(id) => void state.unblockMember(id)}
        />

        <ConfirmDeleteModal
          dialog={state.confirmDialog}
          active={active}
          busy={state.busy}
          onClose={() => state.setConfirmDialog(null)}
          onConfirm={() => void state.confirmAction()}
        />
      </motion.section>
    );
  },
);

export default PostOfficePage;
