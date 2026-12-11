# 乐笺邮局（Music Post Office）模块说明

> 面向 Open Music Club 的受控成员，把「一首歌 + 一段话」只寄给指定的人；支持草稿、定时投递、匿名笔名、回信长卷、邮票/信纸收藏、双方同意的明信片墙、回收站。

本模块是与《模块.docx》中「乐笺邮局」方案对应的落地实现。规格中的 22 个页面在代码层收敛为 **邮局标签与信件详情、写信、往来长卷三种子视图**：同一批可复用组件（LetterCard、StampBadge、PostmarkIcon、StationeryFrame）组合出不同视图，避免为每个状态复制一份页面逻辑。

明信片还可以附带 **图片与文件**（每封最多 3 个，单个 5MB、合计 10MB）。

当前版本还加入了 **笔友航线（GIS）**：成员在设置里选所在城市后，笔友档案里可以看到两人之间的信件连接图与里程统计。

「寄信」包含写信和寄件箱，「明信片」显示双方同意上墙的信件。添加好友在现有用户页完成。站内好友可以直接互寄和回复，默认每天最多寄出 20 封。

写信选歌与站内搜索共用歌曲匹配逻辑，并按本地与网易云来源分别展示。明信片墙按页补齐网易云专辑封面，已有明信片也会在浏览时补齐。每张卡片显示封面、寄信人与收信人、编号及播放图标。打开时封面与卡片从列表位置展开，展开页上方显示大封面，下方可阅读正文。点击卡片外侧或按 Esc 关闭，封面与卡片收回列表位置，遮罩同时淡出。

---

## 1. 范围与边界

### 1.1 已实现

| 子模块 | 能力 |
| --- | --- |
| A 撰写与寄递 | 本地/网易云双源选歌、300 字纯文本短笺、信纸与邮票、匿名笔名、定时送达、时光信（寄给自己）、草稿、限额 |
| B 收信与读信 | 惰性投递、收件箱、未读计数、已读幂等回写、回信、歌曲失效降级、往来长卷 |
| C 往来线索 | 寄件箱、在途改期/撤回、笔友档案（收发合并统计） |
| D 收集系统 | 邮票（幂等发放）、信纸解锁、派生邮戳、收藏册统计 |
| E 公开与隐私 | 双方同意上墙、任一方撤回、匿名投影、拒收名单、个人提醒设置 |
| F 归档与回收 | LIKE 检索（转义通配符）、回收站软删、30 天恢复、收件方永久删除 |
| I 明信片附件 | 图片 / PDF / TXT / ZIP / DOCX 上传；仅寄件人与收件人可下载；草稿删除时一并清理 |
| H 笔友航线 | 成员自选城市；按两城球面距离累计里程，笔友档案内渲染世界地图连线与最近往来 |
| G 站内好友 | 使用用户页已有的好友关系和申请流程，邮局另外维护拒收名单 |
| J 通知 | 邮局前台刷新站内未读提醒 |

### 1.2 明确不做

- 不做公开社交：没有点赞、评论、关注、动态、排行榜；
- 不复制音乐数据：信件只保存 `track_key` 与歌名/歌手快照，不复制网易云或本地曲库记录（遵守双源隔离原则）；
- 不做第二套播放器：详情页、长卷「整卷连听」都调用工作区注入的 `play/enqueue`；
- 不做后台定时进程：定时投递完全由查询条件实现（惰性投递）；
- 首版提供站内提醒。

---

## 2. 数据模型

所有时间均为 **epoch 毫秒**，与既有业务表的 `DATETIME` 并存但互不混用。数据库连接统一开启 `WAL` 与 `busy_timeout = 5000`，满足局域网多设备并发读写。

### 2.1 `post_letters`（信件本体）

| 字段 | 说明 |
| --- | --- |
| `id` | 自增主键 |
| `sender_id` / `recipient_id` | 寄件人 / 收件人，外键关联 `users`，级联删除 |
| `parent_id` / `root_id` | 回信父信与长卷根；根信 `root_id` 为 NULL，序列化时回退为自身 id |
| `track_key` | `local:<id>` 或 `netease:<id>`；草稿可为 NULL |
| `track_title` / `track_artist` | 寄信时的展示快照；不写回曲库，歌曲失效后仍能显示 |
| `note` | 纯文本短笺，默认空串，最长 300 码点 |
| `stationery_id` / `stamp_id` | 静态目录 id，贴用不消耗 |
| `anon_name` | 非空表示对本信收件人匿名；真实 `sender_id` 始终保留 |
| `deliver_at` | 送达时间，与信件状态和删除标记共同决定收件人可见性 |
| `read_at` | 首次已读时间，`COALESCE` 回写保证幂等 |
| `status` | `draft / scheduled / delivered / read / hidden` |
| `pub_sender_ok` / `pub_recipient_ok` | 双方独立的上墙同意位 |
| `created_at` / `updated_at` / `deleted_at` | 创建时间、更新时间、收件人移入回收站的时间 |
| `recipient_alias` / `purged_at` | 匿名回信中显示的收件人笔名、收件人永久删除时间 |

