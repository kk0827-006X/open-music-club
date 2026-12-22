const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const VENDOR_PACKAGE = '@neteasecloudmusicapienhanced/api';

const DEFAULT_MODULES = Object.freeze({
  search: require(`${VENDOR_PACKAGE}/module/cloudsearch`),
  styleSongs: require(`${VENDOR_PACKAGE}/module/style_song`),
  songDetail: require(`${VENDOR_PACKAGE}/module/song_detail`),
  songUrlV1: require(`${VENDOR_PACKAGE}/module/song_url_v1`),
  lyric: require(`${VENDOR_PACKAGE}/module/lyric`),
  playlistDetail: require(`${VENDOR_PACKAGE}/module/playlist_detail`),
  artistSongs: require(`${VENDOR_PACKAGE}/module/artist_songs`),
  album: require(`${VENDOR_PACKAGE}/module/album`),
});

function loadVendorRequestClient() {
  return require('./netease-request').createNeteaseRequestClient();
}

function getRuntimeConfigurationState(tempDirectory) {
  let anonymousToken = '';
  let deviceId = '';
  let hasPublicKey = false;

  try {
    anonymousToken = fs.readFileSync(path.join(tempDirectory, 'anonymous_token'), 'utf8').trim();
  } catch (error) {
    anonymousToken = '';
  }

  try {
    const publicKey = JSON.parse(
      fs.readFileSync(path.join(tempDirectory, 'xeapi_public_key'), 'utf8'),
    );
    hasPublicKey = typeof publicKey.sk === 'string' && Boolean(publicKey.sk.trim());
    deviceId = typeof publicKey.deviceId === 'string' ? publicKey.deviceId.trim() : '';
  } catch (error) {
    hasPublicKey = false;
    deviceId = '';
  }

  return {
    anonymousToken,
    deviceId,
    hasAnonymousToken: Boolean(anonymousToken),
    hasPublicKey,
  };
}

function toRuntimeCredentials(state) {
  return {
    anonymousToken: state.anonymousToken,
    deviceId: state.deviceId,
  };
}

async function initializeNeteaseRuntime({
  generateConfig,
  tempDirectory = os.tmpdir(),
  logger = console,
} = {}) {
  const runGenerateConfig = generateConfig || require(`${VENDOR_PACKAGE}/generateConfig`);

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      await runGenerateConfig();
    } catch (error) {
      if (attempt === 2) break;
    }

    const state = getRuntimeConfigurationState(tempDirectory);
    if (state.hasAnonymousToken && state.hasPublicKey) {
      return toRuntimeCredentials(state);
    }
  }

  const state = getRuntimeConfigurationState(tempDirectory);
  if (!state.hasPublicKey) {
    throw new Error('网易云运行时初始化失败');
  }

  if (!state.hasAnonymousToken) {
    logger.warn('网易云匿名 token 为空，将继续启动；匿名接口可用性需通过可选冒烟测试确认');
  }

  return toRuntimeCredentials(state);
}

