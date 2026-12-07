// 乐笺邮局页面：收件箱、寄件箱、写信、笔友档案、明信片墙、收藏册、回收站与设置。
// 页面只提交信件动作，播放/入队全部交给工作区注入的动作。
import { escapeHtml } from './compat.ts';
import type { SearchItem } from '../shared/music.ts';
import {
  postOfficeErrorMessage,
  createPostOfficeClient,
  letterToSong,
  type PenPalRoute,
  type PostBlock,
  type PostCollection,
  type PostLetter,
  type PostMember,
  type PostCity,
  type PostOfficeClient,
  type PostOverview,
  type PostSettings,
} from '../services/post-office.ts';
import { letterCardMarkup } from './letter-components.ts';
import { mountCompose, type ComposeInitial } from './compose-view.ts';
import { routeMarkup } from './route-markup.ts';
import { createLetterDetail } from './letter-detail.ts';
import {
  galleryMarkup,
  createPostOfficeMarkup,
  penPalPanelMarkup,
  sections,
  settingsMarkup,
  trashMarkup,
  type Section,
} from './page-markup.ts';

export function mountPostOfficePage(
  host: HTMLElement,
  options: {
    play: (song: SearchItem) => Promise<void> | void;
    enqueue: (song: SearchItem) => void;
    openFriends?: () => void;
    active?: boolean;
    role?: 'user' | 'admin';
    client?: PostOfficeClient;
  },
) {
  const role = options.role === 'admin' ? 'admin' : 'user';
  const client = options.client ?? createPostOfficeClient();
  host.innerHTML = createPostOfficeMarkup(role);
  const root = host.querySelector<HTMLElement>('[data-post-page]')!;
  const unreadLabel = root.querySelector<HTMLElement>('[data-post-unread]')!;
  const unreadStat = root.querySelector<HTMLElement>('[data-post-unread-stat]')!;
  const quotaLabel = root.querySelector<HTMLElement>('[data-post-quota]')!;
  const stampsLabel = root.querySelector<HTMLElement>('[data-post-stamps]')!;
  const listPanel = root.querySelector<HTMLElement>('[data-post-list-panel]')!;
  const listTitle = root.querySelector<HTMLElement>('[data-post-list-title]')!;
  const listEyebrow = root.querySelector<HTMLElement>('[data-post-list-eyebrow]')!;
  const listNote = root.querySelector<HTMLElement>('[data-post-list-note]')!;
  const list = root.querySelector<HTMLUListElement>('[data-post-list]')!;
  const moreBox = root.querySelector<HTMLElement>('[data-post-more-box]')!;
  const detailBox = root.querySelector<HTMLElement>('[data-post-detail]')!;
  const extra = root.querySelector<HTMLElement>('[data-post-extra]')!;
  const composeHost = root.querySelector<HTMLElement>('[data-post-compose-host]')!;
  const searchInput = root.querySelector<HTMLInputElement>('[data-post-search]')!;
  const filterSelect = root.querySelector<HTMLSelectElement>('[data-post-filter]')!;
  const controller = new AbortController();
  const { signal } = controller;

  // 侧栏距离感应：鼠标越靠近某一项，标签向右偏移越多，颜色向琥珀过渡。
  const tabList = root.querySelector<HTMLElement>('.post-tabs');
  const tabButtons = [...root.querySelectorAll<HTMLElement>('.post-tab')];
  const resetTabEffects = () => {
    for (const button of tabButtons) button.style.setProperty('--effect', '0');
  };
  tabList?.addEventListener(
    'pointermove',
    (event) => {
      const view = root.ownerDocument.defaultView;
      if (!view || view.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      const top = tabList.getBoundingClientRect().top;
      for (const button of tabButtons) {
        const center = button.offsetTop + button.offsetHeight / 2;
        const proximity = Math.max(0, 1 - Math.abs(event.clientY - top - center) / 130);
        // smoothstep：近处变化慢、中段快，和参考组件的手感一致
        button.style.setProperty(
          '--effect',
          (proximity * proximity * (3 - 2 * proximity)).toFixed(3),
        );
      }
    },
    { signal },
  );
  tabList?.addEventListener('pointerleave', resetTabEffects, { signal });
  root.addEventListener(
    'focusin',
    (event) => {
      const active = event.target instanceof Element ? event.target.closest('.post-tab') : null;
      for (const button of tabButtons)
        button.style.setProperty('--effect', button === active ? '1' : '0');
    },
    { signal },
  );
  root.addEventListener('focusout', resetTabEffects, { signal });

  let disposed = false;
  let composeController: ReturnType<typeof mountCompose> | null = null;
  let viewGeneration = 0;
  let memberRefreshGeneration = 0;
  let composeSentWhileInactive = false;
  let pollTimer: number | undefined;
  let active = false;
  let initialized = false;
  let overview: PostOverview | null = null;
  let members: PostMember[] = [];
  let collection: PostCollection | null = null;
  let settings: PostSettings | null = null;
  let blocks: PostBlock[] = [];
  let currentLetters: PostLetter[] = [];
  let currentCursor: string | null = null;
  let currentMode: 'inbox' | 'outbox' | 'search' = 'inbox';
  let section: Section = 'inbox';
  let previousSection: Section = 'inbox';
  let penPalId: number | null = null;
  let penPalName = '';
  let searchKeyword = '';
  let wallLetters: PostLetter[] = [];
  let wallCursor: string | null = null;
  let cities: PostCity[] = [];
  let route: PenPalRoute | null = null;

  const sectionMeta = (id: Section) => sections.find((item) => item.id === id)!;
  const setStatus = (element: HTMLElement | null, message: string, error = false) => {
    if (!element || disposed) return;
    element.textContent = message;
    element.dataset.error = String(error);
  };

  const renderHeader = () => {
    unreadStat.hidden = (settings?.notifyInApp ?? overview?.notifyInApp) === false;
    unreadLabel.textContent = String(overview?.unread ?? '—');
    quotaLabel.textContent = overview ? `${overview.quota.remainingToday} 封` : '—';
    stampsLabel.textContent = overview
      ? `${overview.collection.stamps} / ${overview.collection.totalStamps}`
      : '—';
  };

  const markTabs = () => {
    const activeTab = section === 'compose' ? 'letters' : section;
    root.querySelectorAll<HTMLButtonElement>('[data-post-tab]').forEach((button) => {
      if (button.dataset.postTab === activeTab) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    });
  };

  const isCurrentView = (generation: number) => !disposed && generation === viewGeneration;

  const setLayout = (layout: 'mail' | 'wide' | 'compose') => {
    root.dataset.layout = layout === 'mail' ? 'mail' : 'wide';
    listPanel.hidden = layout !== 'mail';
    root.querySelector<HTMLElement>('[data-post-detail-panel]')!.hidden = layout !== 'mail';
    extra.hidden = layout !== 'wide';
    composeHost.hidden = layout !== 'compose';
    extra.replaceChildren();
    return ++viewGeneration;
  };

  const showPanelError = (panel: HTMLElement, error: unknown, fallback: string) => {
    const message = document.createElement('p');
    message.className = 'post-empty';
    message.dataset.error = 'true';
    message.textContent = postOfficeErrorMessage(error, fallback);
    panel.replaceChildren(message);
  };

  const updateFilterOptions = () => {
    const options =
      section === 'inbox'
        ? [
            ['', '全部来信'],
            ['unread', '只看未读'],
          ]
        : section === 'letters'
          ? [
              ['', '全部'],
              ['draft', '草稿'],
              ['scheduled', '在途'],
              ['delivered', '已送达'],
              ['read', '已读'],
              ['hidden', '已被移除'],
            ]
          : [['', '全部']];
    filterSelect.innerHTML = options
      .map(([value, label]) => `<option value="${value}">${escapeHtml(label)}</option>`)
      .join('');
    filterSelect.disabled = section !== 'inbox' && section !== 'letters';
    searchInput.disabled = section !== 'inbox';
    searchInput.value = '';
    // “寄信”标签下，把写信入口放在列表工具条里，和寄件箱共用一个面板。
    const newButton = root.querySelector<HTMLElement>('.post-toolbar-new');
    if (newButton) newButton.hidden = section !== 'letters';
  };

  const renderList = () => {
    list.innerHTML = currentLetters
      .map((letter) => letterCardMarkup(letter, details.selection?.id === letter.id))
      .join('');
    if (!currentLetters.length) {
      list.innerHTML = `<li class="post-empty">${
        currentMode === 'search'
          ? '没有找到匹配的信件。'
          : section === 'inbox'
            ? '收件箱还是空的。等一封来信，或先寄出一首歌。'
            : '寄件箱还是空的。'
      }</li>`;
    }
    moreBox.innerHTML = currentCursor
      ? '<button type="button" class="post-ghost-button" data-post-more>加载更多</button>'
      : '';
    listNote.textContent =
      currentMode === 'search'
        ? `检索“${searchKeyword}” · ${currentLetters.length} 封`
        : penPalId
          ? `只看与 ${penPalName} 的往来 · ${currentLetters.length} 封`
          : `${currentLetters.length} 封`;
  };

  const loadOverview = async () => {
    try {
      overview = await client.overview();
      if (disposed) return;
      renderHeader();
    } catch {
      // 概览失败不阻塞读信；下一次轮询会自动重试。
    }
  };

  const ensureCollection = async () => {
    if (collection) return collection;
    collection = await client.collection();
    if (overview) {
      overview = {
        ...overview,
        collection: {
          ...overview.collection,
          stamps: collection.stamps.filter((stamp) => stamp.acquired).length,
          stationery: collection.stationery.filter((item) => item.unlocked).length,
        },
      };
      renderHeader();
    }
    return collection;
  };

  const loadInbox = async (append = false) => {
    currentMode = 'inbox';
    const generation = ++viewGeneration;
    list.setAttribute('aria-busy', 'true');
    try {
      const page = await client.inbox({
        cursor: append ? (currentCursor ?? undefined) : undefined,
        unread: filterSelect.value === 'unread',
        penPalId: penPalId ?? undefined,
      });
      if (!isCurrentView(generation)) return;
      currentLetters = append ? [...currentLetters, ...page.letters] : page.letters;
      currentCursor = page.nextCursor;
      renderList();
      overview = overview ? { ...overview, unread: page.unread } : overview;
      renderHeader();
    } catch (error) {
      if (isCurrentView(generation))
        setStatus(listNote, postOfficeErrorMessage(error, '收件箱读取失败'), true);
    } finally {
      if (isCurrentView(generation)) list.removeAttribute('aria-busy');
    }
  };

  const loadOutbox = async (append = false) => {
    currentMode = 'outbox';
    const generation = ++viewGeneration;
    list.setAttribute('aria-busy', 'true');
    try {
      const page = await client.outbox({
        cursor: append ? (currentCursor ?? undefined) : undefined,
        status: filterSelect.value || undefined,
      });
      if (!isCurrentView(generation)) return;
      currentLetters = append ? [...currentLetters, ...page.letters] : page.letters;
      currentCursor = page.nextCursor;
      renderList();
      if (overview) {
        overview = { ...overview, outbox: page.counts };
        renderHeader();
      }
    } catch (error) {
      if (isCurrentView(generation))
        setStatus(listNote, postOfficeErrorMessage(error, '寄件箱读取失败'), true);
    } finally {
      if (isCurrentView(generation)) list.removeAttribute('aria-busy');
    }
  };

  const runSearch = async (keyword: string, append = false) => {
    searchKeyword = keyword;
    currentMode = 'search';
    const generation = ++viewGeneration;
    list.setAttribute('aria-busy', 'true');
    try {
      const page = await client.search(keyword, append ? (currentCursor ?? undefined) : undefined);
      if (!isCurrentView(generation)) return;
      currentLetters = append ? [...currentLetters, ...page.letters] : page.letters;
      currentCursor = page.nextCursor;
      renderList();
    } catch (error) {
      if (isCurrentView(generation))
        setStatus(listNote, postOfficeErrorMessage(error, '检索失败'), true);
    } finally {
      if (isCurrentView(generation)) list.removeAttribute('aria-busy');
    }
  };

  const loadMailSection = async () => {
    const meta = sectionMeta(section);
    currentMode = section === 'letters' ? 'outbox' : 'inbox';
    listTitle.textContent =
      penPalId && section === 'inbox' ? `与 ${penPalName} 的往来` : meta.label;
    listEyebrow.textContent = `${meta.english} / ${meta.label}`;
    setLayout('mail');
    details.clear();
    currentCursor = null;
    currentLetters = [];
    renderList();
    if (section === 'inbox') await loadInbox();
    else await loadOutbox();
    await loadOverview();
  };

  const destroyComposer = () => {
    composeController?.destroy();
    composeController = null;
  };

  const closeCompose = () => {
    destroyComposer();
    section = previousSection;
    if (section === 'inbox' || section === 'letters') {
      markTabs();
      void loadMailSection();
    } else {
      openWideSection(section);
    }
  };

  const refreshComposeMembers = async () => {
    const generation = viewGeneration;
    const refresh = ++memberRefreshGeneration;
    const composer = composeController;
    if (!composer) return;
    try {
      const available = await client.members();
      if (
        isCurrentView(generation) &&
        refresh === memberRefreshGeneration &&
        composeController === composer
      )
        composer.replaceMembers(available);
    } catch {
      // 请求失败时保留填写内容和已有选项，寄出仍由服务端核验好友关系。
    }
  };

  const openCompose = async (initial: ComposeInitial | null = null) => {
    if (section !== 'compose') previousSection = section;
    section = 'compose';
    details.clear();
    markTabs();
    const generation = setLayout('compose');
    if (composeController && !initial) {
      await refreshComposeMembers();
      return;
    }
    destroyComposer();
    try {
      const [allMembers, allCollection] = await Promise.all([client.members(), ensureCollection()]);
      if (!overview) await loadOverview();
      if (!isCurrentView(generation)) return;
      if (!overview) throw new Error('无法读取邮局信息，请刷新后重试');
      composeController = mountCompose(composeHost, {
        client,
        members: allMembers,
        collection: allCollection,
        selfId: overview.userId,
        initial: initial ?? {},
        openFriends: options.openFriends,
        onSent: (letter) => {
          destroyComposer();
          if (section !== 'compose') return;
          if (!active) {
            composeSentWhileInactive = true;
            return;
          }
          penPalId = null;
          penPalName = '';
          section = 'letters';
          markTabs();
          updateFilterOptions();
          void loadMailSection();
          setStatus(
            listNote,
            letter.status === 'scheduled'
              ? '已预约，到点会自动出现在对方收件箱。'
              : letter.status === 'draft'
                ? '草稿已保存。'
                : '信件已寄出。',
          );
        },
        onCancel: closeCompose,
      });
    } catch (error) {
      if (!isCurrentView(generation)) return;
      showPanelError(composeHost, error, '写信界面加载失败');
    }
  };

  const loadGallery = async (append = false) => {
    section = 'gallery';
    markTabs();
    const generation = setLayout('wide');
    try {
      const [page, nextCollection] = await Promise.all([
        client.wall(append ? (wallCursor ?? undefined) : undefined),
        append ? Promise.resolve(collection) : client.collection(),
      ]);
      if (!isCurrentView(generation)) return;
      wallLetters = append ? [...wallLetters, ...page.letters] : page.letters;
      wallCursor = page.nextCursor;
      collection = nextCollection;
      extra.innerHTML = galleryMarkup(wallLetters, wallCursor, collection);
      if (collection && overview) {
        overview = {
          ...overview,
          collection: {
            ...overview.collection,
            stamps: collection.stamps.filter((stamp) => stamp.acquired).length,
            stationery: collection.stationery.filter((item) => item.unlocked).length,
          },
        };
        renderHeader();
      }
    } catch (error) {
      if (isCurrentView(generation)) showPanelError(extra, error, '明信片读取失败');
    }
  };

  // —— 笔友航线：城市 → 连线图 → 里程统计 → 最近往来 ——
  const openPenPalRoute = async (userId: number) => {
    section = 'penpals';
    markTabs();
    const generation = setLayout('wide');
    extra.innerHTML = '<p class="post-empty">航线计算中…</p>';
    try {
      const data = await client.penPalRoute(userId);
      if (!isCurrentView(generation)) return;
      route = data;
      extra.innerHTML = routeMarkup(data);
    } catch (error) {
      if (isCurrentView(generation)) showPanelError(extra, error, '航线读取失败');
    }
  };

  const loadPenPals = async () => {
    section = 'penpals';
    markTabs();
    const generation = setLayout('wide');
    try {
      const items = await client.penPals();
      if (!isCurrentView(generation)) return;
      extra.innerHTML = penPalPanelMarkup(items);
    } catch (error) {
      if (isCurrentView(generation)) showPanelError(extra, error, '笔友档案读取失败');
    }
  };

  const loadTrash = async () => {
    section = 'trash';
    markTabs();
    const generation = setLayout('wide');
    try {
      const page = await client.trash();
      if (!isCurrentView(generation)) return;
      extra.innerHTML = trashMarkup(page.letters);
    } catch (error) {
      if (isCurrentView(generation)) showPanelError(extra, error, '回收站读取失败');
    }
  };

  const renderSettings = () => {
    if (!settings) return;
    extra.innerHTML = settingsMarkup(settings, blocks, members, cities);
  };

  const loadSettings = async () => {
    section = 'settings';
    markTabs();
    const generation = setLayout('wide');
    try {
      const [nextSettings, nextBlocks, allMembers, nextCities] = await Promise.all([
        client.settings(),
        client.blocks(),
        client.members(),
        client.cities().catch(() => []),
      ]);
      if (!isCurrentView(generation)) return;
      settings = nextSettings;
      blocks = nextBlocks;
      members = allMembers;
      cities = nextCities;
      renderSettings();
    } catch (error) {
      if (isCurrentView(generation)) showPanelError(extra, error, '设置读取失败');
    }
  };

  const reloadPanel = async (
    action: Promise<unknown>,
    reload: () => Promise<void>,
    failure: string,
    status?: HTMLElement | null,
  ) => {
    const generation = viewGeneration;
    try {
      await action;
      if (isCurrentView(generation)) await reload();
    } catch (error) {
      if (!isCurrentView(generation)) return;
      if (status) setStatus(status, postOfficeErrorMessage(error, failure), true);
      else showPanelError(extra, error, failure);
    }
  };

  const openWideSection = (id: Section) => {
    section = id;
    details.clear();
    switch (id) {
      case 'gallery':
        void loadGallery();
        break;
      case 'penpals':
        void loadPenPals();
        break;
      case 'trash':
        void loadTrash();
        break;
      case 'settings':
        void loadSettings();
        break;
      default:
        void loadMailSection();
    }
  };

  const openSection = (id: Section) => {
    if (id === 'compose') {
      void openCompose(null);
      return;
    }
    section = id;
    markTabs();
    if (id === 'inbox' || id === 'letters') {
      penPalId = null;
      penPalName = '';
      searchKeyword = '';
      updateFilterOptions();
      void loadMailSection();
    } else {
      openWideSection(id);
    }
  };

  const details = createLetterDetail({
    detailBox,
    listNote,
    client,
    play: options.play,
    enqueue: options.enqueue,
    isDisposed: () => disposed,
    renderList,
    setStatus,
    loadOverview,
    invalidateCollection: () => {
      collection = null;
    },
    openCompose,
    afterDelete: async () => {
      if (section === 'inbox') await loadInbox();
      else if (section === 'letters') await loadOutbox();
      await loadOverview();
    },
  });

  root.addEventListener(
    'click',
    (event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;
      if (target.closest('[data-post-new]')) {
        void openCompose(null);
        return;
      }
      const wallPlay = target.closest<HTMLElement>('[data-post-play]');
      if (wallPlay) {
        const letter = wallLetters.find((item) => item.id === Number(wallPlay.dataset.postPlay));
        const song = letter ? letterToSong(letter) : null;
        const status = extra.querySelector<HTMLElement>('[data-post-wall-status]');
        if (!song) return;
        if (!letter?.track?.playable) {
          setStatus(status, letter?.track?.reason || '这首歌已失联', true);
          return;
        }
        void Promise.resolve(options.play(song))
          .then(() => {
            setStatus(status, '正在播放');
          })
          .catch((error: unknown) => {
            setStatus(status, postOfficeErrorMessage(error, '歌曲暂不可播放'), true);
          });
        return;
      }
      const wallReply = target.closest<HTMLElement>('[data-post-reply]');
      if (wallReply) {
        const letter = wallLetters.find((item) => item.id === Number(wallReply.dataset.postReply));
        if (letter?.permissions.reply) {
          void openCompose({
            parentId: letter.id,
            recipientId: letter.sender.id ?? undefined,
            recipientName: letter.sender.nickname,
            trackKey: letter.track?.key ?? null,
            trackTitle: letter.track?.title ?? null,
            trackArtist: letter.track?.artist ?? null,
          });
        }
        return;
      }
      const tab = target.closest<HTMLButtonElement>('[data-post-tab]');
      if (tab) {
        openSection(tab.dataset.postTab as Section);
        return;
      }
      const letterButton = target.closest<HTMLButtonElement>('[data-letter-open]');
      if (letterButton) {
        void details.open(Number(letterButton.dataset.letterOpen));
        return;
      }
      if (target.closest('[data-post-more]')) {
        if (currentMode === 'search') void runSearch(searchKeyword, true);
        else if (currentMode === 'outbox') void loadOutbox(true);
        else void loadInbox(true);
        return;
      }
      if (target.closest('[data-post-wall-more]')) {
        void loadGallery(true);
        return;
      }
      const penpal = target.closest<HTMLButtonElement>('[data-post-penpal]');
      if (penpal && penpal.dataset.postPenpal) {
        void openPenPalRoute(Number(penpal.dataset.postPenpal));
        return;
      }
      if (target.closest('[data-post-route-back]')) {
        void loadPenPals();
        return;
      }
      const routeLetters = target.closest<HTMLElement>('[data-post-route-letters]');
      if (routeLetters && routeLetters.dataset.postRouteLetters) {
        penPalId = Number(routeLetters.dataset.postRouteLetters);
        penPalName = route?.penPal.nickname ?? '笔友';
        previousSection = 'penpals';
        section = 'inbox';
        markTabs();
        searchInput.value = '';
        filterSelect.value = '';
        updateFilterOptions();
        void loadMailSection();
        return;
      }
      const restore = target.closest<HTMLElement>('[data-post-restore]');
      if (restore) {
        void reloadPanel(
          client.restoreTrash(Number(restore.dataset.postRestore)),
          loadTrash,
          '恢复失败',
        );
        return;
      }
      const purge = target.closest<HTMLElement>('[data-post-purge]');
      if (purge) {
        if (!window.confirm('彻底删除这封信？此操作不可撤销。')) return;
        void reloadPanel(client.purgeTrash(Number(purge.dataset.postPurge)), loadTrash, '删除失败');
        return;
      }
      const unblock = target.closest<HTMLElement>('[data-post-unblock]');
      if (unblock) {
        void reloadPanel(
          client.unblock(Number(unblock.dataset.postUnblock)),
          loadSettings,
          '解除拒收失败',
        );
        return;
      }
      if (target.closest('[data-post-block-add]')) {
        const select = extra.querySelector<HTMLSelectElement>('[data-post-block-select]');
        const status = extra.querySelector<HTMLElement>('[data-post-block-status]');
        const id = Number(select?.value);
        if (!Number.isSafeInteger(id) || id < 1) {
          setStatus(status, '请选择一位成员', true);
          return;
        }
        void reloadPanel(client.block(id), loadSettings, '加入拒收失败', status);
        return;
      }
      void details.handle(target);
    },
    { signal },
  );

  root.querySelector<HTMLFormElement>('[data-post-search-form]')!.addEventListener(
    'submit',
    (event) => {
      event.preventDefault();
      const keyword = searchInput.value.trim();
      if (!keyword) {
        penPalId = null;
        penPalName = '';
        void loadInbox();
        return;
      }
      section = 'inbox';
      markTabs();
      setLayout('mail');
      details.clear();
      void runSearch(keyword);
    },
    { signal },
  );

  filterSelect.addEventListener(
    'change',
    () => {
      if (section === 'inbox') void loadInbox();
      else if (section === 'letters') void loadOutbox();
    },
    { signal },
  );

  extra.addEventListener(
    'submit',
    (event) => {
      const form = event.target instanceof HTMLFormElement ? event.target : null;
      if (!form) return;
      if (!form.matches('[data-post-settings-form]')) return;
      event.preventDefault();
      const reminder = form.querySelector<HTMLInputElement>('[data-post-setting="notifyInApp"]');
      const citySelect = form.querySelector<HTMLSelectElement>('[data-post-city]');
      const next = { notifyInApp: reminder?.checked ?? true, cityId: citySelect?.value || null };
      const generation = viewGeneration;
      const status = form.querySelector<HTMLElement>('[data-post-settings-status]');
      setStatus(status, '正在保存…');
      void client
        .saveSettings(next)
        .then((saved) => {
          if (!isCurrentView(generation)) return;
          settings = saved;
          renderHeader();
          setStatus(status, '设置已保存');
        })
        .catch((error: unknown) => {
          if (isCurrentView(generation))
            setStatus(status, postOfficeErrorMessage(error, '保存失败'), true);
        });
    },
    { signal },
  );

  const keyboard = (event: KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      event.isComposing ||
      event.repeat ||
      event.key !== 'Escape' ||
      document.querySelector('dialog[open]') ||
      !root.contains(document.activeElement)
    )
      return;
    if (section === 'compose') {
      event.preventDefault();
      closeCompose();
    } else if (details.selection) {
      event.preventDefault();
      details.clear();
      renderList();
    }
  };
  const setActive = (next: boolean) => {
    if (disposed || active === next) return;
    active = next;
    root.hidden = !next;
    root.inert = !next;
    if (!next) {
      window.removeEventListener('keydown', keyboard);
      window.clearInterval(pollTimer);
      pollTimer = undefined;
      return;
    }

    window.addEventListener('keydown', keyboard, { signal });
    if (!initialized) {
      initialized = true;
      void loadInbox();
    }
    if (composeSentWhileInactive) {
      composeSentWhileInactive = false;
      if (section === 'compose') openSection('letters');
    } else if (section === 'compose') {
      void refreshComposeMembers();
    }
    void loadOverview();
    pollTimer = window.setInterval(() => {
      if (
        document.visibilityState === 'visible' &&
        !details.selection &&
        (settings?.notifyInApp ?? overview?.notifyInApp) !== false
      )
        void loadOverview();
    }, 10000);
  };

  const disposePage = () => {
    if (disposed) return;
    setActive(false);
    disposed = true;
    controller.abort();
    destroyComposer();
    host.replaceChildren();
  };

  details.clear();
  setActive(options.active ?? true);

  return {
    element: root,
    setActive,
    focus: () => searchInput.focus(),
    refresh: () => {
      if (section === 'inbox') void loadInbox();
      else if (section === 'letters') void loadOutbox();
      if (section !== 'compose') void loadOverview();
    },
    get hasOpenDialog() {
      return section === 'compose' || Boolean(details.selection);
    },
    ownsKeyboardTarget: (target: EventTarget | null) => target === searchInput,
    destroy: disposePage,
  };
}
