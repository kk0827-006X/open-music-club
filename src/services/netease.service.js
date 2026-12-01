const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const VENDOR_PACKAGE = '@neteasecloudmusicapienhanced/api'

// 发现页推荐需要的模块：真实依赖里有完整模块目录，测试/精简环境可能没有，
// 因此按可选加载处理——缺失时白名单里是 null，调用会得到明确的「不可用」错误。
function optionalVendorModule(file) {
  try {
    return require(`${VENDOR_PACKAGE}/module/${file}`)
  } catch {
    return null
  }
}

const DEFAULT_MODULES = Object.freeze({
  search: require(`${VENDOR_PACKAGE}/module/search`),
  songDetail: require(`${VENDOR_PACKAGE}/module/song_detail`),
  songUrlV1: require(`${VENDOR_PACKAGE}/module/song_url_v1`),
  lyric: require(`${VENDOR_PACKAGE}/module/lyric`),
  playlistDetail: require(`${VENDOR_PACKAGE}/module/playlist_detail`),
  album: require(`${VENDOR_PACKAGE}/module/album`),
  // 发现页推荐：推荐新音乐 / 新歌速递 / 相似歌曲（猜你喜欢）。
  personalizedNewsong: optionalVendorModule('personalized_newsong'),
  topSong: optionalVendorModule('top_song'),
  simiSong: optionalVendorModule('simi_song'),
  // 歌手页：热门歌手 / 歌手分类列表 / 歌手热门歌曲 / 相似歌手 / 歌手资料。
  topArtists: optionalVendorModule('top_artists'),
  artistList: optionalVendorModule('artist_list'),
  artistSongs: optionalVendorModule('artist_songs'),
  simiArtist: optionalVendorModule('simi_artist'),
  artistDetail: optionalVendorModule('artist_detail'),
})

function loadVendorRequestClient() {
  return require(`${VENDOR_PACKAGE}/util/request`)
}

function getRuntimeConfigurationState(tempDirectory) {
  let anonymousToken = ''
  let deviceId = ''
  let hasPublicKey = false

  try {
    anonymousToken = fs
      .readFileSync(path.join(tempDirectory, 'anonymous_token'), 'utf8')
      .trim()
  } catch (error) {
    anonymousToken = ''
  }

  try {
    const publicKey = JSON.parse(
      fs.readFileSync(path.join(tempDirectory, 'xeapi_public_key'), 'utf8'),
    )
    hasPublicKey =
      typeof publicKey.sk === 'string' && Boolean(publicKey.sk.trim())
    deviceId =
      typeof publicKey.deviceId === 'string' ? publicKey.deviceId.trim() : ''
  } catch (error) {
    hasPublicKey = false
    deviceId = ''
  }

  return {
    anonymousToken,
    deviceId,
    hasAnonymousToken: Boolean(anonymousToken),
    hasPublicKey,
  }
}

function toRuntimeCredentials(state) {
  return {
    anonymousToken: state.anonymousToken,
    deviceId: state.deviceId,
  }
}

async function initializeNeteaseRuntime({
  generateConfig,
  tempDirectory = os.tmpdir(),
  logger = console,
} = {}) {
  const runGenerateConfig =
    generateConfig || require(`${VENDOR_PACKAGE}/generateConfig`)

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      await runGenerateConfig()
    } catch (error) {
      if (attempt === 2) break
    }

    const state = getRuntimeConfigurationState(tempDirectory)
    if (state.hasAnonymousToken && state.hasPublicKey) {
      return toRuntimeCredentials(state)
    }
  }

  const state = getRuntimeConfigurationState(tempDirectory)
  if (!state.hasPublicKey) {
    throw new Error('网易云运行时初始化失败')
  }

  if (!state.hasAnonymousToken) {
    logger.warn(
      '网易云匿名 token 为空，将继续启动；匿名接口可用性需通过可选冒烟测试确认',
    )
  }

  return toRuntimeCredentials(state)
}

function createNeteaseService({
  initializationError,
  modules = DEFAULT_MODULES,
  requestClient,
  runtimeCredentials = {},
} = {}) {
  let resolvedRequestClient = requestClient

  function createInternalCookie() {
    const cookie = {}
    if (runtimeCredentials.anonymousToken) {
      cookie.MUSIC_A = runtimeCredentials.anonymousToken
    }
    if (runtimeCredentials.deviceId) {
      cookie.deviceId = runtimeCredentials.deviceId
    }
    return cookie
  }

  return {
    async call(moduleName, parameters) {
      if (initializationError) {
        throw new Error('网易云运行时不可用')
      }

      const moduleFunction = modules[moduleName]
      if (!moduleFunction) {
        // 白名单里没有 → 配置问题；白名单里有但加载失败 → 环境缺模块。
        throw new Error(moduleName in modules ? '网易云模块当前不可用' : '网易云模块未在白名单中')
      }

      if (!resolvedRequestClient) {
        resolvedRequestClient = loadVendorRequestClient()
      }

      const moduleResponse = await moduleFunction(
        { ...parameters, cookie: createInternalCookie() },
        resolvedRequestClient,
      )
      return moduleResponse.body
    },
  }
}

module.exports = {
  DEFAULT_MODULES,
  createNeteaseService,
  initializeNeteaseRuntime,
}
