import { forwardRef, useEffect, useImperativeHandle, useMemo } from 'react';
import { useSectionTransition } from '../../shared/react/page-transitions.ts';
import { IconButton } from '../../shared/react/ui.tsx';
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
    {
      active,
      role = 'user',
      play,
      enqueue,
      openFriends,
      client,
      personalLibrary,
      section,
      onSectionChange,
      onUnreadChange,
    },
    ref,
  ) {
    const api = useMemo(() => client ?? createPostOfficeClient(), [client]);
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
      section,
      setSection: onSectionChange,
    });

    const switchSection = (next: PostSection) => {
      if (active && next === state.section && !state.composing && !state.route) return;
      const select = () => {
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
      };
      if (active) transitionSection(select);
      else select();
    };

    useImperativeHandle(ref, () => ({
      get hasOpenDialog() {
        return state.prefsOpen || state.confirmDialog !== null;
      },
      selectSection: switchSection,
    }));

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
        deliverAt: letter.deliverAt,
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
    const unreadCount = showUnread ? (state.overview?.unread ?? 0) : 0;
    useEffect(() => onUnreadChange?.(unreadCount), [onUnreadChange, unreadCount]);
    const remainingQuota =
      state.overview?.quota?.remainingToday ??
      (state.overview?.quota as { remaining?: number } | undefined)?.remaining;

    return (
      <section
        className="post-office-page"
        data-post-page
        data-active={active}
        data-role={role}
        hidden={!active}
        aria-label="乐笺邮局"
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
                <IconButton
                  icon="plus"
                  className="post-primary-button"
                  data-post-new
                  onClick={() => openCompose({})}
                >
                  <span>写一封信</span>
                </IconButton>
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
                active={active}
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
                onRequestPurge={(letter) => state.setConfirmDialog({ kind: 'purge-trash', letter })}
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
      </section>
    );
  },
);

export default PostOfficePage;
