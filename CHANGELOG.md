# Open Music Club 更新日志

本页按版本倒序记录功能和体验变化。开发与验收细节见[修改记录](docs/修改记录.md)。

2026-12-19 根据主线历史补录了 v0.1.0 至 v0.11.0。下列日期为各阶段的里程碑提交日期，正式发布日期未核实。

提交数包含合并提交。首版从项目首次提交算起，后续各版只统计相对上一版新增的提交。点击提交编号可查看里程碑，点击提交次数可比较相邻版本。

## v0.11.0 · 音频实验室与音乐小人

2026-12-15 · [`3c1fe85`](https://github.com/kk0827-006X/open-music-club/commit/3c1fe85e2530b8e2b9521c476f05173a961f8ba1) · [13 次提交](https://github.com/kk0827-006X/open-music-club/compare/c39cd66da08d8de76d066df66d2ccafeb8197c23...3c1fe85e2530b8e2b9521c476f05173a961f8ba1)

- 音频实验室可查看实时频谱和瀑布图，生成并导出声纹档案。
- 听歌识曲支持音频文件和麦克风录音。本版指纹库仅收录《起风了》和《开始懂了》。
- 像素工坊可根据当前歌曲生成音乐小人穿搭，展示八维音乐特征和风格概率。用户可调节特征、通过本地对话助手换装，或恢复原始方案。
- 移动端分阶段加载三维音乐库，增加模型缓存和弱网重试，性能受限时可切换到二维列表。

## v0.10.0 · 音乐发现与盲盒探索

2026-12-12 · [`c39cd66`](https://github.com/kk0827-006X/open-music-club/commit/c39cd66da08d8de76d066df66d2ccafeb8197c23) · [19 次提交](https://github.com/kk0827-006X/open-music-club/compare/af10ae3cabf2ff1428d14b66e29ca339b84426f9...c39cd66da08d8de76d066df66d2ccafeb8197c23)

- 新增发现页，可按曲风浏览歌曲和三维推荐合辑，直接播放或加入队列。
- 通过三维唱片抽取机逐首揭晓音乐盲盒。可收藏喜欢的歌曲，也可侧滑显示删除按钮或用键盘取消收藏。
- 展开播放器支持按播放进度显示弹幕。
- 新增独立产品介绍页，配有交互动效和实时立体声波形。

## v0.9.0 · 乐笺邮局与音乐社交

2026-12-11 · [`af10ae3`](https://github.com/kk0827-006X/open-music-club/commit/af10ae3cabf2ff1428d14b66e29ca339b84426f9) · [25 次提交](https://github.com/kk0827-006X/open-music-club/compare/422a7553b6d8b050f547ace8af07aee38361f95a...af10ae3cabf2ff1428d14b66e29ca339b84426f9)

- 在音乐足迹中加入乐笺邮局，可搜索歌曲、制作音乐明信片并寄给站内好友。
- 将笔友往来绘制成航线，在可旋转、缩放的三维地球上查看。
- 制作回忆卡片时可一次选中当天的听歌记录并预览卡面。已保存的卡片可在画廊中展开查看。

## v0.8.0 · 好友系统与实时一起听

2026-12-04 · [`422a755`](https://github.com/kk0827-006X/open-music-club/commit/422a7553b6d8b050f547ace8af07aee38361f95a) · [28 次提交](https://github.com/kk0827-006X/open-music-club/compare/b769b2e7c20408e62318f7f5118ca291b6b328e3...422a7553b6d8b050f547ace8af07aee38361f95a)

- 新增好友申请、好友列表和「一起听」房间。成员可通过邀请链接加入，跟随房主同步播放，离开后恢复个人队列。
- 重新登录时显示上次播放的歌曲并保持暂停。底部播放器可设为常驻，浏览器可记住网易云播放音质。
- 三维专辑墙加入个人专辑和画质选项，工作区支持键盘导航。
- 支持编辑昵称和永久注销账号，注销后保留已上传的音乐。

## v0.7.0 · 音乐记忆与像素工坊

2026-11-17 · [`b769b2e`](https://github.com/kk0827-006X/open-music-club/commit/b769b2e7c20408e62318f7f5118ca291b6b328e3) · [10 次提交](https://github.com/kk0827-006X/open-music-club/compare/f26166dcbf0ee98eeec4cc46ea80ccc485d7c18d...b769b2e7c20408e62318f7f5118ca291b6b328e3)

- 更新音乐足迹时光轴、听歌里程和足迹广场，支持选择并保存回忆卡片样式。
- 在用户页接入像素工坊，可试穿预设、调整角色部件和配色，并保存或套用个人形象。
- 将日常业务测试与视觉验收分开执行，改善播放器的键盘焦点管理。

## v0.6.0 · 沉浸式体验与工程优化

2026-11-13 · [`f26166d`](https://github.com/kk0827-006X/open-music-club/commit/f26166dcbf0ee98eeec4cc46ea80ccc485d7c18d) · [31 次提交](https://github.com/kk0827-006X/open-music-club/compare/ffb8f2cf97469e8ef841edd9e10be760d883544e...f26166dcbf0ee98eeec4cc46ea80ccc485d7c18d)

- 将搜索整合到主界面，重新设计歌单和展开播放器。三维专辑墙可随音乐频谱变化。
- 音乐库、上传、用户和足迹页面支持独立网址与浏览器前进、后退。切页时保留播放队列。
- 支持在设置中修改密码或通过邮件找回密码，已启用 2FA 的账号仍需完成验证。
- 拆分播放器、用户页、工作区和三维场景模块，增加代码格式与前端分层检查。

## v0.5.0 · 成员申请与自动激活

2026-10-28 · [`ffb8f2c`](https://github.com/kk0827-006X/open-music-club/commit/ffb8f2cf97469e8ef841edd9e10be760d883544e) · [8 次提交](https://github.com/kk0827-006X/open-music-club/compare/cc4cae45d7016087241ef4d217c2a4a0adc7b1ec...ffb8f2cf97469e8ef841edd9e10be760d883544e)

- 申请人提交邮箱、昵称和理由后直接进入待审核列表。管理员通过审核后，系统发送一次性激活链接。
- 申请人在 24 小时内通过链接自行设置密码，完成后才创建账号。链接过期或丢失时可以申请补发。
- 管理员可按状态筛选申请、查看邮件投递进度并重发激活邮件。

## v0.4.0 · React 重构与音乐足迹

2026-10-23 · [`cc4cae4`](https://github.com/kk0827-006X/open-music-club/commit/cc4cae45d7016087241ef4d217c2a4a0adc7b1ec) · [29 次提交](https://github.com/kk0827-006X/open-music-club/compare/2d7542e1aae33be4905588f98e449ec7bad982bb...cc4cae45d7016087241ef4d217c2a4a0adc7b1ec)

- 新增音乐足迹，可回顾听歌记录和里程。页面切换时沿用同一个播放器。
- 支持浅色、深色和跟随系统三种主题设置。
- 将前端从原生 DOM 迁移到 React 19，保留 Three.js 专辑墙，修复页面切换时的闪屏。

## v0.3.0 · 个人中心与账号安全

2026-10-10 · [`2d7542e`](https://github.com/kk0827-006X/open-music-club/commit/2d7542e1aae33be4905588f98e449ec7bad982bb) · [15 次提交](https://github.com/kk0827-006X/open-music-club/compare/650c94865b562e165197deaa5e1851fdb89e8958...2d7542e1aae33be4905588f98e449ec7bad982bb)

- 新增用户中心和设置页，保存个人资料与登录状态。
- 按账号保存播放队列及顺序，重新登录后仍可查看。队列按歌曲来源和编号区分曲目。
- 站内账号支持认证器应用的 TOTP 双因素认证（2FA）和一次性恢复码。

## v0.2.0 · 三维音乐库与核心播放

2026-09-29 · [`650c948`](https://github.com/kk0827-006X/open-music-club/commit/650c94865b562e165197deaa5e1851fdb89e8958) · [13 次提交](https://github.com/kk0827-006X/open-music-club/compare/1cad3ad6687adcc554c38a9f239d06889fb49272...650c94865b562e165197deaa5e1851fdb89e8958)

- 新增登录页面和 Three.js 三维专辑墙，可以浏览专辑、搜索歌曲并开始播放。
- 底部播放器支持展开歌词画面，网易云歌曲有时间轴歌词时可随播放进度滚动。
- 上传前可从音频文件标签读取歌名、歌手、专辑和内嵌封面。

## v0.1.0 · 基础服务与安全架构

2026-09-21 · [`1cad3ad`](https://github.com/kk0827-006X/open-music-club/commit/1cad3ad6687adcc554c38a9f239d06889fb49272) · 12 次提交

- 建立站内账号登录、会话管理、访问申请和管理员审核流程，站内身份与网易云账号分开管理。
- 通过白名单开放网易云音乐接口。本地音乐使用独立的上传、查询、播放和下载接口。
- 增加上传校验、请求限流和反向代理配置，限制音乐文件的直接访问。
