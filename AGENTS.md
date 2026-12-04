# KnitCraftLauncher · Codex 仓库协作规则

KnitCraftLauncher 是 Minecraft Java 版桌面启动器。OUCL 社团版随包加载 `.oucl-plugins` 中的第一方社团插件。本规则适用于整个仓库。默认使用中文沟通，代码标识符和技术术语沿用项目约定。

## 1. 开工前

1. **先读任务计划**，按本次任务的主题或编号找到执行状态、前置条件和验收要求。[任务计划](OUCL-Codex/docs/TASK_PLAN.md)
2. 再把本次用户指令与同一事项的批准原文、日期和范围核对。计划和决策文件都保留了不同时期的记录，应按事项找最近适用的明确决定。阶段表中的候选任务仍需用户授权。[决策记录](OUCL-Codex/docs/DECISIONS.md)
3. 核对对应 GitHub 仓库的里程碑、Issue、关联 PR、CI 和最新验收。通用启动器和宿主能力归 KnitCraftLauncher，社团插件归 OUCL。收到“继续”时，先接续仍获授权且可执行的增量。[主仓库 Issues](https://github.com/hns0307/KnitCraftLauncher/issues) · [OUCL Issues](https://github.com/hns0307/OUCL/issues) · [续作提示词](OUCL-Codex/prompts/RESUME_FROM_GITHUB.md)
4. 检查 `git status --short --branch`、`git remote -v`、相关代码和脚本，保留工作区已有的变更。若当前是旧 OUCL 单体检出，先定位目标仓库的独立检出。对照原始需求和本次任务涉及的工程契约，简要说明拟改文件、目的、风险和验证方法。[原始需求](OUCL-Codex/docs/REQUIREMENTS.md) · [开发流程](OUCL-Codex/docs/DEVELOPMENT.md)

## 2. 审批门禁

按本次任务的有效授权判断门禁。

| 门禁 | 可执行的范围 |
| --- | --- |
| G0 · 架构基线待批 | 整理已授权的文档和方案。技术验证或骨架准备需另有明确授权。架构、目录、IPC、存储、安全与联机选型的批准或延期逐项记录。 |
| G1 · 基线已批，业务增量待启动 | 建立批准范围内的目录、共享类型、空契约、构建与测试骨架。业务实现等待用户明确启动具体增量。 |
| G2 · 指定增量已获授权 | 按依赖顺序小步实施和验证。已明确涵盖的子任务沿用原批准。 |

架构、IPC 契约、存储格式、安全与合规边界、第三方依赖或联机选型的变更须有明确批准。遇到超出批准范围的变更，先说明影响、可行选项和建议，请用户决定。若授权依据仍不明确，或缺少必要的凭据、校方授权或签名条件，将受影响工作标为 `BLOCKED`，写明解除条件，继续可独立完成的已授权工作。

## 3. 仓库入口

- 应用在 Git 根目录。从项目说明和目录索引定位功能、源码及脚本。[项目说明](README.md) · [目录索引](docs/PROJECT_LAYOUT.md)
- 按改动查对应的架构决定、工程接口和验证证据。[ADR](docs/adr/) · [工程契约](docs/contracts/) · [验证记录](docs/validation/) · [验收记录](docs/acceptance/)
- 根目录的 `agent.md` 保存跨对话交接快照，资料包中的首次任务模板保存最初提案的要求。两者供追溯，当前任务按第 1 节核对。[交接快照](agent.md) · [首次任务模板](OUCL-Codex/prompts/FIRST_TASK.md)

## 4. 技术和架构不变量

- 工程使用 TypeScript strict、Electron、React 和 pnpm。Vite 构建渲染端，esbuild 构建主进程和 preload，渲染状态使用 Zustand。技术栈变更需 ADR 和明确批准。[工程基线](docs/adr/ADR-003-engineering-baseline.md)
- `src/core/` 放无 I/O 的纯逻辑，`src/shared/` 放共享类型、契约和文案，两层均独立于 Node 内置模块、Electron 和 UI。主进程在 `src/main/` 装配 `src/services/` 中的服务和有界 worker，负责文件、网络、下载和进程操作。大文件读写、哈希及解压采用异步处理。`src/ipc/` 负责 IPC 适配和 preload 桥接，`src/ui/` 通过受限接口访问主进程能力。[依赖边界](eslint.config.mjs)
- Electron 保持 `contextIsolation: true`、`sandbox: true`、`nodeIntegration: false`、CSP 和 preload 白名单。新增 IPC 先定义共享类型、请求与响应、错误码、版本、超时及适用的取消和订阅语义，再实现两端。主进程校验发送方、对象归属和入参。[共享契约](src/shared/contracts/)
- 全局与实例元数据使用版本化 JSON、原子写及迁移，下载任务元数据使用 SQLite 事务，大文件缓存在文件系统。重复的只读制品集中共享，优先使用受管软链接，隔离实例的可写数据由实例持有。更新、删除或回收实例链接时保护共享目标。[存储布局](OUCL-Codex/docs/STORAGE_LAYOUT.md) · [文件视图契约](docs/contracts/FILE_VIEWS.md)
- 下载以 Mojang 官方清单或相应可信上游元数据的摘要验证制品，镜像仅用于传输。整合包索引和清单需签名或等价校验。应用更新使用 HTTPS、签名清单和包哈希，支持回滚并默认由用户确认。
- 凭据使用系统加密存储。日志默认脱敏，过滤令牌、个人身份和本地路径。自动错误上报默认关闭，启用前征得用户同意。客户端通过获准的 API 使用后台能力，SMTP 凭据及邮件、皮肤托管和中继运维由服务端负责。中继仅使用经授权的配置，校园网穿透须有校方书面授权。
- 离线档案限于单机或允许离线模式的服务器。Microsoft 和第三方认证遵循服务方条款及个人信息处理要求。Mod 和整合包分发遵循许可证。参考 KAMUCL、PCL、PCL1、XMCL 时仅借鉴设计，独立实现并使用自己的夹具和素材。[参考设计取舍](OUCL-Codex/docs/XMCL_ADAPTATION.md)

## 5. 编码与测试标准

- 类型和组件用 `PascalCase`，函数和变量用 `camelCase`，常量用 `UPPER_SNAKE_CASE`，IPC 通道用 `domain:action`。未知输入用 `unknown` 配合类型守卫，禁止 `any`。用户可见文案集中在 [src/shared/locales/](src/shared/locales/)。
- 模块保持单一职责，文件超过约 400 行时考虑拆分。公共函数写 JSDoc，复杂算法说明输入、输出和边界。沿用统一错误分类，向用户提供可读的错误信息，保留脱敏诊断。新依赖先评估用途、体积、许可证、维护状态和安全性。[依赖评估](docs/DEPENDENCIES.md)
- 从受控配置解析机器路径。令牌、密码和 `client_secret` 留在仓库之外，外部可执行制品须先校验再运行。
- 核心逻辑变更配套单元测试，隔离 Electron 和真实网络。启动、下载、实例隔离等关键流程补集成验证或可复现的实机步骤。研究性实验放在 [spikes/](spikes/)。

## 6. 验证与交付

- 在 Git 根目录按 `engines.node` 选择 Node.js，按 `packageManager` 选择 pnpm。新检出先运行 `pnpm install --frozen-lockfile`。[package.json](package.json)
- 代码变更先跑相关用例，再运行 `pnpm check`，依次执行类型检查、lint、测试和构建。`pnpm test` 对编译后的 `src/core/` 检查行、分支、函数覆盖率，三项各至少 85%。[测试脚本](scripts/test.mjs)
- 拉取请求的 Windows CI 分别报告工程检查、运行时与 EXE 打包、漏洞与许可证审计。复现 Electron 运行时检查前，按工作流运行 `pnpm exec install-electron`。[CI 工作流](.github/workflows/ci.yml)
- 纯文档改动核对相对链接、路径、引用的命令和批准记录，运行 `git diff --check`。按实际改动同步任务状态、决策、ADR 或接口文档，保留历史证据。
- 提交和 PR 使用 Conventional Commits，说明变更范围、实际运行的命令及结果。区分静态检查、夹具、实机验证与用户验收，注明失败或跳过项及原因。

## 7. 创建与分类 GitHub Issue

按事项归属选择仓库。跨仓库引用使用完整链接，提交前核对目标仓库及编号。

1. **查重并写清验收。** 创建前搜索已有 Issue，发现同一问题时在原 Issue 补充证据。新 Issue 的标题概括问题或目标，正文说明背景、范围和可验证的验收条件。缺陷报告补充受影响版本、复现步骤、预期行为和实际结果。
2. **设置里程碑。** 已排期的 Issue 归入与目标版本或维护主题匹配的开放里程碑。已有明确交付目标且需要新建里程碑时，写明范围和验收条件，交付日期已确定时设置截止日期。尚未排期时，在正文说明归属待定，排期确定后补填。[仓库里程碑](https://github.com/hns0307/KnitCraftLauncher/milestones)
3. **选择主类型标签。** 按 Issue 的主要目的选择一个现有类型标签。按实际影响补充 `area:*` 和 `platform:*` 标签，例如 `area:launch` 和 `platform:windows`。[仓库标签](https://github.com/hns0307/KnitCraftLauncher/labels)

   | 类型标签 | 适用场景 |
   | --- | --- |
   | `bug` | 现有功能缺陷或回归 |
   | `enhancement` | 新增功能或改进现有功能与实现 |
   | `documentation` | 文档、示例或协作规则的调整 |
   | `question` | 答疑、信息补充或需求澄清 |

4. **核对分类并关联交付。** 创建后核对实际保存的里程碑和主类型标签。完整解决 Issue 的 PR 在正文使用 `Closes #编号`。部分交付使用 `Refs #编号`。
