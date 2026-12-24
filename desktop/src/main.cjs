const path = require('node:path');
const { pathToFileURL } = require('node:url');
const {
  app,
  BrowserWindow,
  Menu,
  Tray,
  globalShortcut,
  ipcMain,
  nativeImage,
  screen,
  session,
  shell,
  systemPreferences,
} = require('electron');
const { resolveDesktopConfig } = require('./config.cjs');
const {
  evaluatePermission,
  isSafeExternalUrl,
  isSameOriginUrl,
  isValidMediaCommand,
  parseOrigin,
  sanitizePlaybackState,
} = require('./security.cjs');
const { DEFAULT_WINDOW_STATE, loadWindowState, saveWindowState } = require('./window-state.cjs');

// 仅源码开发时识别本地参数，避免依赖特定终端的环境变量语法。
const config = resolveDesktopConfig(
  !app.isPackaged && process.argv.includes('--omc-local')
    ? { OMC_DESKTOP_URL: 'http://127.0.0.1:5173' }
    : process.env,
);
const assetsDir = path.join(__dirname, '..', 'assets');
const offlineFilePath = path.join(__dirname, 'offline.html');
const offlineFileUrl = pathToFileURL(offlineFilePath).href;

let mainWindow = null;
let tray = null;
let isQuitting = false;
let playbackState = sanitizePlaybackState(null);

// 单实例锁：重复打开客户端时唤起已有窗口，避免重复启动。
if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

app.setName(config.appName);
// 与 NSIS 快捷方式的应用标识保持一致，避免任务栏重复分组。
if (process.platform === 'win32') app.setAppUserModelId('xyz.webkk.openmusicclub');

function getWindowStatePath() {
  return path.join(app.getPath('userData'), 'window-state.json');
}

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  if (!mainWindow.isVisible()) mainWindow.show();
  mainWindow.focus();
}

function toggleWindowVisibility() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isVisible() && mainWindow.isFocused()) {
    mainWindow.hide();
    return;
  }
  showMainWindow();
}

function sendMediaCommand(command) {
  if (!isValidMediaCommand(command)) return;
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (!isSameOriginUrl(mainWindow.webContents.getURL(), config.targetOrigin)) return;
  mainWindow.webContents.send('omc:media-command', command);
}

function formatNowPlayingLabel(state) {
  if (!state.title) return 'Open Music Club';
  const suffix = state.artist ? ` - ${state.artist}` : '';
  const prefix = state.playing ? '正在播放：' : '已暂停：';
  const combined = `${prefix}${state.title}${suffix}`;
  return combined.length > 42 ? `${combined.slice(0, 41)}…` : combined;
}

