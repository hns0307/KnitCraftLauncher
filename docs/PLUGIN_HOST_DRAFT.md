# ADR 草案 · OUCL 内置插件宿主

> 当前随包插件宿主见 [ADR 005](adr/ADR-005-bundled-plugin-host.md)。本文保留架构评审草案和固定预览迁移记录。

本记录跟踪 [整体迁移 #64](https://github.com/hns0307/OUCL/issues/64) 和 [架构文档 #66](https://github.com/hns0307/OUCL/issues/66)。固定整合包只读预览获批并已在 [PR #67](https://github.com/hns0307/OUCL/pull/67) 的 Windows CI 验证。通用清单、SDK 和后续领域的接口仍是评审草案。

## 首个增量的架构决策

随包内置功能使用现有 TypeScript 工具链，由 esbuild 和 Vite 静态打包。Main 在成功注册处理器后发布能力，Preload 暴露预先装配的桥接方法，Renderer 依据实际握手结果挂载贡献。固定预览沿用已有 `packs:inspectFixed` 通道、请求结构和私有 Worker，在禁用后立即撤销能力与处理器，等待旧请求排空再启用。内置声明和工厂映射目前是手工维护的 TypeScript。未来若需要从统一清单生成装配，应先证明生成的桥接、实际处理器和握手结果能够一致校验。

Cordis 保留为内部生命周期实现的候选，选型需评估运行时体积、许可证、维护状况、Electron 打包与失败回收。SDK 类型由 OUCL 定义。第三方插件安装、签名和不同信任等级下的沙箱单独设计。

## 进程边界与服务所有权

```mermaid
flowchart TD
  Build["构建期 · 内置声明"] --> Renderer["Renderer · 下载页与预览插槽"]
  Build --> Preload["Preload · 静态桥接白名单"]
  Build --> Main["Main · IPC 注册与能力发布"]
  Renderer -->|inspectFixedPack| Preload
  Preload -->|packs:inspectFixed| Main
  Main -->|校验发送方和请求| Plugin["预览插件 · 取消与排空"]
  Plugin -->|选择后受限读取| Worker["Worker · 固定样本校验"]
  Main -.->|握手中的实际能力| Renderer
```

| 所有者 | 持有的资源与责任 |
| --- | --- |
| Main 宿主 | 维护受信窗口和会话，校验发送方与请求，提供注册、撤销和实际能力握手。主帧导航或发送方销毁时撤销预览权限。 |
| 预览插件 | 持有这一次启用对应的协调器和注销函数。停用时处理旧选择器的迟到结果，取消正在读取的请求，等待 Worker 退出。 |
| 原有 Main 业务服务 | 实例及 gameDir 由实例服务管理，持久任务由任务存储与各业务处理器管理，JVM 与恢复由启动服务负责。UI 贡献经现有命令访问这些服务。 |
| Preload 与 Renderer | Preload 检查请求及响应，调用不可用时返回 `UNAVAILABLE`。Renderer 提交请求 ID 并显示结果。窗口重新获得焦点时读取握手，丢弃过时响应。 |

### 可追溯的固定预览清单

以下字段对应 PR #67 中 `858b0bb` 的实际接线。

| 声明 | 当前值 | 实现 |
| --- | --- | --- |
| 插件 ID | `oucl.fixed-pack-preview` | [内置声明](../src/shared/plugins/builtin.ts) |
| 首次启用及 UI 位置 | `true`、`downloads.minecraft` | [Main 装配](../src/main/index.ts)、[渲染插槽](../src/ui/PluginSlot.tsx)、[下载页](../src/ui/App.tsx) |
| 能力、IPC 通道与版本 | `packs.fixed-preview.v1`、`packs:inspectFixed`、`contractVersion: 1` | [共享契约](../src/shared/contracts/packs.ts)、[IPC 校验](../src/ipc/packs.ts) |
| Preload 方法 | `inspectFixedPack(requestId)` | [内置桥接工厂](../src/ipc/plugin-bridges.ts)、[预览桥接](../src/ipc/preload-packs.ts) |
| 请求与读取所有者 | `FixedPackPlugin`、`FixedPackCoordinator`、`FixedPackReader` | [生命周期](../src/main/fixed-pack-plugin.ts)、[协调器](../src/services/packs/coordinator.ts)、[私有 Worker 读者](../src/services/packs/fixed-reader.ts) |

停用先撤销能力与调用入口，再排空已有请求。已退出服务的桥接引用会得到 `UNAVAILABLE`；原生选择器可能晚于停用结算，旧结果会在读文件之前被丢弃。取消读取要等 Worker 真正退出才能释放占用。网站中心的 `.mrpack` 导入使用独立的安装流程。

## 通用清单与 SDK 草案

| 清单 | 候选字段与校验 |
| --- | --- |
| 插件 | `schemaVersion`、`id`、`version`、`sdkRange`、`requires`、`provides`、`mainEntry`、`bridges`、`ui`。入口来自受信构建清单。`requires` 带依赖范围及是否可选，`provides` 声明带版本的能力。 |
| 发行版 | `schemaVersion`、`id`、`bundled`、`enabledByDefault`、`requiredCapabilities`、`defaultWorkbench`。默认启用项须随包，每项必需能力须有兼容且可激活的提供者，官方回退外壳须可用。 |
| 桥接 | 能力 ID、公开方法、IPC 通道及现有请求／响应校验引用。构建只装配清单允许的工厂，运行时按已激活能力授权。 |

以下签名描述接口职责，服务和命令类型由各自的版本化契约定义。

```ts
interface PluginModule {
  activate(context: ActivationContext): void | Promise<void>;
}

interface ActivationContext {
  requireService<T>(key: ServiceKey<T>): T;
  provideService<T>(key: ServiceKey<T>, service: T): void;
  registerCommand<Request, Response>(
    contract: CommandContract<Request, Response>,
    handler: CommandHandler<Request, Response>,
  ): void;
  onDispose(dispose: () => void | Promise<void>): void;
}

interface RendererContribution {
  id: string;
  kind: 'theme' | 'slot' | 'route' | 'page-replacement' | 'workbench';
  target: string;
  entry: string;
  requiredCapabilities?: readonly string[];
  order?: number;
}
```

| 界面扩展 | 注册和回退规则 |
| --- | --- |
| 主题与插槽 | 主题条目提供可声明的变量，插槽条目指向具名位置和组件。可叠加插槽按 `order` 与稳定 ID 排序，单个贡献渲染失败时隔离该贡献。 |
| 独立页面 | 以稳定路由 ID 登记导航和组件，重复 ID 产生明确的冲突诊断。停用或不可用时收回该导航并返回首页。 |
| 页面与工作台替换 | 针对目标页或工作台登记替代组件，同时只采用一个明确选中的有效提供者。缺依赖、停用或组件失败时恢复官方实现。外壳通过具名区域布置导航、侧栏和内容视口，由渲染宿主保留业务页面及订阅。 |

### 兼容性、失败与停用

- 清单格式、SDK 和业务能力各自独立版本化。未知的清单主版本或不兼容的 `sdkRange` 在执行入口前拒绝，诊断须指出插件及期望范围。业务能力沿用显式版本 ID，例如 `packs.fixed-preview.v1`，不兼容改动以新主版本单独协商。
- 宿主先检验重复 ID、缺失的必需依赖、版本冲突和依赖循环，再按依赖顺序激活。可选依赖缺失时只隐藏要求该能力的贡献。激活失败逆序释放本次已登记资源，握手仅公布已成功注册的能力。
- 停用停止接受新请求，撤销能力和 UI 入口，按服务所有权取消或交接在途操作，再释放资源。进行中的游戏和持久任务保留原有所有权和恢复协议。替换 UI 沿用已有账号、实例和任务选择。

## 验证证据与交付顺序

- 首阶段在提交 `858b0bb` 的 [Windows CI](https://github.com/hns0307/OUCL/actions/runs/46879098850) 完成。`pnpm check` 共 1,039 项，1,036 通过、3 跳过、0 失败。Electron 离线冒烟记录 `fixedPackPluginLifecycle: true`，覆盖撤销入口、旧桥接拒绝及选择器排空后的重新启用。Windows EXE 构建和依赖审计通过。选择器使用受控夹具，Worker 的取消和结算另有[专项用例](../tests/fixed-pack-plugin.test.ts)。
- 第二阶段迁移默认外壳与首页。以首页卡片、独立页面、首页替换和自定义外壳验证复用及回退。验证下载表单、当前账号和实例、任务状态，以及切换后 Microsoft 登录仍可取消。
- 随后按任务提供者、Java 与安装器、其他业务插件的顺序拆分。最后组装最小启动器与校园版，分别验证打包、握手、离线冒烟和已有数据兼容性。
