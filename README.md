# Open Music Club

[![业务合并检查](https://github.com/kk0827-006X/open-music-club/actions/workflows/acceptance.yml/badge.svg?branch=main)](https://github.com/kk0827-006X/open-music-club/actions/workflows/acceptance.yml)
[![Node.js 26.13.0](https://img.shields.io/badge/Node.js-26.13.0-417E38)](.node-version)
[![React 19](https://img.shields.io/badge/React-19-087EA4)](frontend/package.json)
[![pnpm 12.10.0](https://img.shields.io/badge/pnpm-12.10.0-C26100)](package.json)
[![自有代码 MIT](https://img.shields.io/badge/License-MIT-555555)](#开源协议与基础开源项目)

Open Music Club 是面向受控成员的音乐共享与播放网站。你可以在三维档案墙翻找专辑，和好友同步听歌，把一首歌寄成明信片，或把听歌足迹做成回忆卡片。

网站不开放自由注册。成员提交申请后直接进入审核，通过后会收到一次性激活链接，设置密码即可创建账号。

**项目预览**　克隆仓库后，用浏览器打开根目录的 [website.html](website.html)，即可查看音乐库、发现页和音乐足迹的界面截图，无需启动服务。

[下载桌面版](#下载桌面版) · [核心功能](#核心功能) · [快速开始](#快速开始) · [网易云账号配置](#网易云账号配置) · [项目目录](#项目目录) · [常用命令](#常用命令) · [测试与 CI](#测试与-ci) · [部署与安全](#部署与安全) · [文档索引](#文档) · [授权与致谢](#开源协议与基础开源项目)

## 下载桌面版

[桌面版 0.11.0 发布页](https://github.com/kk0827-006X/open-music-club/releases/tag/desktop-v0.11.0)提供以下安装包和 [SHA-256 校验文件](https://github.com/kk0827-006X/open-music-club/releases/download/desktop-v0.11.0/SHA256SUMS.txt)。

| 系统 | 下载与安装 |
| --- | --- |
| Windows x64 | 下载 [EXE 安装包](https://github.com/kk0827-006X/open-music-club/releases/download/desktop-v0.11.0/Open-Music-Club-Setup-0.11.0-x64.exe)，运行安装向导，可自选安装目录。 |
| macOS · Apple 芯片 | 下载 [DMG 磁盘映像](https://github.com/kk0827-006X/open-music-club/releases/download/desktop-v0.11.0/Open-Music-Club-0.11.0-arm64.dmg)，打开后把应用拖到“应用程序”。 |

Windows 安装包未签名，Mac 版使用本地签名且未经 Apple 公证。系统可能显示安全提示或阻止打开。请从本仓库下载并[核对文件校验值](desktop/README.md#核对安装包)，校验不一致时请勿运行。

客户端需要联网，默认连接 [webkk.xyz](https://webkk.xyz)，使用已有网站账号登录，无需在本机部署服务。关闭窗口后仍会在后台运行，可通过 Windows 托盘或 Mac 菜单栏控制播放或退出。快捷键和本地构建步骤见[桌面端说明](desktop/README.md)。

## 核心功能

| 入口 | 可以做什么 |
| --- | --- |
| 音乐库 `/library` | 浏览三维专辑档案墙。移动端可查看模型下载进度，弱网时自动重试并复用缓存，也可直接使用二维列表。 |
| 发现 `/discover` | 按曲风浏览歌曲，查看结合最近播放生成的站内推荐，或抽取音乐盲盒。 |
| 播放器 | 跨页连续播放，管理和恢复队列，切换网易云音质，发送文字、图片或语音弹幕。 |
| 音频实验室 | 查看实时频谱与瀑布图，生成和导出声纹档案，使用文件或麦克风[听歌识曲](#听歌识曲)。 |
| 一起听 | 从展开播放器的三点菜单创建或加入房间，分享邀请链接，与好友同步播放。 |
| 用户 `/user` | 管理歌单、收藏、好友和像素形象，在 `/user/uploads/new` 上传本地音乐。 |
| 音乐足迹 `/footprint` | 查看时间轴和里程碑，写随笔、制作回忆卡片。主动分享后，其他成员可以浏览、点赞和评论。 |
| 乐笺邮局 `/footprint/post` | 选一首歌写信给好友，定时投递或写给未来的自己。双方同意后，明信片才会出现在墙上。 |
| 设置 | 调整播放偏好、弹幕显隐和低性能模式，管理密码、两步验证与账号注销。低性能模式会降低档案墙画质并减少动效。 |
| 管理员审核 `/admin/applications` | 审核访问申请，查看激活状态及邮件通知异常。 |

### 音乐来源与播放

- **网易云音乐**通过后端白名单访问 `vendor/api-enhanced/`，接口位于 `/api/netease/*`。站内发现页自行组合推荐内容，不接入网易云评论、排行榜、推荐、FM 或直播。解灰默认关闭，不绕过版权或 VIP 限制。
- **本地音乐**将音频保存在 `storage/music/`，SQLite 保存元数据和相对路径。播放、下载均经过受保护的 `/api/local/music` 接口。
- 两类来源分别维护存储、数据库实体、接口和来源标识。前端把曲目转换成统一的 `Track`，跨页复用播放器、播放队列和同一个 `Audio` 实例。

一起听的邀请页为 `/listen-together`，服务端入口为 `/api/listening-rooms`。每房最多 5 人，服务重启后房间结束。成员各自通过原有音源接口播放，优先用 WebRTC 数据通道同步状态，直连失败时回退到 SSE。房间队列与个人队列分开，房间开播只计入房主的记录和足迹。

### 听歌识曲

在「音频实验室 → 听歌识曲」选择至少 3 秒、不超过 32 MB 的音频文件，浏览器分析前 20 秒。也可以在 HTTPS 或本机环境授权麦克风录音 10 秒。无需先生成声纹档案。录音前建议暂停播放，取消、离开面板或切歌会终止识别并释放麦克风。

**当前仅能匹配《起风了》和《开始懂了》。** 首次访问识曲库时，SQLite 从[内置特征数据](src/db/seeds/fingerprint-seed.json)导入这两首歌。系统先查指纹，再尝试旋律匹配，旋律结果可能误判。

浏览器只提交指纹和旋律特征，原始音频留在本机。识曲服务不保存查询片段或特征，也不扫描用户音乐。登录后可访问 `GET /api/fingerprint/library` 和 `POST /api/fingerprint/match`。生产环境按账号每分钟合计最多 12 次，匹配请求受 CSRF 保护。

### 像素小人工坊

在「用户 → 像素工坊」搭配六类部件、八套渐变调色板和四套肤色。自动换装支持锁定部件、保持配色和套用最近六个方案。播放歌曲后，点击「自动换装 → 用当前歌曲生成穿搭」，浏览器会分析最多前两分钟的音频，从十二种风格中生成预览。

「像素工坊 → 音乐小人」也可以用当前歌曲生成穿搭。两个页面共享本次生成结果，音乐小人会展示生成时的曲名、八维特征、概率最高的四种风格及穿搭依据。最高概率低于 30% 时，按知识库中最相近的样本选取风格。已锁定部件和保留的配色会单独标注。分析只保留在当前工坊内，保存形象只保存穿搭。

生成后可拖动八维滑块，实时查看风格概率、穿搭与依据的变化。调式可切换大调和小调。调节只更新预览，不改变播放、不重复读取歌曲，也不会新增最近方案。点击「恢复歌曲原始特征」可还原本次分析的数值与原穿搭。重新生成会替换恢复基准。

生成后展开「问问音乐小人」，可查询风格概率、解释穿搭、调整八维特征或换一套。「怎么更像爵士」只给建议，「变成爵士」会套用知识库参考特征，实际预测以页面为准。也可输入「把能量调到 0.8」「速度调到 120 BPM」「恢复原样」或「打开换装工坊」。助手按本地规则响应，最多保留最近 20 轮对话，离开音乐小人页面或重新分析会清空。对话不会上传，也不会自动保存形象。

音乐换装支持不超过 32 MB、时长不超过 10 分钟的曲目。切歌会取消分析。网易云音源可能因跨域或站点安全策略无法读取，失败时保留当前穿搭。

草稿和最近方案只保存在组件内存中，离开工坊后清理。点击「保存形象」才会写入形象库，每个账号最多保存 50 个形象。形象库通过 `/api/avatar-studio` 按账号隔离，支持重命名、套用、设为当前和删除。当前形象不会自动替换站内头像。

## 技术栈

- 后端使用 Node.js、Express 5、SQLite（better-sqlite3）和 Redis。网站账号使用邮箱、密码和 Session，支持 TOTP 两步验证、一次性恢复码和邮件找回密码。
- 前端使用 TypeScript、React 19、React Router 和 Vite 7，三维场景与交互使用 Three.js、Motion 和 Radix Slider。
- 开发和 CI 使用 [Node.js 26.13.0](.node-version) 和 [pnpm 12.10.0](package.json)。统一用 pnpm 管理依赖。

## 快速开始

以下步骤适用于本机开发。先准备 Git、上述版本的 Node.js 和 pnpm，以及可在本机启动的 Redis。**开发和生产后端都需要 Redis**，启动时会检查连接和 `PING` 响应。

### 1. 获取项目与安装依赖

```bash
git clone --recurse-submodules https://github.com/kk0827-006X/open-music-club.git
cd open-music-club
pnpm install --frozen-lockfile
```

已有工作副本如未初始化子模块，在仓库根目录先执行 `git submodule update --init --recursive`，再安装依赖。

### 2. 配置本地环境

[环境变量模板](.env.example)默认使用生产模式。**首次运行前先配置根目录的 `.env`，再初始化管理员。** 以下命令适用于 macOS 和 Linux，已有配置时跳过复制。

```bash
if [ ! -e .env ]; then
  (umask 077 && cp .env.example .env)
fi
```

编辑本地 `.env`，将对应项调整为以下开发值，保留模板中的其他必要配置。

```dotenv
NODE_ENV=development
HOST=127.0.0.1
PORT=3000
PUBLIC_ORIGIN=http://127.0.0.1:5173
DEV_ALLOWED_ORIGINS=http://127.0.0.1:5173
REDIS_URL=redis://127.0.0.1:6379
DATABASE_PATH=./data/open-music-club.sqlite
NETEASE_AUTH_MODE=anonymous
MAIL_ENABLED=false
```

另外需要手动替换以下配置，切勿使用模板里的占位密码或密钥。

| 配置项 | 填写方式 |
| --- | --- |
| `ADMIN_EMAIL`、`ADMIN_PASSWORD` | 设置首次登录使用的管理员邮箱和独立强密码。初始化要求密码至少 8 位。 |
| `SESSION_SECRET` | 使用独立的随机值。 |
| `TOTP_ENCRYPTION_KEY` | 绑定认证器需要独立的 32 字节标准 Base64 密钥。请长期妥善保管。 |

在本机为每个密钥分别执行一次下列命令，结果只填入受保护的 `.env`。不要把密钥、密码或 Cookie 放入 Git、聊天、前端代码或浏览器存储。

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```

本地可先用初始化的管理员登录。要启用成员申请及激活，还需按[邮件配置说明](docs/application-activation.md)设置 `MAIL_ENABLED=true`，配置 SMTP、发件人和独立的 `APPLICATION_MAIL_ENCRYPTION_KEY`。缺少必要配置时，申请、审批、补发和激活接口返回 503。旧邮件中的 `/verify-email` 仅展示流程说明，现行申请无需单独验证邮箱。

### 3. 启动 Redis

如果本机还没有运行 Redis，可在单独的终端启动开发实例。已有实例时，确认 `REDIS_URL` 与其地址和认证配置匹配。

```bash
redis-server --bind 127.0.0.1 --port 6379 --save "" --appendonly no
```

使用上面的本机示例时，执行 `redis-cli -h 127.0.0.1 -p 6379 ping` 应返回 `PONG`。该示例关闭了磁盘持久化，仅用于本机临时开发。

### 4. 初始化管理员并启动

回到仓库根目录执行以下命令。

```bash
pnpm db:init
pnpm dev
```

打开 [本地前端](http://127.0.0.1:5173/)，使用刚才配置的管理员邮箱和密码登录。[API 健康检查](http://127.0.0.1:3000/health) 应返回 `{"status":"ok"}`。重复执行 `pnpm db:init` 会跳过已有管理员，不会重置其密码或提升普通用户权限。

Vite 开发服务监听 `0.0.0.0:5173`，将 `/api` 和 `/health` 代理到 `127.0.0.1:3000`。开发模式省略 `HOST` 时，后端也会监听所有网卡。请保留上述回环地址，仅在可信的本地环境运行开发服务，勿将开发端口开放到公网。

## 网易云账号配置

默认 `NETEASE_AUTH_MODE=anonymous` 仅使用游客权限。要让每位成员连接自己的网易云账号，在受保护的后端 `.env` 中启用扫码并重启服务。旧的 `phone` 模式已停用，升级前请将其改为 `qrcode` 或 `anonymous`，并移除旧手机号和密码配置。

### 个人扫码

```dotenv
NETEASE_AUTH_MODE=qrcode
NETEASE_SESSION_STORAGE=encrypted
NETEASE_SESSION_ENCRYPTION_KEY=替换为独立的32字节标准Base64密钥
```

使用快速开始中的生成命令单独生成密钥，切勿与 Session、TOTP 或邮件密钥共用。真实配置只供服务账号读取，例如文件权限设为 `600`。

1. 登录网站，在「设置 → 账号与安全 → 管理网易云账号」点击「扫码登录」。普通成员和管理员都只能管理自己的连接。
2. 使用网易云音乐 App 扫码确认。二维码最多保留 3 分钟，只能由发起扫码的网站会话查询，每 3 秒查询一次。关闭面板会停止轮询并尝试取消。
3. 同一网站账号跨设备共用连接，退出网站后保留。「扫码更换账号」或「退出网易云登录」会影响本人所有设备，不影响其他成员、网站登录或手机 App。

未连接时可用游客权限搜索和试听。登录过期时清除本人的失效凭据，使用游客身份重试一次。遇到验证或风控时不自动重试，后续请求使用游客权限，恢复个人权限需重新扫码。实际播放权限由网易云决定。公共盲盒曲库只用游客身份刷新，播放地址按当前成员获取。

### 凭据保存与升级

- 默认扫码存储为 `encrypted`。后端按网站用户 ID 将 Cookie 用 AES-256-GCM 加密保存到 SQLite 的 `user_netease_sessions`，重启可恢复。旧版 `netease_session` 里的共享密文保留但不再读取，每个人都需要首次扫码。密钥错误或密文损坏时仅使用游客权限，检查密钥或重新扫码即可。
- 课堂演示可改用 `NETEASE_SESSION_STORAGE=memory` 并留空密钥。**以此模式启动会清空所有个人加密登录记录**，新凭据仅保存在当前进程内，重启后需重扫。
- 不读取 `NETEASE_COOKIE`，不开放网易云密码登录、凭据导出或下载接口。第三方请求在独立工作线程执行，丢弃原始输出。达到硬超时后线程会终止并拒绝后续请求，需人工排查后重启服务。

## 项目目录

```text
open-music-club/
├── desktop/              Electron 桌面客户端及打包配置
├── frontend/             React 前端及静态资源
├── src/                  Express 后端、路由、服务与数据库
├── vendor/api-enhanced/  网易云接口子模块
├── tests/                单元、集成与浏览器测试
├── scripts/              工程检查和验收脚本
├── deploy/               反向代理配置示例
├── docs/                 开发、部署及功能文档
├── storage/              运行时媒体文件
└── data/                 默认 SQLite 数据目录
```

## 常用命令

| 命令 | 用途 |
| --- | --- |
| `pnpm dev` | 同时启动 API 和前端开发服务 |
| `pnpm dev:api` / `pnpm dev:web` | 单独启动后端或前端 |
| `pnpm db:init` / `pnpm start` | 初始化数据库或启动 Express 服务 |
| `pnpm lint` | 前端 ESLint、分层和文件行数检查 |
| `pnpm format` / `pnpm format:check` | 格式化或只检查仓库规定的跟踪文件 |
| `pnpm build:web` | TypeScript 检查与前端生产构建 |
| `pnpm test` | 业务、安全与工程约束的单元/集成测试 |
| `pnpm test:all` | 本地完整单元/集成测试，包含图形与动效 |
| `pnpm test:visual:unit` | 手动运行图形与动效单元测试 |
| `pnpm test:coverage` | 后端 `src/**` 覆盖率，行/函数/分支/语句门槛均为 80% |
| `pnpm test:e2e` | 独立服务上的业务浏览器流程，不加载真实 3D 场景 |
| `pnpm test:e2e:visual` | 手动运行视觉、3D、入场及动效浏览器测试，不进入 CI |
| `pnpm verify:baseline` | 构建、业务单元/集成测试及覆盖率、业务浏览器验收 |

## 测试与 CI

### 本地验收

首次运行浏览器测试前，先完成子模块初始化和依赖安装，再安装 Playwright 使用的 Chromium。Linux 首次安装时可在 `install` 后加上 `--with-deps`。

```bash
pnpm exec playwright install --only-shell chromium
pnpm lint
pnpm verify:baseline
```

`pnpm verify:baseline` 依次执行 `build:web`、`test:coverage` 和 `test:e2e`，遇到失败立即停止并返回非零状态。覆盖率步骤已经执行全部业务单元和集成测试，统计范围仅为后端 `src/**`。单独运行业务或视觉浏览器测试前，先执行 `pnpm build:web` 更新 `frontend/dist`。不要在重建 `node_modules` 时同时构建或测试。

| 测试组 | 约定 |
| --- | --- |
| 业务浏览器测试 | 普通 `*.spec.js` 统一使用 `./business-test` 夹具，仅替换图形场景模块。保留页面交互、音频、权限和数据断言。**禁止主动调用 `page.screenshot()`**，失败时 Playwright 自动截图。 |
| 视觉浏览器测试 | 将界面截图、样式、真实三维场景、入场镜头和动效断言放在 `*.visual.spec.js`，手动运行 `pnpm test:e2e:visual`。 |
| 单元和集成测试 | 新增用例默认进入业务检查。纯图形测试在 [测试分组](tests/helpers/test-suites.cjs)中显式登记，手动运行 `pnpm test:visual:unit`。 |

浏览器测试使用独立回环服务，默认基础端口为 `4317`，不会复用占用该端口的开发服务器。端口冲突时可选用空闲端口，例如 `OMC_E2E_PORT=4387 pnpm test:e2e`。该变量只改变测试基础端口。业务流程另需 `4327`、`4328`、`4330–4337`、`4344`、`4346`、`4347`，视觉流程还使用 `4349` 和 `4352`。

测试使用临时 SQLite、独立 Session、隔离的上传目录和测试邮箱产物。网易云上游和音频使用固定响应及合成资源，无需连接真实账号、Redis 或 SMTP。CI 通过不能证明真实三维效果、会员歌曲权限、邮件送达或公网部署正常。

### GitHub Actions

[业务合并检查](.github/workflows/acceptance.yml)在 PR、推送到 `main` 和手动触发时运行。单独推送功能分支不会重复触发整套检查。工作流使用 Ubuntu 24.04、项目指定的 Node.js 和 pnpm 版本，仓库权限为只读，不执行部署。

`business` 递归检出子模块、安装锁文件依赖和 Chromium，依次执行 `pnpm lint`、依赖安全审计和 `pnpm verify:baseline`。本地复核安全审计时使用同一命令。

```bash
pnpm audit --registry=https://registry.npmjs.org --audit-level=high --json
```

高危及以上漏洞会阻断检查。工作流不使用漏洞忽略列表或 `continue-on-error`。`merge-gate` 仅在 `business` 成功时放行。若要强制通过 PR 合并并要求 `merge-gate` 成功，需在 GitHub 分支保护或 Ruleset 中单独配置。直接推送 `main` 时，CI 在推送后运行。

失败时先查看 `artifacts/baseline/summary.json` 和对应步骤日志。业务浏览器报告与失败诊断位于 `artifacts/e2e/`，手动视觉结果位于 `artifacts/visual/`。CI 将指定的业务验收结果、安全审计报告和覆盖率产物保留 14 天，不上传测试邮箱、数据库、Session、`.env` 或真实上传文件。

## 部署与安全

- 生产环境使用 `NODE_ENV=production`。先用 `pnpm build:web` 构建前端，再由 Web 服务器提供 `frontend/dist/`，为前端路由配置 `index.html` 回退。`pnpm start` 只启动 Express API。将 `/api/*` 和 `/health` 转发到后端，避免 API 错误被替换成前端页面。
- 公网只提供 HTTPS，HTTP 仅用于跳转。配置正式站点的 `PUBLIC_ORIGIN`，按实际代理层数设置 `TRUST_PROXY_HOPS`。Node 仅监听回环地址或受保护网络，单机生产 Redis 使用回环地址。不要直接暴露数据库、Session Store、`storage/` 或内部服务端口。
- 生产 Session Cookie 启用 Secure、HttpOnly 和合适的 SameSite 策略。保留 CSRF、同源 CORS、分级限流、安全响应头、上传校验与失败清理，错误响应及日志须脱敏。
- 管理员在公网开放前必须启用 [TOTP 两步验证](docs/security/two-factor.md)，妥善保存恢复码。上线前需单独验证邮件激活、密码找回、反向代理和 Redis 连接。

## 文档

| 用途 | 文档 | 主要内容 |
| --- | --- | --- |
| 启动项目 | [快速开始](#快速开始) · [网易云账号配置](#网易云账号配置) | 本地环境、管理员初始化、服务启动与音乐账号连接 |
| 了解项目进度 | [技术路线图](open-music-club-technical-roadmap.md) | 已实现能力、待验收事项和后续计划 |
| 从界面查源码 | [前端界面清单](docs/前端界面清单.md) | 按模块查找界面入口、主要组件和共用文件 |
| 理解前端结构 | [前端架构与开发指南](docs/frontend-architecture.md) | 目录职责、依赖方向、组件生命周期与交互约束 |
| 开发与协作 | [代码与协作规范](docs/coding-standards.md) · [Agent 协作规则](AGENTS.md) | 代码规范、任务分工、验收要求与 Git 工作流 |
| 运行检查 | [常用命令](#常用命令) · [测试与 CI](#测试与-ci) | 本地测试、持续集成和失败排查 |
| 成员申请 | [申请审核与自动激活](docs/application-activation.md) | 申请、审核、激活邮件配置与接口 |
| 账号安全 | [两步验证与密码恢复](docs/security/two-factor.md) | 认证器绑定、恢复码、密码找回与管理员权限 |
| 音乐足迹 | [音乐足迹功能说明](docs/music-footprint-integration.md) | 听歌记录、回忆卡片、分享权限与接口 |
| 乐笺邮局 | [邮局模块说明](docs/post-office.md) | 信件与明信片、数据模型、前端结构和测试 |
| 部署服务 | [部署与安全](#部署与安全) · [分区部署测试方案](docs/deployment-test-plan.md) | 生产部署要求，以及海外 Nginx、国内 Express 与 WireGuard 的规划方案 |
| 追踪变更 | [更新日志](CHANGELOG.md) · [修改记录](docs/修改记录.md) | 按版本查看主要变化，按日期查找修复和验收记录 |
| 核对授权 | [授权与致谢](#开源协议与基础开源项目) · [项目许可证](LICENSE) | 自有代码授权范围与第三方来源 |
| 查阅组件许可 | [React Bits 来源](frontend/src/shared/react/react-bits/README.md)及[许可证](frontend/src/shared/react/react-bits/LICENSE.md) · [Rhine 档案墙许可证](frontend/src/rhine/LICENSE) · [入场动效许可证](frontend/src/rhine-motion/LICENSE) | 移植组件、三维档案墙与动效各自适用的条款 |

## 开源协议与基础开源项目

Open Music Club 自有代码采用 [MIT License](LICENSE)。以下子模块、组件和参考素材按各自来源及适用条款处理。根协议适用于项目有权授权的自有代码。

| 项目 | 本仓库中的用途与授权边界 |
| --- | --- |
| [NeteaseCloudMusicApiEnhanced](https://github.com/NeteaseCloudMusicApiEnhanced/api-enhanced) / Binaryify | `vendor/api-enhanced/` 通过 [`.gitmodules`](.gitmodules) 指向[项目使用的子模块 Fork](https://github.com/kk0827-006X/api-enhanced.git)。子模块固定提交的 `package.json` 和 `LICENSE` 标明 MIT，许可保留 Binaryify 的版权声明。 |
| [React Bits](https://github.com/DavidHDev/react-bits/tree/1eeb6f105c68b964289d85dabbe84a1d551f3797/src/ts-default/Components/LineSidebar) | `frontend/src/shared/react/react-bits/` 及[来源说明](frontend/src/shared/react/react-bits/README.md)所列的关联移植文件适用 [MIT + Commons Clause License Condition v1.0](frontend/src/shared/react/react-bits/LICENSE.md)，Copyright (c) 2026 David Haz。组件可以作为网站或应用的组成部分使用。组件本身不得单独转售、再许可或独立再分发，包括以组件包或移植版的形式分发。这部分不包含在本项目的纯 MIT 授权范围内。 |
| [音乐指纹库](https://github.com/jy111-ctrl/zyr-open-music-club/tree/17caadf9af51a6b5103752a461008b0f8e1ec5a2/音乐指纹库) | 适配频谱峰值、指纹与旋律匹配算法及两首歌的特征数据。当前仓库未记录该来源的许可证。 |
| [音乐小人模型](https://github.com/jy111-ctrl/zyr-open-music-club/tree/7abdf3276b264e140c514d17cd4c0f90b45450cc/音乐小人模型) | 适配音频特征提取、分类模型、知识库、权重和搭配生成规则。当前仓库未记录该来源的许可证。 |
| [jy111-ctrl/zyr-open-music-club](https://github.com/jy111-ctrl/zyr-open-music-club/blob/17caadf9af51a6b5103752a461008b0f8e1ec5a2/studio/app.js) | 像素小人工坊参考 `17caadf9af51a6b5103752a461008b0f8e1ec5a2` 的 `studio/app.js` 中的静态像素图案、色板及同版本 `studio/views.js` 的预设。交互和 SVG 渲染按本站架构实现。当前仓库未记录该来源的许可证。 |
| `cxbcrj/open-music-club-wqh` | 音乐足迹接入来源为 `8145f62c8671521ba617a4eb3af73825588e2aa8` 根目录的 `music footprint` 接入包，回忆卡片另参考 `music footprint3` 的视觉设计。当前仓库记录了来源标识、版本及接入范围，未附上游链接或许可证。 [足迹接入说明](docs/music-footprint-integration.md) · [修改记录](docs/修改记录.md) |
| Rhine 档案墙与入场动效 | 保留原有场景、模型、选取交互和入场轨迹；两个目录各自的 [Rhine 许可证](frontend/src/rhine/LICENSE)及[动效许可证](frontend/src/rhine-motion/LICENSE)均载有 Copyright (c) 2026 LBEILC 和 MIT 条款。[前端架构说明](docs/frontend-architecture.md) |
| [Aceternity UI](https://ui.aceternity.com/registry/draggable-card-demo-2.json) | 歌单拖拽卡片和导航搜索输入分别参考 `draggable-card-demo-2` 和 `gooey-input-demo`，本站适配源码在 `frontend/src/shared/react/aceternity/`。仓库记录了注册源和改造范围，未随附对应上游许可证。 [前端架构说明](docs/frontend-architecture.md) · [注册配置](components.json) |

核心依赖包括 MIT 许可的 Express、better-sqlite3、bcrypt、Redis 客户端、otplib、React、React Router、Vite、Three.js、Radix Slider、Motion、Liquid Glass React 和 music-metadata，以及 Apache-2.0 许可的 TypeScript 与 Playwright。包名和版本范围见[根清单](package.json)和[前端清单](frontend/package.json)，具体分发条款以实际依赖版本随附的许可证为准。