function createNeteaseService({
  initializationError,
  modules = DEFAULT_MODULES,
  requestClient,
  runtimeCredentials = {},
  auth = { mode: 'anonymous' },
  qrModules = {
    key: require(`${VENDOR_PACKAGE}/module/login_qr_key`),
    check: require(`${VENDOR_PACKAGE}/module/login_qr_check`),
  },
} = {}) {
  let resolvedRequestClient = requestClient;
  let closed = false;
  let sessionStore;
  const qrMode = auth.mode === 'qrcode';
  const unavailable = () => new Error('网易云账号暂不可用，请检查配置或上游验证要求');

  function createInternalCookie(account) {
    const cookie = {};
    if (!account && runtimeCredentials.anonymousToken)
      cookie.MUSIC_A = runtimeCredentials.anonymousToken;
    if (runtimeCredentials.deviceId) cookie.deviceId = runtimeCredentials.deviceId;
    return { ...cookie, ...account };
  }

  function client() {
    if (closed) throw unavailable();
    if (!resolvedRequestClient) resolvedRequestClient = loadVendorRequestClient();
    return resolvedRequestClient;
  }
  function readCookies(values) {
    const cookie = {};
    if (!Array.isArray(values)) return cookie;
    for (const header of values) {
      if (typeof header !== 'string' || /[\r\n\0]/.test(header)) continue;
      const pair = header.split(';', 1)[0],
        separator = pair.indexOf('=');
      const name = pair.slice(0, separator),
        value = pair.slice(separator + 1);
      if (separator > 0 && /^[A-Za-z0-9_]+$/.test(name)) {
        const age = /;\s*max-age=(-?\d+)/i.exec(header);
        const expires = /;\s*expires=([^;]+)/i.exec(header);
        const expired = age ? Number(age[1]) <= 0 : expires && Date.parse(expires[1]) <= Date.now();
        cookie[name] = expired ? '' : value;
      }
    }
    return cookie;
  }
  async function initialize() {
    if (closed || initializationError) throw unavailable();
  }
  function validAccountCookie(cookie) {
    return (
      cookie &&
      typeof cookie === 'object' &&
      !Array.isArray(cookie) &&
      typeof cookie.MUSIC_U === 'string' &&
      cookie.MUSIC_U.length > 0 &&
      Object.entries(cookie).every(
        ([name, value]) =>
          /^[A-Za-z0-9_]+$/.test(name) && typeof value === 'string' && !/[;\r\n\0]/.test(value),
      )
    );
  }
  function requireOwner(userId) {
    if (!Number.isSafeInteger(userId) || userId <= 0 || !sessionStore || closed)
      throw unavailable();
  }

  // 每次读取当前用户的快照。新密文或新内存对象都能使换号前的请求失效。
  function snapshot(userId) {
    if (!qrMode || userId === undefined) return {};
    requireOwner(userId);
    const version = sessionStore.read(userId);
    if (version === undefined) return {};
    try {
      const cookie = sessionStore.decode(userId, version);
      if (!validAccountCookie(cookie)) throw unavailable();
      return { version, cookie };
    } catch {
      return { version, storageError: true };
    }
  }

  function publicBody(value) {
    if (Array.isArray(value)) return value.map(publicBody);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(
      Object.entries(value)
        .filter(
          ([key]) =>
            !/^(?:cookie|cookies|set-cookie|music_u|music_a|__csrf|password|md5_password)$/i.test(
              key,
            ),
        )
        .map(([key, item]) => [key, publicBody(item)]),
    );
  }

  return {
    initialize,
    configureQrStore(store) {
      if (!qrMode || sessionStore) return;
      sessionStore = store;
    },
    accountStatus(userId) {
      const state = snapshot(userId);
      return {
        mode: auth.mode,
        connected: Boolean(state.cookie),
        storage: qrMode ? auth.storage : 'memory',
        storageError: Boolean(state.storageError),
      };
    },
    async requestQr(kind, key) {
      if (!qrMode || closed || initializationError || !qrModules[kind]) throw unavailable();
      try {
        return await qrModules[kind](
          { ...(key ? { key } : {}), cookie: { deviceId: runtimeCredentials.deviceId || '' } },
          client(),
        );
      } catch {
        throw unavailable();
      }
    },
    acceptQrCookies(userId, headers) {
      requireOwner(userId);
      const cookie = readCookies(headers);
      if (!validAccountCookie(cookie)) throw unavailable();
      delete cookie.MUSIC_A;
      sessionStore.save(userId, cookie);
    },
    logoutQr(userId) {
      requireOwner(userId);
      sessionStore.clear(userId);
    },
    async close() {
      closed = true;
      sessionStore?.close?.();
      await resolvedRequestClient?.close?.();
    },
    async call(moduleName, parameters, userId) {
      await initialize();
      if (closed) throw unavailable();
      if (!Object.hasOwn(modules, moduleName)) throw new Error('网易云模块未在白名单中');

      const state = snapshot(userId);
      const assertCurrent = () => {
        if (
          closed ||
          (qrMode && userId !== undefined && sessionStore.read(userId) !== state.version)
        )
          throw unavailable();
      };
      async function request(account) {
        let response, failureCode;
        try {
          response = await modules[moduleName](
            { ...parameters, cookie: createInternalCookie(account) },
            client(),
          );
        } catch (error) {
          failureCode = error?.code;
        }
        assertCurrent();
        const code = response?.body?.code ?? failureCode;
        if (account && [301, 405, 460, -462].includes(code)) {
          if (!sessionStore.invalidate(userId, state.version)) throw unavailable();
          state.version = undefined;
          // 登录过期时仅以游客身份重试一次。遇到风控则结束本次请求。
          if (code === 301) return request();
          throw unavailable();
        }
        if (!response || (qrMode && code !== 200)) throw unavailable();
        return publicBody(response.body);
      }
      return request(state.cookie);
    },
  };
}

module.exports = {
  DEFAULT_MODULES,
  createNeteaseService,
  initializeNeteaseRuntime,
};
