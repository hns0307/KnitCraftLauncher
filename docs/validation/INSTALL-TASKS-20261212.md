# 安装、首屏与整合包重试验证

2026-12-12，标准版。以下计时是单次受控测量，完整 Windows 任务中心检查见 [PR #45](https://github.com/hns0307/KnitCraftLauncher/pull/45)。

## 1,000 条任务的首屏

[定向用例](../../tests/installer-task-page.test.ts)使用实际 SQLite worker、安装服务、IPC 适配器和 preload 查询入口，首屏上限 100，保持 3,000 ms 的请求期限。后续继续翻页核对身份、顺序、状态过滤和边界。用 `pnpm test` 重跑并搜索 `tasks:list` 诊断。

| 系统与 Node.js | 首屏 | 实例索引读取 | 任务批次 | 单任务读取 |
| --- | ---: | ---: | ---: | ---: |
| [Windows x64 24.23.0](https://github.com/hns0307/KnitCraftLauncher/actions/runs/48923856576/job/150469409177) | 52.2 ms | 1 | 1 | 0 |
| Linux x64 24.22.3 | 194.9 ms | 1 | 1 | 0 |

同一提交 `37c0222` 的 Windows 工程检查 1,081 项通过、3 项跳过。Linux 的 `pnpm check` 861 项通过、223 项按平台或专用 worker 条件跳过。首次 Windows 运行时检查在精简版页面脚本中断。调整控件等待逻辑后，[最终 Windows 运行时检查](https://github.com/hns0307/KnitCraftLauncher/actions/runs/48924406884/job/150471254295)通过。

## 恢复与玩家操作

- [原版安装与取消](../../tests/installer.test.ts)在真实文件写入前后分别触发任务 IPC。取消获准后无就绪清单，同名新请求可安装。进入提交后取消收到 `CANCEL_TOO_LATE`，重开时三处记录一致。
- [预约恢复](../../tests/installer-recovery.test.ts)在 SQLite 写入后丢弃回执，覆盖重复请求、连续重开、证据不足和修订冲突。100 个无变化实例重开不增加索引操作，实际变化合并为一次索引写入。
- [首次安装界面](../../tests/runtime/first-run-ui.tsx)和[状态测试](../../tests/launcher-state.test.ts)覆盖自动切到新实例、保留手选、失效选择提示及不同列表顺序。
- [网站中心](../../tests/web-extensions.test.ts)使用仓库样本验证下载记录、重复导入与插件限制。[Electron 界面](../../tests/runtime/web-pack-retry-ui.tsx)通过 `node scripts/renderer-fixture.mjs web-pack-retry` 复测。Windows 安装用例用现场生成的 Fabric 整合包、隔离配置和受控传输，核对取消、同名重试、原任务保留和离线启动前检查。真实 Minecraft 启动、游戏内文件生效仍待[实机验收](https://github.com/hns0307/KnitCraftLauncher/issues/26)。
