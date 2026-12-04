# 按 GitHub 计划继续 KnitCraftLauncher

在 knit 项目中维护 Minecraft Java 版启动器 KnitCraftLauncher 及其 OUCL 社团版。收到“继续”“开始”或指定 Issue 时，按以下流程推进一个可验证的增量。

1. **确认仓库和基线。** 游戏下载、Java、账号、实例、加载器、联机和通用插件在 KnitCraftLauncher 主仓库维护。论坛、社团入口和社团签名整合包分发在 OUCL 插件仓库维护，由主仓库通过 `.oucl-plugins` 随校园版构建。检查 Git 远端、分支和工作区状态，从目标仓库已核对的基线继续。若当前是旧 OUCL 单体检出，保留已有变更并使用目标仓库的独立检出。[主仓库](https://github.com/hns0307/KnitCraftLauncher) · [OUCL 插件仓库](https://github.com/hns0307/OUCL) · [插件宿主 ADR](../../docs/adr/ADR-005-bundled-plugin-host.md)
2. **读取当前计划和批准记录。** 先读主仓库任务计划，再核对协作规则与对应批准记录。查看目标仓库的里程碑、Issue 正文和最新进展、关联 PR 的合并与检查结果，以及现有验收证据。用 `owner/repo#编号` 区分两个仓库。[任务计划](../docs/TASK_PLAN.md) · [协作规则](../../AGENTS.md) · [决策记录](../docs/DECISIONS.md) · [主仓库里程碑](https://github.com/hns0307/KnitCraftLauncher/milestones) · [主仓库 Issues](https://github.com/hns0307/KnitCraftLauncher/issues) · [OUCL Issues](https://github.com/hns0307/OUCL/issues)
3. **选择一个增量。** 用户指定事项优先。仅收到“继续”时，先接续本对话尚未完成且仍获准执行的增量。该增量已交付或受阻时，按已确认的依赖顺序选择首个已授权且前置条件齐备的事项。里程碑与 Issue 用来确认范围和进度，实施授权以用户指令和批准记录为准。缺授权或实机、凭据等前置条件时，写明受阻环节及解除条件，推进可独立完成的已授权部分。
4. **实施并验收。** 简要说明改动范围、目标发行版和验证方式，按关联契约交付。涉及校园插件或旧数据兼容时，在对应宿主版本上验证校园版。记录实际命令、结果与证据，注明属于静态检查、夹具、实机或发行验收。
5. **按授权交付。** 复用已有 Issue，记录实际变更、验收证据和剩余条件。获准提交 PR 时关联正确仓库的 Issue。同仓库使用 `Closes #编号` 或 `Refs #编号`，跨仓库使用完整链接。已有 PR 时按其最新状态接续。[开发流程](../docs/DEVELOPMENT.md) · [Issue 规范](../../AGENTS.md#7-创建与分类-github-issue)

可以用这句话开启新对话。

> 按本页接续。先核对 GitHub 的最新进度与批准范围，选择当前可执行的一个增量，推进到可验证的交付。