索引：

```sql
index_post_letters_inbox   (recipient_id, deliver_at DESC, id DESC)
index_post_letters_outbox  (sender_id, created_at DESC, id DESC)
index_post_letters_root    (root_id, created_at, id)
index_post_letters_wall    (pub_sender_ok, pub_recipient_ok, deliver_at DESC, id DESC)
index_post_letters_status  (status, created_at DESC)
```

### 2.2 辅助表

| 表 | 作用 | 幂等方式 |
| --- | --- | --- |
| `post_user_stamps` | 用户持有邮票 + 获得来源 `letter_id` | 主键 `(user_id, stamp_id)` + `INSERT OR IGNORE` |
| `post_user_stationery` | 已解锁信纸 | 主键 `(user_id, stationery_id)` |
| `post_blocks` | 拒收名单 | 主键 `(blocker_id, blocked_id)` |
| `post_user_settings` | 个人提醒偏好与所在城市（小 JSON，含 `cityId`） | `user_id` 主键 + UPSERT |
| `post_config` | 服务端限额（20/5/50 初始值） | key-value |
| `post_attachments` | 附件元数据，`letter_id` 为空表示尚未绑定 | 默认存于 `storage/post-attachments/` |
| `post_send_events` | 按实际提交时间记录当日寄送额度 | 定期随寄件清理历史计数 |
| `post_attachment_file_cleanup` | 记录提交后待删除的附件文件 | 按文件名重试删除 |

好友权限通过现有 `friend_relationships` 判定。

---

## 3. 核心设计

### 3.1 惰性投递与统一可见性

收件箱、未读数、搜索、详情、长卷和附件依据同一送达规则。明信片墙还要求双方同意。

```sql
l.recipient_id = ?
AND l.deliver_at IS NOT NULL
AND l.deliver_at <= :now
AND l.deleted_at IS NULL
AND l.status IN ('scheduled', 'delivered', 'read')
```

定时信到点后由查询条件返回。草稿即使带有送达时间，也只对寄件人可见。

### 3.2 状态机

```text
draft ──寄出──> delivered / scheduled
draft ──删除──> (硬删除)
scheduled ──撤回──> draft
scheduled ──改期──> scheduled（deliver_at > now）
delivered ──首次读信──> read
delivered/read ──收件人删除──> deleted_at（软删，可恢复）
回收站 ──彻底删除或到期──> purged_at（只清除收件人的视图）
```

非法转移统一返回 `409`，并集中在 `TRANSITIONS` 表校验。

发件箱的筛选与计数**不直接读取 `status` 列**：定时信到点后没有任何定时任务去改写状态，所以统一使用派生表达式（`src/db/postOffice.js` 的 `OUTBOX_STATUS`）：

```sql
CASE WHEN status = 'scheduled' AND deliver_at <= :now THEN 'delivered' ELSE status END
```

列表展示、`?status=` 筛选、`counts` 统计三者共用同一份表达式，避免出现「列表显示已送达、按已送达筛选却找不到」的口径分裂。

### 3.3 匿名投影

- 收件人视角：`sender.id = null`、`sender.nickname = anon_name`；
- 寄件人视角：仍显示自己的真实昵称，并标记 `anonymous: true`；
- 明信片墙：只展示笔名；
- 匿名信没有“管理员追溯”入口，收件人始终只看到笔名；
- 真实 `sender_id` 仍然落库，用于权限判断（例如只有原寄件人能看到自己写的信）；
- 笔友档案对“只收到匿名信”的关系显示「神秘笔友」，只统计不揭示。

### 3.4 邮票与信纸

规则写在 `src/config/postOfficeCatalog.js`，声明式、可扩展：

