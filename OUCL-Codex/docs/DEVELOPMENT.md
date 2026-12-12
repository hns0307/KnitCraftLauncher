# OUCL 开发规范与交付流程

本索引用于查找工程规范和交付证据。长期协作规则见根级 [AGENTS.md](../../AGENTS.md)。当前增量按任务计划和对应事项的批准记录确定。

## 1. 每次任务的读取顺序

1. **先读 [TASK_PLAN.md](TASK_PLAN.md)**，确认当前阶段、任务ID、执行状态与验收证据。
2. 读取根级 [AGENTS.md](../../AGENTS.md) 与 [DECISIONS.md](DECISIONS.md)，核对当前 G0/G1/G2、用户批准原文、日期和授权范围。
3. 阅读 [REQUIREMENTS.md](REQUIREMENTS.md) 的原始需求及当前任务相关设计；已经识别的阶段矛盾按 [DESIGN_REVIEW.md](DESIGN_REVIEW.md) 追溯，不能重复扩大首版范围。
4. 检查真实仓库状态、已有变更与实际脚本。先说明目标、拟改文件、依赖/风险和验证方式，再执行已授权增量。

TASK_PLAN 记录执行范围与证据，DECISIONS 记录授权；二者必须一致。任务已列出、推荐默认值、文档已交付或用户沉默都不等于批准。记录缺失或互相冲突时暂停受影响实现并澄清，不自行改写历史批准。

## 2. 文档职责与维护位置

| 文档 | 维护内容 | 更新时机 |
| --- | --- | --- |
| [TASK_PLAN.md](TASK_PLAN.md) | 当前授权范围、任务状态、负责人、阶段验收与证据 | 每次开始和交付增量时 |
| [DECISIONS.md](DECISIONS.md) | D-01–20、用户批准出处及历史 | 收到实际授权、决定延期或变更决策时 |
| [PROPOSAL_PHASE0.md](PROPOSAL_PHASE0.md) | 范围、矩阵、架构、IPC、设计依赖与ADR登记草案 | 提出设计变更时；执行结果不另写平行排期 |
| [STORAGE_LAYOUT.md](STORAGE_LAYOUT.md) | 身份、共享对象、路径、链接和恢复方案 | 存储候选细化或批准变更时 |
| [DESIGN_REVIEW.md](DESIGN_REVIEW.md) | 冲突修订理由、审查与验收重点 | 发现或处理设计冲突时 |
| [XMCL_ADAPTATION.md](XMCL_ADAPTATION.md) | 参考结构证据与独立设计取舍 | 参考分析有新增事实时 |
| [REQUIREMENTS.md](REQUIREMENTS.md)、[原始提示词](ORIGINAL_PROMPT.txt) | 原始需求档案 | 保留原文，不用候选方案覆盖历史 |
| [FIRST_TASK.md](../prompts/FIRST_TASK.md) | 首次G0提案的历史任务要求 | 首次提案已交付，不在后续任务重复启动 |

仓库内链接从所在文件解析。应用在 Git 根目录，工程决定、接口和验证证据分别归入 [ADR](../../docs/adr/)、[工程契约](../../docs/contracts/) 和 [验证记录](../../docs/validation/)。外部参考资料不可用时，说明证据限制。

## 3. 门禁与阶段

