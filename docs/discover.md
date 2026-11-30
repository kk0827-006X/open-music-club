# 发现页

「发现」是导航里的大页面，顶部三个切换：**推荐 / 音乐盲盒 / 歌手**。原独立盲盒页整页并入发现页；歌手页当前是占位。

## 页面结构

| 板块 | 内容 | 数据来源 |
| --- | --- | --- |
| 推荐 | 每日推荐横幅、新歌速递、猜你喜欢、风格推荐 | `/api/me/discover/*`（网易云公开接口 + 本地听歌记录） |
| 音乐盲盒 | 抽取轨道、结果托盘、收藏与榜单（原盲盒页原样嵌入） | `/api/me/blind-box/*` |
| 歌手 | 占位卡（筹备中） | — |

- 导航入口从「盲盒」换成「发现」，`data-nav="discover"`；旧链接 `#/blindbox` 自动落到发现页。
- 发现页内部 tab 懒挂载：第一次切到才挂载，之后保留状态（盲盒抽到一半切走再回来不丢）。

## 推荐板块的三路数据

| 接口 | 说明 | 降级链路 |
| --- | --- | --- |
| `GET /api/me/discover/new-songs?limit=12` | 新歌速递：先「推荐新音乐」（编辑精选），失败用「新歌速递」 | personalizedNewsong → topSong → 空列表 |
| `GET /api/me/discover/guess?limit=8` | 猜你喜欢：取用户最近播放的网易云歌曲做种子，调相似歌曲接口合并去重；`reason` 字段带推荐理由 | simiSong ×2 种子 → 新歌池 → 空列表 |
| `GET /api/me/discover/genres?keys=classical,folk&limit=6` | 曲风推荐：keys 必须在盲盒风格白名单内；按曲风关键词搜索网易云 | 单曲风搜索失败返回空列表，其余不受影响 |

所有接口只读、登录态（挂在 `/api/me` 链下）。任何一路失败都渲染可读空态，不阻塞其他板块。
封面统一走白名单校验（`*.music.126.net` 或本地 `/api/local/music/:id/cover`），失败回退占位图。

## 文件清单

- `src/services/discover.service.js` — 推荐业务：新歌/猜你喜欢/曲风，字段归一化与降级
- `src/routes/discover.routes.js` — 发现接口路由（limit 参数校验、错误脱敏）
- `src/services/netease.service.js` — 白名单新增 `personalizedNewsong` / `topSong` / `simiSong`（可选加载，精简环境缺失不崩溃）
- `frontend/src/services/music/discover.ts` — 前端适配层：`toDiscoverSong` 与搜索页共用播放模型
- `frontend/src/features/discover/DiscoverPage.tsx` — 发现页壳 + 三 tab + 盲盒嵌入 + 歌手占位
- `frontend/src/features/discover/RecommendView.tsx` — 推荐板块（横幅/新歌/猜你喜欢/曲风）
- `frontend/src/styles/discover-theme.css` — 页面壳/标题/tab/盲盒嵌入容器/歌手占位
- `frontend/src/styles/discover-recommend.css` — 推荐板块样式
- `frontend/src/app/Workspace.tsx` — 导航与 hash 路由（`discover`，旧 `blindbox` 重定向）

## 测试

- `tests/discover.test.js`：5 项（字段归一化、降级链路、种子推荐、曲风校验、上游全挂）
- `tests/frontendDiscover.test.js`：6 项（适配层映射、GET-only 客户端、推荐渲染与播放入队、换一批、空态、三 tab 切换与盲盒懒挂载）
- CSS 基线：发现页样式属于 React 适配层，已加入 `tests/helpers/frontendSource.js` 的 `originalOnly` 排除清单，不影响原 2930 条声明基线。