function buildTrayMenu() {
  const visible = Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible());
  return Menu.buildFromTemplate([
    { label: formatNowPlayingLabel(playbackState), enabled: false },
    { type: 'separator' },
    {
      label: visible ? '隐藏主窗口' : '显示主窗口',
      click: () => {
        if (visible) mainWindow.hide();
        else showMainWindow();
      },
    },
    { type: 'separator' },
    {
      label: playbackState.playing ? '暂停' : '播放 / 暂停',
      accelerator: config.shortcuts.toggle,
      click: () => sendMediaCommand('toggle'),
    },
    {
      label: '上一首',
      accelerator: config.shortcuts.previous,
      enabled: playbackState.canPrevious,
      click: () => sendMediaCommand('previous'),
    },
    {
      label: '下一首',
      accelerator: config.shortcuts.next,
      enabled: playbackState.canNext,
      click: () => sendMediaCommand('next'),
    },
    { type: 'separator' },
    {
      label: '重新加载',
      click: () => {
        if (!mainWindow || mainWindow.isDestroyed()) return;
        const currentUrl = mainWindow.webContents.getURL();
        if (isSameOriginUrl(currentUrl, config.targetOrigin)) {
          mainWindow.webContents.reload();
        } else {
          void mainWindow.loadURL(config.targetUrl);
        }
      },
    },
    {
      label: '退出 Open Music Club',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
}

function refreshTray() {
  if (!tray || tray.isDestroyed()) return;
  tray.setToolTip(formatNowPlayingLabel(playbackState));
  tray.setContextMenu(buildTrayMenu());
}

function createTray() {
  const iconFile = process.platform === 'darwin' ? 'trayTemplate.png' : 'tray.png';
  const image = nativeImage.createFromPath(path.join(assetsDir, iconFile));
  if (process.platform === 'darwin') {
    image.setTemplateImage(true);
  }
  tray = new Tray(image);
  refreshTray();
  if (process.platform !== 'darwin') {
    // Windows / Linux 左键单击直接切换显示与隐藏，右键打开控制菜单。
    tray.on('click', () => toggleWindowVisibility());
    tray.on('double-click', () => showMainWindow());
  }
}

function createAppMenu() {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { role: 'about', label: '关于 Open Music Club' },
              { type: 'separator' },
              { role: 'hide', label: '隐藏窗口' },
              { role: 'hideOthers', label: '隐藏其他' },
              { role: 'unhide', label: '全部显示' },
              { type: 'separator' },
              {
                label: '退出 Open Music Club',
                accelerator: 'Command+Q',
                click: () => {
                  isQuitting = true;
                  app.quit();
                },
              },
            ],
          },
        ]
      : []),
    {
      label: '编辑',
      submenu: [
        { role: 'undo', label: '撤销' },
        { role: 'redo', label: '重做' },
        { type: 'separator' },
        { role: 'cut', label: '剪切' },
        { role: 'copy', label: '拷贝' },
        { role: 'paste', label: '粘贴' },
        { role: 'selectAll', label: '全选' },
      ],
    },
    {
      label: '播放控制',
      submenu: [
        {
          label: '播放 / 暂停',
          accelerator: config.shortcuts.toggle,
          click: () => sendMediaCommand('toggle'),
        },
        {
          label: '上一首',
          accelerator: config.shortcuts.previous,
          click: () => sendMediaCommand('previous'),
        },
        {
          label: '下一首',
          accelerator: config.shortcuts.next,
          click: () => sendMediaCommand('next'),
        },
      ],
    },
    {
      label: '视图',
      submenu: [
        {
          label: '重新加载',
          accelerator: 'CommandOrControl+R',
          click: () => {
            if (!mainWindow || mainWindow.isDestroyed()) return;
            const currentUrl = mainWindow.webContents.getURL();
            if (isSameOriginUrl(currentUrl, config.targetOrigin)) {
              mainWindow.webContents.reload();
            } else {
              void mainWindow.loadURL(config.targetUrl);
            }
          },
        },
        { role: 'togglefullscreen', label: '进入/退出全屏' },
      ],
    },
    {
      label: '窗口',
      submenu: [
        { role: 'minimize', label: '最小化' },
        {
          label: '隐藏到托盘',
          accelerator: 'CommandOrControl+W',
          click: () => {
            if (mainWindow && !mainWindow.isDestroyed()) mainWindow.hide();
          },
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function ensureSystemMicrophoneAccess() {
  if (process.platform !== 'darwin') return true;
  try {
    const status = systemPreferences.getMediaAccessStatus('microphone');
    if (status === 'granted') return true;
    if (status === 'not-determined') {
      return await systemPreferences.askForMediaAccess('microphone');
    }
    return false;
  } catch {
    return false;
  }
}

function configureSessionPermissions() {
  const appSession = session.fromPartition(config.sessionPartition);

  appSession.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) => {
    const origin = parseOrigin(requestingOrigin) || parseOrigin(webContents?.getURL?.());
    const decision = evaluatePermission({
      permission,
      requestingOrigin: origin,
      targetOrigin: config.targetOrigin,
      details,
    });
    if (!decision.allowed) return false;
    if (decision.needsMicrophoneAccess && process.platform === 'darwin') {
      return systemPreferences.getMediaAccessStatus('microphone') === 'granted';
    }
    return true;
  });

  appSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const origin =
      parseOrigin(details?.requestingUrl) ||
      parseOrigin(details?.securityOrigin) ||
      parseOrigin(webContents?.getURL?.());
    const decision = evaluatePermission({
      permission,
      requestingOrigin: origin,
      targetOrigin: config.targetOrigin,
      details,
    });
    if (!decision.allowed) {
      callback(false);
      return;
    }
    if (!decision.needsMicrophoneAccess) {
      callback(true);
      return;
    }
    ensureSystemMicrophoneAccess()
      .then((granted) => callback(Boolean(granted)))
      .catch(() => callback(false));
  });
}

function registerGlobalShortcuts() {
  // 硬件媒体键（F8 / 耳机按键）由 Chromium Media Session 原生接管，避免重复触发；
  // 全局组合快捷键供最小化或隐藏到托盘时在任意窗口中随时切歌。
  const bindings = [
    [config.shortcuts.toggle, 'toggle'],
    [config.shortcuts.previous, 'previous'],
    [config.shortcuts.next, 'next'],
  ];
  for (const [accelerator, command] of bindings) {
    try {
      globalShortcut.register(accelerator, () => sendMediaCommand(command));
    } catch {
      // 个别快捷键与其他软件冲突时跳过注册，不影响其余控制方式。
    }
  }
}