| 邮票 | 解锁条件 |
| --- | --- |
| 初次投递 | 寄出 1 封 |
| 十封邮袋 | 寄出 10 封 |
| 深夜邮差 | 存在 0–5 点送达的信 |
| 跨月首封 | 本月有送达记录 |
| 时光信使 | 给自己寄过时光信 |
| 笔友 | 与 3 位不同成员通信 |
| 长卷缔结 | 长卷达到 5 封 |
| 回音 | 寄出 1 封回信 |

结算触发点：寄出、读信、访问概览、访问收藏册。因为主键即幂等，重复结算没有副作用；`letter_id` 记录获得来源用于跳转。

### 3.5 明信片附件

- 上传走 `POST /api/post/attachments`（multipart，字段名 `files`），先校验 MIME 白名单与文件头，再落盘；文件名由服务端生成 UUID，不使用用户文件名做路径。
- 类型：JPG / PNG / WEBP / GIF / PDF / TXT / ZIP / DOCX；单个 5MB、每封最多 3 个、合计 10MB。
- 每位成员可暂存最多 9 个未绑定附件，合计 30 MB。下次上传时清理超过 24 小时的未绑定附件。删除草稿或注销账号时，数据库提交后清理对应文件，失败可重试。收件人清空回收站后，寄件人仍可访问自己的信件和附件。
- 下载走 `GET /api/post/attachments/:id`：只有寄件人和已送达信件的收件人能取到，响应带 `Content-Disposition`，图片内联、文件下载。
- 明信片墙（公开视图）不返回附件，避免把私人照片暴露给非收件人。

### 3.6 笔友航线（GIS）

- 城市目录是静态配置（`src/config/cities.js`，约 80 个国内外城市），只存 `cityId` 到个人设置 JSON，不建表、不做 IP 定位。
- 里程按两座城市的球面距离（haversine）计算，每封信记一段航程；统计口径为「往返次数 × 单程距离」。
- 航线接口 `GET /api/post/pen-pals/:userId/route` 只返回与当前用户有关的信件；没有往来时返回 404，避免用 ID 探测陌生人。
- 笔友档案顶部用一个离线 3D 地球展示已知城市间的航线。桌面和触屏可拖动旋转，键盘可用方向键旋转，鼠标悬停在球面上可用滚轮缩放。同一对城市的往来合并为一条线，亮点沿弧线移动，并在城市节点形成扩散涟漪。系统启用减少动态效果时，保留静态航线和节点。展开航线汇总可看信件总数。设备无法显示 3D 地球时可直接查看汇总。单个笔友页面提供里程统计和往来信件。
- 未设置城市时不画图，只提示去「设置」补齐；不阻塞任何收发信功能。

### 3.7 限额

| 参数 | 默认 | 范围 | 说明 |
| --- | --- | --- | --- |
| `daily_send_limit` | 20 | 1–200 | 每人每天寄出总数（草稿不计） |
| `daily_recipient_limit` | 5 | 1–50 | 每天给同一人的上限 |
| `in_flight_limit` | 50 | 1–500 | 处于 `scheduled` 且在途的上限 |

每日寄出上限默认 **20 封**，按实际寄出时间计入。超限时接口返回 `429`。

### 3.8 通知

概览接口返回未读数。邮局在前台时刷新未读提醒，成员可以在邮局设置中关闭提醒。

---

## 4. API

所有接口挂在 `/api/post`，统一要求登录；模块内**不再提供管理端接口**（`/api/admin/post/*` 已移除，访问返回 404）。写操作沿用全站 CSRF 中间件；响应统一 `{ success: true, ... }`，错误为 `{ success: false, message }`。

好友申请、处理和解除统一使用现有 `/api/me/friends`。以下路径相对于 `/api/post`。

| 方法 | 路径 | 作用 |
| :--- | :--- | :--- |
| GET | `/cities` | 城市目录（id/名称/国家/经纬度） |
| GET | `/pen-pals/:userId/route` | 与某位笔友的航线：城市、里程统计、最近往来 |
| POST | `/attachments` | 上传附件（multipart，字段 `files`），返回附件元数据 |
| GET | `/attachments/:id` | 下载附件（需登录，且只能是寄件人/收件人） |
| DELETE | `/attachments/:id` | 删除尚未绑定信件的附件 |

### 4.1 用户端

