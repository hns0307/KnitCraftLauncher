# ADR 草案：OUCL 内置插件宿主

关联 [Issue #64](https://github.com/hns0307/OUCL/issues/64)。已通过 GitHub 核对迁移基线 `4679bff` 的源码，本地检出与工程验证仍待恢复 Git 访问。

**状态：固定整合包预览的迁移方案已批准。** 通用 SDK、发行版清单和其他插件的设计仍待评审。

首条迁移路径使用共享内置清单，由 esbuild 和 Vite 静态打包。Main 的 `FixedPackPlugin` 管理现有 `packs:inspectFixed` 注册与排空，preload 保留静态桥，React 在 Minecraft 下载页的插槽按握手能力挂载贡献。窗口获得焦点时重新读取现有握手，忽略迟到回复。内部控制器用于本地验证，应用未开放面向玩家的动态启停入口。

## 架构决策

建议先用仓库现有 TypeScript 工具链实现生命周期，验证一个内置插件。主进程入口目前同时装配服务、注册处理器和声明能力，preload 与 React 又各自维护入口。由受信构建清单统一声明这些贡献，再由宿主根据本次激活结果控制可用性。代价是加入清单校验、生成产物一致性检查和回滚逻辑。

Cordis 可作为后续内部实现候选。采用前需评估运行时体积、许可证、维护情况、Electron 打包兼容性，以及能否在部分激活失败时可靠释放资源。插件契约使用 OUCL 自有类型，避免把宿主选型暴露给插件。首轮范围限定发行版随包提供的代码，第三方安装、签名和沙箱另行设计。

## 依赖与所有权

```mermaid
flowchart TD
  manifest["发行版与插件清单"] --> host["Main：宿主与 IPC 注册"]
  manifest --> preload["Preload：生成的桥接白名单"]
  manifest --> ui["Renderer：页面与插槽注册"]
  ui --> preload
  preload --> host
  host --> packs["Main：预览插件、协调器与读者"]
  packs --> worker["Worker：读取固定整合包样本"]
  host --> services["Main：原有任务、实例与启动服务"]
  host -. "握手能力" .-> ui
```

宿主拥有注册表、IPC 发送方授权及能力发布。预览插件拥有本功能的协调器、进行中的选择与读取、私有 worker 的释放。现有业务服务继续拥有持久任务、实例文件和游戏进程及其恢复规则，任意 UI 替换均通过公开能力访问这些服务。

## 基线接线

| 位置 | 现有行为与拟迁移边界 |
| --- | --- |
| `src/main/index.ts` | 创建 `FixedPackReader` 与 `FixedPackCoordinator`，随 worker 可用性公布能力，并注册 `PACK_CHANNEL`。首个插件接管这些注册及对应释放。发送方销毁和主帧导航仍须撤销该发送方的预览授权。 |
| `src/ipc/packs.ts` | `handleFixedPack` 校验发送方、请求版本与结果。继续复用现有校验和错误结构。 |
| `src/ipc/preload.ts` 与 `preload-packs.ts` | 目前手动装配 `createPacksBridge`。将其登记到构建清单，保留 `inspectFixedPack(requestId)` 及原生选择器调用语义。 |
| `src/shared/contracts/handshake.ts` 与 `src/ui/App.tsx` | 保留 `packs.fixed-preview.v1`，由实际激活状态决定是否公布。在 Minecraft 下载页的原有位置渲染预览贡献。 |

停用期间新的预览请求返回现有 `UNAVAILABLE` 结果。若原生选择器已打开，丢弃其迟到结果，并复核发送方和激活状态后才允许开始文件读取。网站中心的 `.mrpack` 导入有独立入口和安装流程，固定预览的注册与释放仅管理自身资源。

### 预览迁移的实现切面

| 位置 | 拟改动 | 验证 |
| --- | --- | --- |
| Main 装配与预览插件 | 包装已有 reader 和 coordinator。预览 handler 成功注册后才公布能力。停止时撤销能力并移除该通道，之后取消已登记请求。 | worker 缺失、注册失败、连续启停、旧桥接调用。 |
| 构建与 preload | 从受信清单静态装配预览桥接。保留 `packs:inspectFixed` 请求与响应结构。通道已移除时，现有 preload 将调用失败转换为 `UNAVAILABLE`。 | 构建清单、桥接名单、处理器和握手结果交叉核对。 |
| 下载页与握手 | 基线 `App.tsx` 只在挂载时握手。将能力读取整理为可重用的刷新路径。首轮由本地验证控制器触发启停与刷新，随后按实际能力挂载原位置的预览贡献。 | 在挂载状态下启停，核对入口随刷新消失或恢复。避免要求重新进入整个应用。 |

启停建议采用以下状态转换：

```mermaid
stateDiagram-v2
  [*] --> Inactive
  Inactive --> Activating: 启用
  Activating --> Active: 注册成功
  Activating --> Inactive: 注册失败并释放
  Active --> Draining: 停用并撤销能力
  Draining --> Inactive: 选择器已结算且 worker 已退出
```

进入 `Draining` 后立即撤销预览能力与外部入口。原生选择器由 Electron 管理，保留旧协调器的请求记录直到选择器返回。已开始读取的任务通过现有 `AbortSignal` 终止，`FixedPackReader.preview` 在 worker 退出时结算。排空结束前，重新启用返回忙碌状态；后续调用可以再次启用。该规则只约束预览插件，其他已激活插件可以继续工作。

### 基线探针结果

从 GitHub 读取 `4679bff` 的 `src/services/packs/coordinator.ts`，以 Node 24 的 TypeScript 转换模式加载源码，使用可手动结算的选择器和 worker 回调执行三个隔离用例。三项通过。

| 场景 | 实测 |
| --- | --- |
| 同一协调器在选择器打开后收到 `removeSender` | 相同请求 ID 仍返回原 Promise。新 ID 被拒绝。旧选择器迟到的路径未进入读取回调。 |
| 协调器收到正在读取的发送方的取消 | 已传入读取回调的信号触发 abort。读取回调结算之前，另一发送方无法进入读取。 |
| 旧协调器仍持有选择器时创建新协调器 | 新协调器接受同一发送方的新选择器回调，说明需要跨激活周期保留排空状态。 |

这些用例使用受控 Promise，原生选择器和实际 worker 退出仍需在 Electron 运行验证。首轮优先使用原通道与原握手请求，新增本地启停和刷新接线仅用于验证。面向用户的启停控制及能力变更通知留待后续评审。

## 首个增量

以随包的固定整合包只读预览验证插件生命周期。默认启用，维持现有入口和调用结果。禁用后移除该功能的入口、主进程处理器和握手能力。此增量使用内存中的启用配置进行验证，持久化启停选项留待后续设计。

| 进程 | 职责 |
| --- | --- |
| 构建期 | 由受信发行版清单生成插件装配信息和 preload 桥接清单。主进程实际注册成功的能力决定运行时握手结果。 |
| 主进程 | 校验依赖，激活插件，登记其处理器与释放函数，验证 IPC 发送方、参数及能力状态。 |
| Preload | 只暴露构建期声明的桥接方法。运行时服务停用时，即使页面持有旧引用，调用也通过现有错误结构被拒绝。 |
| 渲染进程 | 根据握手能力挂载固定预览入口。组件卸载时释放订阅，丢弃已卸载视图的异步结果。 |
| Worker | 由拥有该任务与资源的服务管理。固定预览沿用现有执行路径。 |

## 清单与 SDK 草案

以下字段和签名供评审。入口和桥接模块须来自构建时已知的集合。

| 清单 | 草案字段 |
| --- | --- |
| 插件 | `id`、`version`、`sdkRange`、`requires`（插件或服务引用及兼容范围）、`provides`（带版本能力）、`mainEntry`、`bridges`、`ui` |
| 发行版 | `id`、`bundled`、`enabledByDefault`、`requiredCapabilities`、`defaultWorkbench`。首次启用项必须随包，必需能力须由至少一个可激活的提供者满足。 |
| 桥接 | 能力 ID、公开方法、IPC 通道及既有请求／响应校验模块引用。预览示例为 `packs.fixed-preview.v1`、`inspectFixedPack`、`packs:inspectFixed`。 |
| 界面贡献 | 贡献 ID、类别、目标、所需能力及组件入口。预览示例为 Minecraft 下载页的具名插槽。 |

主进程生命周期接口草案如下。类型参数代表预先声明并校验过的契约，注册操作同时将释放函数登记到当前激活事务。

```ts
interface PluginModule {
  activate(context: ActivationContext): void | Promise<void>;
}

interface ActivationContext {
  requireService<T>(key: ServiceKey<T>): T;
  provideService<T>(key: ServiceKey<T>, service: T): void;
  registerCommand<Request, Response>(
    command: CommandContract<Request, Response>,
    handler: CommandHandler<Request, Response>,
  ): void;
  onDispose(dispose: () => void | Promise<void>): void;
}
```

界面扩展顺序为主题变量、具名插槽、路由、业务页替换及工作台外壳。可叠加贡献按显式顺序及稳定 ID 排序。独占替换采用明确选中的提供者，未选中时使用官方实现。页面或外壳渲染失败时由错误边界回退。插件停用时卸载贡献。默认外壳应可通过宿主的恢复入口重新选择。

### 版本与状态

- 清单格式、宿主 SDK、业务能力版本分别校验。宿主在执行入口前拒绝不兼容的 SDK 和服务依赖。新增兼容字段采用次版本，破坏性变更采用新主版本。迁移预览沿用现有 IPC v1。
- 激活成功后统一发布能力。首个增量可复用握手命令重新获取能力，由宿主驱动渲染层刷新。若后续引入能力变更事件，事件名称、订阅释放及断线语义另行评审。
- 重启时按依赖重新计算可用能力。后续持久化启停时保存用户选择，不能停用必需能力的最后一个可用提供者。

宿主在激活前检查缺失依赖、循环和重复注册。激活失败时逆序释放该次已登记资源，握手仅公布成功激活的能力。停用顺序为停止接受新调用、撤销能力和界面入口、处理在途调用、释放后台资源。后续迁移有持久任务的插件时，业务服务须先明确任务与会话的所有权及交接方式。

## 验收

- 启用时，从正常 UI 入口打开固定整合包预览，核对响应与迁移前一致。
- 停用时，入口消失、握手不再声明该能力，旧桥接引用得到受控拒绝。重新启用时只注册一套处理器。
- 模拟注册过程中抛错，确认已登记的资源被回收，加载失败的能力不出现在握手里。其他已启用能力仍可调用。
- 执行基线已有的 `pnpm check`（类型检查、lint、单测与构建）及 `pnpm smoke`。记录基线与迁移后的实际结果。

## 后续顺序

固定预览验证通过后，迁移官方外壳和首页，验证卡片、路由、替换与回退。随后迁移任务 provider、Java 和安装器，再按领域迁移其他内置功能，最后建立最小版与校园版清单并验证已有数据兼容性。

宿主生命周期使用仓库现有工具链，Cordis 保留为 ADR 的选型候选。新增 IPC 或引入第三方依赖须另行评审。