function createMainWindow() {
  const statePath = getWindowStatePath();
  const savedState = loadWindowState(statePath, screen.getAllDisplays());

  mainWindow = new BrowserWindow({
    title: config.appName,
    width: savedState.width,
    height: savedState.height,
    x: savedState.x,
    y: savedState.y,
    minWidth: DEFAULT_WINDOW_STATE.minWidth,
    minHeight: DEFAULT_WINDOW_STATE.minHeight,
    backgroundColor: '#eceae3',
    icon: path.join(assetsDir, 'icon.png'),
    show: false,
    autoHideMenuBar: process.platform !== 'darwin',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      partition: config.sessionPartition,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: false,
      // 禁用后台降频，保证窗口隐藏到托盘后队列切歌与音频实验室定时任务持续稳定运行。
      backgroundThrottling: false,
    },
  });

  if (savedState.maximized) mainWindow.maximize();

  let revealed = false;
  const revealOnce = () => {
    if (revealed || !mainWindow || mainWindow.isDestroyed()) return;
    revealed = true;
    mainWindow.show();
  };
  mainWindow.once('ready-to-show', revealOnce);
  const revealFallback = setTimeout(revealOnce, 2500);
  revealFallback.unref?.();

  let saveTimer = null;
  const persistBounds = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      const maximized = mainWindow.isMaximized();
      const bounds = maximized ? mainWindow.getNormalBounds() : mainWindow.getBounds();
      saveWindowState(statePath, bounds, maximized);
    }, 250);
  };
  mainWindow.on('resize', persistBounds);
  mainWindow.on('move', persistBounds);
  mainWindow.on('show', refreshTray);
  mainWindow.on('hide', refreshTray);

  // 点击关闭按钮时隐藏到系统托盘，保持后台听歌与一起听不断线。
  mainWindow.on('close', (event) => {
    clearTimeout(saveTimer);
    if (!mainWindow.isDestroyed()) {
      const maximized = mainWindow.isMaximized();
      const bounds = maximized ? mainWindow.getNormalBounds() : mainWindow.getBounds();
      saveWindowState(statePath, bounds, maximized);
    }
    if (!isQuitting) {
      event.preventDefault();
      mainWindow.hide();
    }
  });

  const { webContents } = mainWindow;

  // 禁止挂载不受控的 <webview>
  webContents.on('will-attach-webview', (event) => {
    event.preventDefault();
  });

  // 限制应用内导航仅限目标站点同源，外链交由系统默认浏览器打开。
  const guardNavigation = (event, url) => {
    if (isSameOriginUrl(url, config.targetOrigin)) return;
    if (url.startsWith(offlineFileUrl)) return;
    event.preventDefault();
    if (isSafeExternalUrl(url, config.targetOrigin)) {
      void shell.openExternal(url);
    }
  };
  webContents.on('will-navigate', guardNavigation);
  webContents.on('will-redirect', guardNavigation);

  webContents.setWindowOpenHandler(({ url }) => {
    if (isSameOriginUrl(url, config.targetOrigin)) {
      void mainWindow.loadURL(url);
      return { action: 'deny' };
    }
    if (isSafeExternalUrl(url, config.targetOrigin)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  webContents.on('did-fail-load', (_event, errorCode, _errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame || errorCode === -3) return;
    if (validatedURL && validatedURL.startsWith(offlineFileUrl)) return;
    void mainWindow.loadFile(offlineFilePath, { query: { code: String(errorCode) } });
  });

  void mainWindow.loadURL(config.targetUrl);
}

ipcMain.on('omc:playback-state', (event, rawState) => {
  const senderUrl = event.senderFrame?.url || event.sender.getURL();
  if (!isSameOriginUrl(senderUrl, config.targetOrigin)) return;
  playbackState = sanitizePlaybackState(rawState);
  refreshTray();
});

ipcMain.on('omc:retry-connection', (event) => {
  const senderUrl = event.senderFrame?.url || event.sender.getURL();
  if (!senderUrl.startsWith(offlineFileUrl)) return;
  if (mainWindow && !mainWindow.isDestroyed()) {
    void mainWindow.loadURL(config.targetUrl);
  }
});

app.on('second-instance', () => {
  showMainWindow();
});

app.on('before-quit', () => {
  isQuitting = true;
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
});

app.on('activate', () => {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow();
  } else {
    showMainWindow();
  }
});

app.on('window-all-closed', () => {
  // 客户端通过托盘驻留后台听歌，只有显式退出时才结束进程。
  if (isQuitting) app.quit();
});

app.whenReady().then(() => {
  configureSessionPermissions();
  createAppMenu();
  createMainWindow();
  createTray();
  registerGlobalShortcuts();
});
