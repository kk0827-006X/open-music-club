const { contextBridge, ipcRenderer } = require('electron');

const ALLOWED_COMMANDS = new Set(['toggle', 'previous', 'next']);

// 仅暴露最小化的只读媒体控制与重连桥接，不向网页开放任何 Node.js 能力。
contextBridge.exposeInMainWorld('omcDesktop', {
  isDesktop: true,
  platform: process.platform,
  onMediaCommand(listener) {
    if (typeof listener !== 'function') return () => {};
    const handler = (_event, command) => {
      if (typeof command === 'string' && ALLOWED_COMMANDS.has(command)) {
        listener(command);
      }
    };
    ipcRenderer.on('omc:media-command', handler);
    return () => {
      ipcRenderer.removeListener('omc:media-command', handler);
    };
  },
  reportPlaybackState(state) {
    if (!state || typeof state !== 'object') return;
    ipcRenderer.send('omc:playback-state', {
      title: typeof state.title === 'string' ? state.title : '',
      artist: typeof state.artist === 'string' ? state.artist : '',
      playing: Boolean(state.playing),
      canPrevious: Boolean(state.canPrevious),
      canNext: Boolean(state.canNext),
    });
  },
  retryConnection() {
    ipcRenderer.send('omc:retry-connection');
  },
});
