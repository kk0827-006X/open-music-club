# Open Music Club 桌面客户端

Open Music Club 桌面端采用 Electron 薄壳架构，默认直连正式站点 `https://webkk.xyz`，保持与网页端一致的安全策略（HTTPS、`__Host-` Session Cookie、同源 CORS、CSRF 与 TOTP 两步验证）。

## 首版已包含能力

- **独立桌面窗口**：单实例防多开、自动记忆窗口大小与位置、离线/断网本地重试页；外链自动使用系统默认浏览器打开。
- **系统托盘后台听歌**：关闭窗口时隐藏到系统托盘并禁用后台降频，保持音乐连播与「一起听」不断线；点击托盘/Dock 随时唤回。
- **媒体快捷键**：
  - 键盘硬件媒体键与蓝牙耳机按键：通过浏览器标准 `Media Session` 联动（同步歌曲信息与播放状态，跟随「一起听」房客态约束）。
  - 全局组合快捷键（后台隐藏到托盘同样生效）：
    - 播放 / 暂停：`Cmd+Shift+Space`（macOS）/ `Ctrl+Shift+Space`（Windows）
    - 上一首：`Cmd+Shift+Left` / `Ctrl+Shift+Left`
    - 下一首：`Cmd+Shift+Right` / `Ctrl+Shift+Right`
- **麦克风权限适配**：仅对目标站点同源放行音频麦克风权限（用于「音频实验室 → 听歌识曲」与语音弹幕），默认拒绝摄像头与其他未授权设备权限；macOS 打包已内置 `NSMicrophoneUsageDescription`。

## 常用命令（在 `desktop/` 目录执行）

```bash
cd desktop
pnpm install
```

- 启动并连接正式站点（`https://webkk.xyz`）：`pnpm start`
- 本地开发联调（连接本机 Vite `http://127.0.0.1:5173`）：`pnpm dev:local`
- 运行桌面端逻辑单元测试：`pnpm test`
- 在 macOS 上打包 `.dmg`：`pnpm build:mac`（产物输出至 `desktop/dist/`）
- 在 Windows 上打包 `.exe`（NSIS 安装包）：`pnpm build:win`（产物输出至 `desktop/dist/`）

> 提示：未配置付费代码签名证书时，首次打开未签名安装包可能会看到系统“未知开发者”提醒（macOS 右键点击「打开」，Windows 点击「更多信息 → 仍要运行」即可）。
