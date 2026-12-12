# 标准版 0.5.0 加载器离线验证

2026-12-12 在 Linux x64 上使用 Node.js 24.22.3、pnpm 12.3.4、Electron 45.0.0。实际运行了标准版主进程、预加载脚本和界面。上游响应、安装包、工具清单和存档由夹具生成。四组游戏运行状态均保留 `unverified`。

[官方元数据核对](OFFICIAL-METADATA.md)单独记录线上版本和摘要。离线夹具为测试参考版本优先级将 Fabric 0.16.14 标为稳定，当前官方目录的默认选择为 0.20.1。

## 插件开关和安装入口

| 插件 | Minecraft | 加载器 | 模拟元数据要求 | 逐一停用和重新启用 |
| --- | --- | --- | --- | --- |
| `oucl.fabric` | 1.20.1 | 0.16.14 | Java 17 | 通过 |
| `oucl.quilt` | 1.20.1 | 0.29.2 | Java 17 | 通过 |
| `oucl.forge` | 1.20.1 | 47.4.28 | Java 17 | 通过 |
| `oucl.neoforge` | 1.21.1 | 21.1.265 | Java 21 | 通过 |

[Electron 离线脚本](../../../scripts/electron-loader-local-smoke.cjs)在无活动安装的独立配置中选中目标，再点击内置插件设置中的停用按钮。每轮都比较完整握手列表，确认只撤销对应的 `loaders.<名称>.v1`。原选项变为不可用，版本选择清空，版本查询和创建均返回 `UNAVAILABLE`，其他三个目录仍返回目标版本，原版显示可安装。重新启用后恢复完整能力集和候选项。

Forge 搭配 1.21.1、NeoForge 搭配 1.20.1 时，表单提示不支持，目录查询与创建均返回 `VERSION_UNSUPPORTED`。声明 Java 25 的 26.1 在确认前被拦截。脚本还验证了较晚返回的 Fabric 响应不会改写 Quilt 的选择，切换 Minecraft 后不沿用旧版本。本轮 Electron 没有登记游戏根、受理安装或连接外部服务器。详见[独立报告](smoke.json)。

## 安装事务和处理器取消

[六项服务测试](../../../tests/loader-transaction.test.ts)使用真实存储 worker、SQLite、任务控制接口、下载协调器和[本地生成的制品](../../../tests/fixtures/loader-installation.ts)。六项均通过。

- Fabric 与 Quilt 分别在加载器 JAR 传输时取消。复用旧请求返回原任务，新请求可同名重试并再次进入传输。再次取消后两条记录都可从任务中心接口查询。Windows 上重试至就绪由[安装器测试](../../../tests/installer.test.ts)另行覆盖。
- Forge 与 NeoForge 分别在模拟元数据要求 Java 25 时返回 `JAVA_INCOMPATIBLE`。存储中没有新增任务或实例。
- 两个处理器家族都实际校验并解压了本地生成的安装包，读取工具清单并生成受限处理器计划。测试替代了 Java 探测和启动命令，用真实、限时的 Node 子进程代表第一步工具。观测顺序为子进程已启动、任务写入 `cancelling`、收到子进程 `close`、任务写入 `cancelled`。
- 四组取消后实例均无法准备启动，另一就绪实例的记录、索引、任务和测试存档内容保持原样。

首次扩展回归时，旧回执测试将 POSIX 路径提交给 Windows 登记校验，得到 `INVALID_RECORD`。合入 [#40](https://github.com/hns0307/KnitCraftLauncher/issues/40) 的测试路径适配及安装恢复改动后，加载器、安装器元数据和处理器相关的 76 项定向测试全部通过。本次 Linux 运行未覆盖 Windows 游戏目录投影。

## 复现

安装锁定依赖并执行 `pnpm exec install-electron`。使用标准版默认配置运行 `pnpm check`，再运行 `node scripts/loader-local-smoke.mjs`。独立运行默认写入 `release/smoke/standard/loaders/`。标准版设置 `OUCL_SMOKE_OFFLINE=1` 后运行 `pnpm smoke` 也会执行这项检查。指定 `OUCL_SMOKE_REPORT_DIRECTORY` 时，报告和截图放在该目录下的 `loaders/`，保留原有桌面冒烟结果。

## 待实机验证

- [#23](https://github.com/hns0307/KnitCraftLauncher/issues/23) 还需在当前 Windows 标准版用可信目录和 Java 17 分别安装 Fabric、Quilt，记录实际来源、版本、安装终态、获准测试 Mod 及版本、进世界加载证据和正常退出结果。
- [#24](https://github.com/hns0307/KnitCraftLauncher/issues/24) 还需分别使用 Java 17 和 21 执行真实 Forge、NeoForge 处理器，记录上游元数据、各步退出与产物校验、实例就绪、测试 Mod 加载和游戏退出结果。受控子进程取消只验证生命周期。
