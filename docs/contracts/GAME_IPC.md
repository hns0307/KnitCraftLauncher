# 启动任务与会话接口 v1

落实已批game:launch/stop、sessions:list/get候选，固定信封与严格shared/contracts/game.ts校验。launch只接受instanceId/accountId/expectedRevision；stop只接受sessionId/mode/confirmed。renderer不提供executable、路径、JVM参数、token或PID。只读sessions使用每页1–100、30秒不透明游标、窗口/root归属与128游标上限；当前UI每秒非重叠查询，不声称sessions:subscribe已实现。

启动/停止3秒受理返回TaskAccepted，完成使用既有tasks:get/list/control/subscribe与events:task，不另建泛化执行通道。TaskSnapshot新增launch/stop及preparing阶段，禁止把它们标成下载阶段；完成result按kind精确区分instanceId、sessionId、stop的stopped/exitCode。输入sender与信封先于服务，输出再次校验；不可用/超时不等于任务取消。

活跃会话索引容纳 1000 条记录，每条最多 16 个停止请求。满额时，存储 worker 在受理新启动前，按日期选择一条已退出或已证实未创建进程便结束的记录。先以启动和停止任务 ID 写入可查询的归档，再通过修订号移出活跃索引。正在运行和待恢复的会话继续占位。原任务和会话可分别通过 `tasks:get` 和 `sessions:get` 查询。

启动任务经 SQLite 幂等受理后，以 taskId 登记会话意图，随后才运行。登记失败的受理结果可按原 ID 查询为已取消。重开时收敛从未开始的旧排队记录。实例写入遇到未创建进程的历史意图时，需要查证同一实例记录关联的启动任务已失败或已取消。实际目录锁仍独立生效。

验证实例ready/expectedRevision、已批离线档案/所选Java、本次配置的堆内存（默认 2048 MiB）介于 512 MiB 和本机物理内存的 75% 之间，上限 65536 MiB，再复核客户端/classpath/原生归档/资产索引和私有native树。InstallerService.prepareLaunch复用现有ObjectStore/HashPool/NativeExtractor与文件串行lane，不抢第二个store owner；目录投影比较规范实际路径，支持Windows 8.3等无链接别名。既有入口先存在且receipt匹配才复核，不覆盖未知入口；不以此宣称全资产修复/阶段1D完成。

持久任务的 `MEMORY_OUT_OF_RANGE` 错误可附带 `memoryLimit.requestedMiB` 和 `maximumMiB`，供界面显示配置与本机范围。

spawn前可取消并等待检查收尾；commit后返回取消太晚，真实spawn后才Task completed，表示进程建立，非到菜单。实际close推进session.exited及退出码并释放本人的gameDir锁。写入确认不明/外来锁/提交失败保持保守状态；既有owner异常接管仍未自动实现。

Windows graceful明确不支持，不自动强杀。UI仅在用户勾选“已保存进度，确认强制结束”后发force/confirmed:true；停止任务等待真实close才完成。运行时关闭启动器窗口隐藏而不销毁拥有者/数据库；再次打开exe通过single-instance显示原窗口。隐藏后游戏自然退出触发正常关闭，真正退出流程等待启动任务、Java探测、下载/worker及持久写入，重复quit不越过收尾。