| 方法 | 路径 | 作用 |
| --- | --- | --- |
| GET | `/members` | 可寄信的成员列表（排除自己，标注拒收关系） |
| GET | `/overview` | 未读、寄件箱计数、限额、收藏数量、`userId` |
| GET | `/catalog` / `/collection` | 邮票、信纸、邮戳、收藏统计 |
| GET | `/inbox` | 收件箱，支持 `cursor/limit/unread/penPalId/source` |
| GET | `/outbox` | 寄件箱，支持 `cursor/status` |
| GET | `/letters/:id` | 信件详情（权限 + 匿名投影 + 可播性） |
| POST | `/letters` | 新建草稿或寄出（`action: draft/send`） |
| PATCH | `/letters/:id` | 改草稿、寄出草稿、改期、撤回、上墙同意 |
| DELETE | `/letters/:id` | 删除草稿 / 来信移入回收站 |
| POST | `/letters/:id/read` | 幂等标记已读，返回新获得邮票 |
| GET | `/threads/:rootId` | 往来长卷（按时间排序，过滤不可见项） |
| GET | `/pen-pals` | 笔友档案（收发合并统计） |
| GET | `/wall` | 双方同意上墙的信件 |
| GET | `/search` | 检索自己的信件（LIKE 转义） |
| GET | `/trash` | 回收站（访问时惰性清理超期项） |
| POST | `/trash/:id/restore` | 恢复来信 |
| DELETE | `/trash/:id` | 从收件人的回收站彻底删除，保留寄件人的记录 |
| GET / PUT | `/settings` | 提醒设置 |
| GET | `/blocks` | 拒收名单 |
| PUT / DELETE | `/blocks/:userId` | 加入 / 解除拒收 |

## 5. 前端结构

```text
frontend/src/
├─ services/post-office.ts              类型、HTTP 客户端、播放器适配、表单校验
├─ post-office/
│  ├─ post-office-page.ts               邮局导航、列表/详情、长卷、墙、收藏、回收站、设置
│  ├─ compose-view.ts                   双源选歌器、短笺、信纸/邮票、定时、匿名、草稿
│  ├─ letter-components.ts              信件卡 / 邮票 / 邮戳 / 曲目行
└─ styles/post-office.css               页面样式（只使用主题变量，无硬编码颜色）
```

- 音乐足迹用同一份侧栏菜单列出八个入口。信箱、明信片、笔友档案和回收站紧接在足迹广场下方，点击后在右侧显示对应内容。新路径为 `/footprint/post`，旧链接 `/post` 会进入同一位置。
- 页面只通过注入的 `play/enqueue` 接触全局播放器，不创建 `Audio`；
- 用户内容统一经 `escapeHtml` 写入模板，短笺用 `white-space: pre-wrap` 保留换行；
- 页面暴露 `hasOpenDialog`，写信/详情打开时按 Esc 先关闭子视图，而不是退出邮局；
- 离开邮局时停止前台轮询和键盘处理，销毁页面时取消挂载期间的请求。

---

## 6. 测试

```bash
pnpm test                 # 全量
pnpm verify:baseline      # 构建、覆盖率与隔离浏览器验收
pnpm build:web            # tsc + vite
```

覆盖重点：

- 权限矩阵：游客 / 普通成员 / 第三方 / 管理员；
- 状态机：草稿寄出、定时撤回/改期、送达后禁止改写；
- 惰性投递：定时信到点前不可见、到点后自动出现；
- 限额：每日、单笔友、在途三组配置；
- 匿名：收件人只看到笔名、寄件人自知、第三方不可见；
- 好友：沿用站内好友申请，已确认好友可直接寄信，解除关系后禁止新寄信。
- 幂等：重复读信不覆盖首次时间、重复结算不重发邮票；
- 边界：300/301 字、+30s/+366d、LIKE 通配符、非法游标；
- 隐私：拒收拦截、回收站恢复、双方同意上墙与撤回；
- 附件：文件校验、发送失败回滚、注销清理与收件人彻底删除后的寄件人访问。

---

## 7. 已知限制与后续

1. **无实时推送**：定时信在“下一次查询”时出现；如果需要到点提醒，可后续加入轻量轮询或 WebSocket，但不改变本模块的数据模型。
2. **检索为 LIKE**：课程规模足够；几千条以上可平滑升级到 SQLite FTS5，接口不变。
3. **一封一歌**：当前数据模型为一封信附一首歌；若要做“歌单信”，需新增关联表并调整选歌器。
4. **匿名笔友档案**：本实现采用“档案只统计不揭示”；如果后续允许实名回复自然暴露身份，需要在产品规则中明确。
5. **回收期限**：超过 30 天的来信从收件人回收站中排除，同时保留寄件人的记录。
