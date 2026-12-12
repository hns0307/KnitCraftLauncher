# 原版安装记录与编排

本增量落实已批版本化JSON+原SQLite操作日志及实例提交点，不更改数据库schema、不增第三方依赖。私有worker只开放固定instances索引及instance-UUID域读写，拒绝通用文件/JSON/SQL接口。InstanceSummary.revision与该实例JSON envelope一致，索引JSON独立CAS。

InstanceRecord包含summary、phase及按阶段出现的metadata/objects/receipts。metadata保存原始官方描述正文、逐版本SHA1、原资产索引正文和实际Windows x64规则environment；读写均严格验证原文摘要、继承、资源索引和纯计划，不因本地SHA相同获得新的外部信任。初始信任仍来自Catalog官方HTTPS清单。每实例4MiB、metadata正文2MiB，超预算明确拒绝，不截断。objects按sha1制品身份保存SHA256本体引用，receipts保存逻辑area/path/制品与实际link/copy类型。

InstallerService.create先以稳定应用root归属受理requestId，内容不一致拒绝，taskId派生独立UUIDv5实例身份与逐制品consumer身份；显示名不入路径。同名进行中/ready实例冲突；failed/cancelled可用新requestId新建重试并复用缓存。任务和实例记录落盘后进入制品下载和文件落地流程，最终以任务状态确认安装结果。

安装执行器必须先持久化首次启动，才能准备元数据或写游戏文件。索引写入失败、原请求再次提交或启动时发现没有执行器的保留记录，主进程核对任务、实例及所属游戏库。仅当任务仍处于未经修改的初始状态，实例身份与任务派生结果相符，且保留记录无元数据、对象和写入凭据时，才将未启动的安装记为已取消。这也覆盖旧版本已标为待恢复的空保留记录。原请求号只返回原任务，新请求号可复用名称。证据不足的中断任务与实例保留为 `needsRecovery`，任务中心提示玩家保留原文件并检查游戏库，不会自动重放安装。

初始化在接纳队列中串行执行。它读取一次实例索引，按原顺序核对独立记录和任务，所有摘要一致时不写入。确有变化时仅以读取时的索引修订号做一次 CAS 写入。归属不一致或修订冲突时不覆盖索引。单个任务或实例的恢复已落盘而索引未更新时，下一次初始化可继续核对。

新请求受理前使用 `catalog.v1` 安装要求查询核对 Minecraft 所需的 Java。启动器支持 Java 8、17、21，超出时返回 `JAVA_INCOMPATIBLE`，拦截点位于任务落盘前。已有回执优先复用，原请求的重试可离线读取。准备阶段根据实际解析出的官方描述符再次核对 Java，然后读取资源索引并构建制品计划。

阶段：reserved→prepared（固定原文）→downloaded（完整对象引用）→materializing（全路径冲突预检后的意图与分批receipt）→ready。下载允许并行共享，文件落地按根串行。assets/libraries用固定store/views/root路径投影、受控目录junction；目录链接不可用时使用普通目录，文件链接权限不足明确复制。祖先jar使用隐藏受管依赖目录，不制造伪子jar。原版描述与私有natives派生准备，最后原子写本地oucl.instance.json，再写应用实例JSON与索引ready，最后任务completed。

取消先持久化 `cancelling`，再中止本人消费者并等待落盘和来源证明收尾。已验证对象和派生入口保留，不清理玩家数据。取消、失败和最终校验通过同一个队列更新任务。版本 JSON 写入期间接受取消后，实例和任务在收尾后均为 `cancelled`。若任务先进入 `failing` 或 `failed`，即使实例记录仍在写入或整合包仍在清理，取消也返回 `INVALID_TASK_STATE`，保留失败结果。只有确认任务已进入 `committing` 才会写入本地就绪清单、实例记录和索引。此后取消返回 `CANCEL_TOO_LATE`，提交失败或确认丢失时保守标为 `needsRecovery`。普通关闭等待任务及 worker 和对象拥有者释放。启动初始化不抢占崩溃遗留的所有权，不根据存在文件推定就绪。

已证明新建实例正常流程及正常关闭重开；尚未实现完整断电/kill后的自动重放接管、部分投影意图恢复界面或完整维修。JSON日志本身可恢复不代表跨目录操作全部已自动恢复。单应用、根文件操作串行不等同恶意同用户文件系统TOCTOU隔离。ready代表安装时已验证，后续实际启动仍须校验依赖与会话锁；当前没有启动游戏或发布新exe的证据。

公开契约按既有候选落地instances:list/create、tasks:list/get/control/subscribe和events:unsubscribe，精确schema在shared/contracts/instances.ts，纯handler验证sender与结果；实际main/preload/UI已经装配，握手仅在服务初始化后开放instances.v1/tasks.v1。不返回owner/path/原始元数据，不把accepted当作生产成功。

InstallerAdapter按可信文档生命周期隔离分页与订阅，100ms非重叠轮询实际任务；订阅返回原子snapshot与seq，事件只发变化，断序由preload重新查询。退订、导航或发送失败仅释放订阅，不取消安装。游标有归属、过滤条件和30秒寿命；实例/任务有界分页。preload仅提供固定方法，3秒调用超时不取消任务；UI保留requestId重试受理，显示已验证字节及实际阶段，取消失败明确反馈。任务pause/resume暂返回不支持，不显示虚假操作能力。

每次新的 `tasks:list` 查询只读取一份实例索引。安装服务按游戏库[批量读取安装任务](WORKERS.md)，按索引顺序关联任务 ID 并使用当前在途阶段。未列入该索引的任务不作为安装项展示。后续页沿用首次查询得到的快照。渲染端优先请求实例和任务首屏，先显示已读取的实例，再继续历史与活动状态查询。扫描期间到达的刷新请求合并为一次后续读取，保留用户主动浏览的历史游标。

安装表单根据受理回执中的 `taskId` 跟踪任务。任务进入 `failed` 或 `cancelled` 后，用户可保留原配置再次确认安装。这次提交使用新的 `requestId` 创建独立任务，原任务仍可在任务中心查看。
