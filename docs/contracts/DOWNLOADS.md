# 下载源与有界并行增量

2026-10-26用户明确要求优先实施；此前四加载器/Mod保持原授权并暂缓。

第一增量：下载偏好formatVersion1包含source=official/bmclapi、fileConcurrency1..8、connectionsPerFile1..8，默认官方/4/4。存入既有版本化launch-settings中的可选downloads字段；旧数据无需破坏性迁移，首次保存原子写入新字段，未知格式/字段拒绝。memory/isolation与downloads共用修订CAS，相互保存必须保留其他字段；旧settings.v1输出显式投影，不额外暴露新字段。

新增settings:downloadsGet/Update受控v1入口，复用既有profiles严格sender/schema/错误/超时机制；不能接受任意镜像URL/路径。偏好持久化与契约已完成，传输策略/设置UI尚未接入，downloads.v1暂不广告。385项完整检查383通过/0失败/2原有跳过，类型/lint/build通过；真实worker验证legacy保留、CAS、重开，未知版本/并发边界与额外字段拒绝。

传输设计（待实施验证）：官方元数据/摘要为信任根；BMCLAPI仅加速已知摘要文件，来源在设置/下载界面署名。官方支持Range且强ETag的大文件有界分段，小文件多文件并发；BMCLAPI单文件不分段，遵循PCL设计。全局连接/文件上限，取消和失败等待连接退出；只持久记录fsync连续前缀，非连续尾部在恢复时截断，不能把文件长度当已完成。跨源清除验证器/前缀，镜像故障受控回退官方；每份最终对象仍完整摘要校验后发布。

参考只读：同目录PCL Modules/Base/ModNet.vb的IsNoSplit、TryBeginThread、Range检查和SourceFail；仅借鉴小文件/分段/并发上限/失败回退设计，未复制代码、夹具或素材。PCL对bmclapi等端点不做文件分段，OUCL沿用此取舍。

镜像路由依据：[BMCLAPI官方文档](https://bmclapidoc.bangbang93.com/)的assets/maven映射、可见来源要求和归属说明。2026-10-26实测BMCLAPI guava31.1-jre路由为302→mirrors.cernet.edu.cn→mirrors.qlu.edu.cn→200；仅HTTPS且固定受控主机集合，未知节点回退官方，禁止任意跳转。不要加入已关闭或未验证的镜像。

旧Fabric/Quilt本轮重试均metadata/CATALOG_UNAVAILABLE，三个官方端点独立探测200；尚未定位，不因下载优化提案而标为安装通过。

main:d2521bb限定实现已同步本分支：实际运行时/设置UI/有界源传输可用，397项395通过/0失败/2原有跳过、真实Electron32方法14能力与下载设置独立重开通过。以docs/validation/DOWNLOADS-mod/REPORT.md为本分支证据；main的公网官方ETag/If-Range条件缺项保持安全单流回退，不宣称公网分段性能通过。安装器保留全部加载器/Mod装配，无新包。原WIP按SHA256保留，原始两份暂存排除。

2026-10-27分支合并补入main原始验证证据：`docs/validation/DOWNLOADS-main/`及`docs/validation/BOOTSTRAP-0.2.3/`保留main的设置UI、原版安装/重开和0.2.3引导证据。其源码能力已由`f5a8fb4`按加载器构造参数同步，合并后继续采用包含四加载器、Mod与下载源的超集实现；公网官方源缺少强ETag时仍安全回退单流，不据此宣称公网分段成功。

## 2026-12-12 资源库下载与恢复

适用于 Modrinth 资源下载。沿用 `resources:download`、`resources:library`、`tasks:control` 及既有 SQLite 任务和 JSON 索引格式。

- [#35](https://github.com/hns0307/KnitCraftLauncher/issues/35) 存储恢复可能先将提交中的下载标为 `needsRecovery`。资源服务复核索引中的对象引用、来源证明、共享对象摘要及任务目录中的实际文件。软链接必须指向该对象，普通副本必须独立且大小、SHA-1、SHA-256 匹配。验证通过才补记任务完成。重开不会重复下载或发布文件。
- 缺少发布回执、文件或可信证明时保留原任务及证据，撤下未证实的下载标记。恢复会合并索引变更，先提交索引再更新任务。原任务文件位置确认为空且没有其他成功记录时，界面允许用新请求重试。已有未知文件、断链或无法安全读取时，先核对并保留现场。补回原件和证明后重启可再次校验。
- [#36](https://github.com/hns0307/KnitCraftLauncher/issues/36) 检查取消信号后立即锁定提交，再向存储提交状态。此前发出的取消会等待清理完成，只有确认任务为 `cancelled` 才返回已接受。提交已经发出时，即使持久化回执尚未到达，也返回 `CANCEL_TOO_LATE`。只有确认进入 `committing` 才发布文件。
- [#37](https://github.com/hns0307/KnitCraftLauncher/issues/37) 资源索引仍限 512 项。新受理时，确认失败或已取消、无对象且未发布文件的旧记录可以让出名额。通常保留最近 8 次尝试供界面重试，满额时优先保留已发布、在途及恢复证据。受理和移出旧条目共用一次索引写入，文件、任务及请求绑定均保留。资源插件停用后任务中心仍可读取这些历史。
- 确实满额时，仅 `resources:download` 返回 `UNAVAILABLE`、`category=biz`、`messageKey=resourceLibraryFull`、`retryable=false`。等待不再需要的下载取消完成后，可重新提交。当前没有删除已下载资源的入口。

离线验证在 `pnpm test` 编译后可单独运行 `node --test .test-build/tests/resource-publication.test.js .test-build/tests/resource-tasks.test.js .test-build/tests/resources.test.js`。这些用例覆盖真实存储、对象与哈希 worker 的重开，使用本地字节替代网络传输。竞态和 512 次失败用例使用内存 SQLite 与可控制回执时机的夹具。
