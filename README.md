# KnitCraftLauncher

KnitCraftLauncher 是 Minecraft Java 版桌面启动器，提供游戏下载、安装、启动和隔离实例管理。OUCL 社团版在主版的能力上增加社团插件。

## 下载与首次启动

1. [下载标准版 0.5.0（Windows x64 便携版）](https://github.com/hns0307/KnitCraftLauncher/releases/download/v0.5.0/KnitCraftLauncher-0.5.0.exe)。[发行说明与 SHA-256 校验文件](https://github.com/hns0307/KnitCraftLauncher/releases/tag/v0.5.0)。把 EXE 放到一个有写入权限的独立文件夹，然后双击打开。不需要从源码构建。
2. 首次启动时请保持联网。启动器会下载并校验 Electron 运行时。EXE 同级的 `KnitCraftLauncher.runtime/` 保存运行文件和启动器资料，`KnitCraftLauncher.games/` 是默认游戏目录。
3. 在首页按引导创建或选择离线档案，然后打开 **下载 → Minecraft**。首次可选已实测的原版 **1.20.1**。在 **安装确认** 中填写实例名称并点击 **确认安装**，可在任务中心查看进度。
4. 回到首页，选中刚安装的实例，点击 **启动游戏**。缺少兼容的 Java 时，启动器会按需下载。离线档案适用于单机和允许离线模式的服务器。

## 功能与使用条件

- **游戏与资源**支持原版及可用的 Fabric、Quilt 组合。Forge 支持 Minecraft 1.20.1，NeoForge 支持 1.21.1。可从 Modrinth 下载 Mod、资源包和光影包到资源库。
- **网站中心**可浏览公开 HTTPS 网站，并将受支持的 Modrinth v1 整合包（`.mrpack`）导入为独立实例。
- **账号与皮肤**支持兼容的 HTTPS 皮肤站。Microsoft 登录需要通过 `OUCL_MICROSOFT_CLIENT_ID` 配置获准访问 Minecraft Java 游戏服务的公共客户端 ID。
- **联机中心**需先导入项目指定的 EasyTier Windows x64 发行包。跨网络时，房主和来宾需配置同一获准的私有 EasyTier 节点。

在 **工具箱** 可打开各功能中心。 [配置步骤和实测范围](docs/FEATURE_CENTERS.md)

## 从源码运行

在 Windows x64 上准备 Git 和 Node.js（`>=24.21.0 <25`）。以下 PowerShell 命令按项目声明安装固定版本的 pnpm、项目依赖和 Electron。 [版本要求](package.json)

```powershell
git clone https://github.com/hns0307/KnitCraftLauncher.git
Set-Location KnitCraftLauncher
npm install --global (node -p "require('./package.json').packageManager")
pnpm install --frozen-lockfile
pnpm exec install-electron
pnpm build
pnpm start
```

`pnpm check` 依次执行类型检查、Lint、测试和构建。在配有 Windows PowerShell 和 .NET Framework C# 编译器的 Windows x64 上，运行 `pnpm package:exe` 可生成 `release/KnitCraftLauncher-<版本>.exe`。

## 构建 OUCL 社团版

主版已包含加载器、资源、账号、皮肤、网站和联机等通用插件。初始化 OUCL 子模块后，选择校园版即可追加论坛、社团首页与工作台、签名整合包分发。校园版与主版共用业务和存储契约。 [OUCL 插件仓库](https://github.com/hns0307/OUCL)

```powershell
git submodule update --init .oucl-plugins
$env:OUCL_EDITION = 'campus'
pnpm typecheck
pnpm package:exe
Remove-Item Env:OUCL_EDITION
```

`release/OUCL-<版本>.exe` 可在旧 OUCL 的目录里运行，继续使用 `OUCL.runtime/profile`、`OUCL.games` 和已登记的自选游戏根。主版的便携数据位于各自的同级目录。

## 贡献与问题反馈

- 贡献前请查看当前任务安排和仓库规范。 [任务计划](OUCL-Codex/docs/TASK_PLAN.md) · [协作规则](AGENTS.md) · [决策记录](OUCL-Codex/docs/DECISIONS.md) · [开发流程](OUCL-Codex/docs/DEVELOPMENT.md)
- 查阅仓库结构及验证记录。 [项目目录](docs/PROJECT_LAYOUT.md) · [工程契约](docs/contracts/) · [历史验收](docs/acceptance/README.md)
- 反馈问题时请附上发行版名称、版本、Windows 版本和复现步骤。 [GitHub Issues](https://github.com/hns0307/KnitCraftLauncher/issues)

- 原 OUCL 启动器的 Issue 与 PR 可按原编号查阅。 [历史记录](docs/github-history/README.md)
