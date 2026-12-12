# 标准版 0.5.0 加载器官方元数据核对

2026-12-12 11:24（北京时间）在 Linux x64 上使用 Node.js 24.22.3 只读请求公开 HTTPS 端点。归档的 14 次 GET 均返回 HTTP 200。[请求明细](official-metadata.json)记录逐项 URL、UTC 时间、状态、字节数及响应体 SHA-256。

**Fabric 0.16.14 仍可选，当前需要手动选择。** 目录将它标为 `stable=false`。按[标准版默认选择规则](../../../src/shared/contracts/loader-targets.ts)会选中 0.20.1。两版的官方 profile 都指向 Minecraft 1.20.1。其余三组默认选择与参考版本相同。

| 官方目录 | Minecraft | Java | 参考版本 | 本轮目录返回与解析结果 |
| --- | --- | --- | --- | --- |
| [Fabric](https://meta.fabricmc.net/v2/versions/loader/1.20.1) | 1.20.1 | 17 | 0.16.14 | 255 个候选，默认选中标为稳定的 0.20.1 |
| [Quilt](https://meta.quiltmc.org/v3/versions/loader/1.20.1) | 1.20.1 | 17 | 0.29.2 | 310 个候选，参考版本未提供 `stable` 字段，启动器按版本标记判为稳定 |
| [Forge](https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json) | 1.20.1 | 17 | 47.4.28 | 推荐版 47.4.28，最新版 47.4.29 |
| [NeoForge](https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge) | 1.21.1 | 21 | 21.1.265 | 发布目录 `isSnapshot=false`，其中 263 个候选属于 21.1 系列 |

## Minecraft 与 Java

通过[官方清单](https://piston-meta.mojang.com/mc/game/version_manifest_v2.json)查找版本，将原始描述符字节的 SHA-1 与清单逐项比对。两项都匹配，[安装要求查询](../../../src/services/catalog/service.ts)均返回 `source=official`。

| 官方描述符 | 校验通过的 SHA-1 | Java 组件 | 主版本 |
| --- | --- | --- | --- |
| [1.20.1](https://piston-meta.mojang.com/v1/packages/da2429a8f122eb71e48cf7f70a996536fba55088/1.20.1.json) | `da2429a8f122eb71e48cf7f70a996536fba55088` | `java-runtime-gamma` | 17 |
| [1.21.1](https://piston-meta.mojang.com/v1/packages/c3450e3aea95635510c29b470bb2b720023876e5/1.21.1.json) | `c3450e3aea95635510c29b470bb2b720023876e5` | `java-runtime-delta` | 21 |

## 加载器声明的摘要

[元数据客户端](../../../src/services/loaders/metadata.ts)通过[项目解析器](../../../src/core/loaders/metadata.ts)核对了 [Fabric 0.16.14](https://meta.fabricmc.net/v2/versions/loader/1.20.1/0.16.14/profile/json)、[Fabric 0.20.1](https://meta.fabricmc.net/v2/versions/loader/1.20.1/0.20.1/profile/json) 和 [Quilt 0.29.2](https://meta.quiltmc.org/v3/versions/loader/1.20.1/0.29.2/profile/json) 的 profile 身份、继承版本与客户端入口。两组参考 profile 分别声明 8 和 11 个库。

下表是下载源公布的 SHA-1 文本。Fabric、Quilt 采用 profile 中的加载器坐标，Forge、NeoForge 采用[安装器地址规则](../../../src/services/loaders/installer-artifact.ts)。每次仅请求 `.jar.sha1`，各返回 40 字节。

| 对应制品 | 官方 SHA-1 声明 |
| --- | --- |
| [Fabric 0.16.14 加载器](https://maven.fabricmc.net/net/fabricmc/fabric-loader/0.16.14/fabric-loader-0.16.14.jar.sha1) | `05778d47f536bf2c63ed2abc1a56f5a1c129e34a` |
| [Quilt 0.29.2 加载器](https://maven.quiltmc.org/repository/release/org/quiltmc/quilt-loader/0.29.2/quilt-loader-0.29.2.jar.sha1) | `517e5a696ba6ff779e09821b1799c989779b4219` |
| [Forge 47.4.28 安装器](https://maven.minecraftforge.net/net/minecraftforge/forge/1.20.1-47.4.28/forge-1.20.1-47.4.28-installer.jar.sha1) | `585dd6071897becaed3b09bff4c3d9559e0cbc75` |
| [NeoForge 21.1.265 安装器](https://maven.neoforged.net/releases/net/neoforged/neoforge/21.1.265/neoforge-21.1.265-installer.jar.sha1) | `25ce1d35d619ccfd3080076fa5758c18e11a9778` |

## 验证边界

请求由 [OfficialMetadataReader](../../../src/services/catalog/transport.ts) 和只读摘要请求完成，禁用重定向和凭据。运行使用空的内存目录缓存，未读取玩家档案。目录随上游更新，候选数量、稳定标记及响应 SHA-256 可能变化。

本次未下载、校验或执行 JAR 和 Mod。实际安装、真实 Java 处理器退出及产物校验、游戏进世界、测试 Mod 加载和正常退出仍待 Windows 实机验证。插件开关与取消的受控结果见[离线验证记录](REPORT.md)。
