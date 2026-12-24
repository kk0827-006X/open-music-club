# Open Music Club 桌面客户端

Open Music Club 桌面端采用 Electron 薄壳架构，默认直连正式站点 `https://webkk.xyz`，保持与网页端一致的安全策略（HTTPS、`__Host-` Session Cookie、同源 CORS、CSRF 与 TOTP 两步验证）。

## 核对安装包

在[桌面版发布页](https://github.com/kk0827-006X/open-music-club/releases/tag/desktop-v0.11.0)下载适合本机的安装包和 `SHA256SUMS.txt`。在下载目录执行对应命令，将结果与校验文件中同名文件的 SHA-256 值逐位比较，字母不区分大小写。

Windows x64（PowerShell）

```powershell
Get-FileHash .\Open-Music-Club-Setup-0.11.0-x64.exe -Algorithm SHA256
```

macOS（Apple 芯片）

```bash
shasum -a 256 Open-Music-Club-0.11.0-arm64.dmg
```

校验值不同请勿运行。Windows 版未签名，Mac 版仅本地签名且未经 Apple 公证，系统可能阻止打开。校验值只能用来确认文件与发布页一致。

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
pnpm install --frozen-lockfile
```

- 启动并连接正式站点（`https://webkk.xyz`）：`pnpm start`
- 本地开发联调（连接本机 Vite `http://127.0.0.1:5173`）：`pnpm dev:local`
- 运行桌面端逻辑单元测试：`pnpm test`
- 在 macOS 上打包 `.dmg`：`pnpm build:mac`（产物输出至 `desktop/dist/`）
- 在 Windows 上打包 `.exe`（NSIS 安装包）：`pnpm build:win`（产物输出至 `desktop/dist/`）

[Windows 验收工作流](../.github/workflows/desktop-windows.yml)使用独立的桌面锁文件，执行安全审计和单元测试，安装生成的 x64 安装包，检查版本、架构、断网重连和卸载。启动测试仅连接本机临时服务，无需真实账号。
