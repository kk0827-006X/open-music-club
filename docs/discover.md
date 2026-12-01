# 发现页

「发现」是导航里的大页面，顶部三个切换：**推荐 / 音乐盲盒 / 歌手**。原独立盲盒页整页并入发现页；歌手库按地区、类别、首字母浏览。

## 页面结构

| 板块 | 内容 | 数据来源 |
| --- | --- | --- |
| 推荐 | 每日推荐横幅、新歌速递、猜你喜欢、风格推荐 | `/api/me/discover/*`（网易云公开接口 + 本地听歌记录） |
| 音乐盲盒 | 抽取轨道、结果托盘、收藏与榜单（原盲盒页原样嵌入） | `/api/me/blind-box/*` |
| 歌手 | 搜索、地区/类别/首字母筛选、热门歌手、全部歌手、详情浮层（热门歌曲 + 相似歌手） | `/api/me/discover/artists*`（网易云歌手接口） |

- 导航入口从「盲盒」换成「发现」，`data-nav="discover"`；旧链接 `#/blindbox` 自动落到发现页。
- 发现页内部 tab 懒挂载：第一次切到才挂载，之后保留状态（盲盒抽到一半切走再回来不丢）。
- 三个 tab 面板都有 `[hidden]` 兜底规则，隐藏的面板不占高度（盲盒面板是 `display:block`，需要一起覆盖）。

## 推荐板块的三路数据

| 接口 | 说明 | 降级链路 |
| --- | --- | --- |
| `GET /api/me/discover/new-songs?limit=12` | 新歌速递：先「推荐新音乐」（编辑精选），失败用「新歌速递」 | personalizedNewsong → topSong → 空列表 |
| `GET /api/me/discover/guess?limit=8` | 猜你喜欢：取用户最近播放的网易云歌曲做种子，调相似歌曲接口合并去重；`reason` 字段带推荐理由 | simiSong ×2 种子 → 新歌池 → 空列表 |
| `GET /api/me/discover/genres?keys=classical,folk&limit=6` | 曲风推荐：keys 必须在盲盒风格白名单内；按曲风关键词搜索网易云 | 单曲风搜索失败返回空列表，其余不受影响 |

所有接口只读、登录态（挂在 `/api/me` 链下）。任何一路失败都渲染可读空态，不阻塞其他板块。
封面统一走白名单校验（`*.music.126.net` 或本地 `/api/local/music/:id/cover`），失败回退占位图。

## 歌手库

| 接口 | 参数 | 说明 |
| --- | --- | --- |
| `GET /api/me/discover/artists` | `area`(all/cn/us/jp/kr) `type`(all/male/female/band) `initial`(A-Z) `keyword` `limit`(≤60) `offset` | 分类列表；带 keyword 时改走歌手搜索（type=100） |
| `GET /api/me/discover/artists/popular` | `limit`(≤20) | 热门歌手，仅在无筛选条件时展示 |
| `GET /api/me/discover/artist/:id` | — | 详情：歌手资料 + 热门歌曲 TOP5 + 相似歌手（排除本人） |

- 地区/类别的数字编码（7/96/8/16、1/2/3）只在服务端翻译，接口对外始终是可读 key；非法值回落到「全部」，不返回 400。
- 降级：`artistList` 失败时改用 `topArtists` 本地按首字母过滤，响应 `degraded: true`，页面提示「分类筛选暂时不可用，先列出能拿到的歌手」；上游全挂返回空列表。
- 空列表是合法结果（某首字母下确实没有歌手），不触发降级，避免返回不相关的人。
- 详情里 `artistSongs` / `simiArtist` / `artistDetail` 三路并行，任一失败不影响其余：资料接口失败时用歌曲的 `ar[0]` 兜底名字与头像。
- 歌手头像走同一套封面白名单；缺失时前端用「首字母 + 主题变量混合的渐变」占位，8 档色相不写死颜色，明暗主题都可用。
- 关注状态只存浏览器 `localStorage`（`omc.discover.followed-artists`），不写后端，无需用户关系表；存储被禁用时只保留内存状态。

## 文件清单

- `src/services/discover.service.js` — 推荐与歌手业务：字段归一化、分类编码翻译、多路降级
- `src/routes/discover.routes.js` — 发现接口路由（limit/offset 参数校验、错误脱敏）
- `src/services/netease.service.js` — 白名单新增 `personalizedNewsong` / `topSong` / `simiSong` / `topArtists` / `artistList` / `artistSongs` / `simiArtist` / `artistDetail`（可选加载，精简环境缺失不崩溃）
- `frontend/src/services/music/discover.ts` — 前端适配层：`toDiscoverSong` 与搜索页共用播放模型；歌手字段收口
- `frontend/src/features/discover/DiscoverPage.tsx` — 发现页壳 + 三 tab + 盲盒嵌入 + 歌手库
- `frontend/src/features/discover/RecommendView.tsx` — 推荐板块（横幅/新歌/猜你喜欢/曲风）
- `frontend/src/features/discover/ArtistView.tsx` — 歌手库（筛选/搜索/热门/全部/详情浮层/本地关注）
- `frontend/src/styles/discover-theme.css` — 页面壳/标题/tab/盲盒嵌入容器
- `frontend/src/styles/discover-recommend.css` — 推荐板块样式
- `frontend/src/styles/discover-artist.css` — 歌手库样式
- `frontend/src/app/Workspace.tsx` — 导航与 hash 路由（`discover`，旧 `blindbox` 重定向）

## 主题变量约定

页面样式只用 `frontend/public/theme.css` 里的变量：

- 文字/底色：`--ink`、`--paper`、`--muted`、`--on-action`
- 表面：`--color-surface-02/21/24/25/26`，细字：`--color-text-31/32/33`
- 强调：`--color-accent-10`；遮罩：`--backdrop`

不要写 `--color-ink` / `--color-paper-01`（这两个变量不存在，会让深色按钮变透明、浅字看不见）。
`frontend/src/styles/*.css` 内不允许出现颜色字面量（hex / rgb / hsl），需要浅色/高光时用 `color-mix(in srgb, var(--x) N%, transparent)`。

## 测试

- `tests/discover.test.js`：5 项（字段归一化、降级链路、种子推荐、曲风校验、上游全挂）
- `tests/frontendDiscover.test.js`：6 项（适配层映射、GET-only 客户端、推荐渲染与播放入队、换一批、空态、三 tab 切换与盲盒懒挂载）
- `tests/artist.test.js`：8 项（歌手字段归一化、分类编码、关键词搜索、降级过滤、空结果不降级、上游全挂、热门歌手、详情合并与保底）
- `tests/frontendArtist.test.js`：9 项（参数拼接与字段收口、详情映射、错误脱敏、列表渲染、筛选重请求、搜索防抖与空态、关注联动、详情播放与相似歌手跳转、关闭与失败提示）
- CSS 基线：发现页样式属于 React 适配层，已加入 `tests/helpers/frontendSource.js` 的 `originalOnly` 排除清单，不影响原 2930 条声明基线。