G0、G1、G2 的适用条件以根规则的[审批门禁](../../AGENTS.md#2-审批门禁)为准。按任务主题和日期核对有效批准，阶段范围及验收条件查[任务计划](TASK_PLAN.md)。外部条件缺失时，记录受影响任务及解除条件，继续已获授权的独立工作。

## 4. 编码、安全与依赖核对

具体架构边界和编码标准见 [AGENTS.md](../../AGENTS.md) 第 4、5 节。

- 工程使用 TypeScript strict、Electron、React 和 pnpm。未知输入使用 `unknown` 与类型守卫，禁止 `any`。命名、JSDoc、统一错误分类与集中中文文案遵循根规则。
- core 保持纯逻辑；真实IO由主进程 services/adapters 或有界 worker 承担；renderer 不直接访问 Node。main 显式装配并释放服务。
- IPC 先冻结共享类型、schema、错误、超时、取消、事件订阅/退订和版本语义；采用白名单与 sender/对象归属校验。
- Electron 隔离、sandbox、CSP 与 preload 限定接口；禁止任意路径、SQL、shell 或脚本透传。
- 可信上游摘要决定制品身份，镜像只传输；敏感凭证不落明文，日志默认脱敏；上报默认关闭。共享软链接不连接可写玩家数据，删除不得沿链接破坏共享目标。
- 新依赖先提交用途、固定版本、体积证据或测量方案、许可证、维护与安全情况、替代方案，经批准后安装；不能把参考设计授权解释为源码移植或依赖授权。

## 5. 验证与交付

| 改动类型 | 所需证据 |
| --- | --- |
| 纯文档 | 路径、仓库内链接、任务ID、状态与批准记录一致；不将静态检查记为运行验收 |
| core逻辑 | 独立单测覆盖正常、边界和错误；不依赖Electron或真实网络 |
| IPC / IO服务 | 契约校验、越权拒绝、取消/重试/恢复；临时目录、可控网络及进程替身 |
| 启动/下载/隔离等关键链路 | 集成/E2E或可复现实机步骤；按批准平台与版本分别留证 |
| 增量交付 | 运行仓库实际存在的适用类型检查、lint、单测、构建；记录失败或不可用原因 |

当前根级已建立package.json、pnpm锁文件和CI。适用命令：`pnpm typecheck`、`pnpm lint`、`pnpm test`、`pnpm build`（合并为`pnpm check`）、`pnpm test:spikes`、`pnpm test:electron-sqlite`、`pnpm audit --audit-level=high`、`pnpm audit:licenses`、`pnpm smoke`、`pnpm package:dir`、`pnpm smoke:package`。必须以实际执行证据报告，不把CI配置当成远端运行通过。A1-01起已在pnpm test中启用core编译模块行/分支/函数各≥85%门槛，测试自身与IO脚本不计入该覆盖率。

`engineering-checks` 在拉取请求、`main` 更新和手动触发时运行。Windows 的 `checks` 作业执行 `pnpm check`，`windows-runtime` 作业验证 Bootstrap、Electron、存储夹具和 `pnpm package:exe`，`dependency-audit` 作业检查高危漏洞及 Windows 已安装依赖的许可证。三个作业独立报告结果。 [CI 工作流](../../.github/workflows/ci.yml)

### Linux 工程检查

在 Linux x64 上使用 [package.json](../../package.json) 指定的 Node.js 和 pnpm，从 Git 根目录运行以下命令。

```sh
pnpm install --frozen-lockfile
pnpm check
```

`pnpm check` 依次执行类型检查、Lint、带核心覆盖率门槛的 `pnpm test` 和构建。Linux 会执行纯逻辑、SQLite 与 worker、资源下载、Mod 准备和事务等本地用例。[安装夹具](../../tests/helpers/installation.ts)向存储提交合法的 Windows 格式记录，在非 Windows 上仅将服务读取到的目录映射到本次测试的临时目录。生产路径校验保持不变。

[平台条件](../../tests/helpers/platform.ts)按用例区分真实 Windows 盘符布局、Windows 文件所有权保护和 Windows x64 原生分发组件。跳过项在测试输出中附有原因。安装落盘、目录搬迁、原生文件操作和 EXE 的结论以 Windows 验证为准。

测试失败后根据输出中的文件与用例名称，在 `pnpm test` 已生成的 `.test-build` 中单独复跑。例如，以下命令分别验证初始化异常后的清理，以及无需实际安装目录的 Java 兼容性检查。测试进程应在关闭 worker 后自行退出。

```sh
node --test .test-build/tests/installation-fixture.test.js
node --test --test-name-pattern="installer refuses Minecraft" .test-build/tests/installer.test.js
```

[固定整合包预览测试](../../tests/fixed-pack-preview.test.ts)默认运行同次编译的 worker，覆盖样本校验、异常退出、重复回执、取消和超时。运行 `pnpm check` 后还可以指定本次标准版构建的打包文件单独复验。两种入口都会清理自己创建的临时目录。

```sh
OUCL_FIXED_PACK_WORKER="$PWD/dist/workers/fixed-pack.cjs" node --test .test-build/tests/fixed-pack-preview.test.js
```

### Windows 验证与交付

Windows 原生分发测试要求固定 NTFS 卷。CI 通过 `OUCL_NATIVE_TEST_ROOT` 指定这组夹具的目录。当仓库位于 ReFS 时，夹具使用用户本地应用目录所在的固定 NTFS 卷。本地开发也可以设置这个变量。

记录环境、文件快照或提交、输入、真实命令/步骤、预期与实际结果；使用 TASK_PLAN §6 模板。没有运行、只有mock或缺生产条件的能力不标生产通过。执行交付与用户验收分开，Codex 不替用户签署验收。

提交和 PR 使用 Conventional Commits，只包含本次授权范围内的变更。交付时说明变动文件、实际验证结果和剩余问题，按有效授权安排下一增量。
