# 标准版局域网房间验收

[Issue #27](https://github.com/hns0307/KnitCraftLauncher/issues/27) 的双机实测仍待完成。当前只有一台 Linux x64 主机，不能验证两台 Windows x64 设备上真实 Minecraft 客户端进入同一世界。

## 2026-12-12 受控验证

- Node 24.22.3、pnpm 12.3.4 下，原有三项联机用例和[房间生命周期用例](../../../tests/multiplayer-lifecycle.test.ts)通过。后者另连续跑五次通过。可在 `pnpm test` 编译后运行 `node --test .test-build/tests/multiplayer.test.js .test-build/tests/multiplayer-lifecycle.test.js`。
- 真实插件宿主、preload 桥、IPC 处理函数和两份房间服务在独立目录运行。双方通过回环 TCP 网关完成签名验证及合成 Minecraft 状态探测。连接时停用插件得到 `busy`。模拟局域网路由断开后，来宾进入 `reconnecting`，撤销地址，原端口拒绝探测。恢复后重新显示 `lan`，状态探测成功。
- 来宾退房关闭保持中的连接，再次加入后隐藏窗口也会退房。双方退房后，三次引擎替身启动对应三次关闭，临时运行目录已清理。停用时通道和能力撤销，复启后仍可读到引擎标记，房间为空，无法取回旧邀请码。
- [夹具](../../../tests/fixtures/multiplayer-engine.ts)替代 Windows 接口、游戏进程归属、归档准备和 EasyTier 引擎。未执行 EasyTier，未接入外部网络或私有中继。路由提示来自合成节点数据。
- Electron 45 离线冒烟已在 Linux 标准版和精简版通过。标准版在此平台不发布联机能力，精简版无联机桥或入口。[Windows 冒烟脚本](../../../scripts/smoke-multiplayer.cjs)还检查标准版和校园版的工具箱入口、握手能力及 IPC 通道，在停用联机期间执行离线 JVM 夹具，复启后检查空房间。Windows 结果以 PR 的 `windows-runtime` 作业为准。

## 上游归档和 Windows 插件开关

北京时间 2026-12-12 11:42，独立从 [EasyTier 2.6.4 官方发布](https://github.com/EasyTier/EasyTier/releases/tag/v2.6.4)读取 `easytier-windows-x86_64-v2.6.4.zip` 的全部 32,657,720 字节。流式计算的 SHA-256 为 `27af91e270e554709b048bd32327fefd2dfce5062ae1e8701af7550c6f525f84`，与 GitHub 发行资产摘要和[源码固定值](../../../src/services/multiplayer/archive.ts)一致。未解压或运行引擎。

[Windows Electron 验证](https://github.com/hns0307/KnitCraftLauncher/actions/runs/48925402769/job/150474576497)已确认标准版与校园版停用联机时可以离线启动本地 JVM 测试程序，复启后通道、工具箱和空房间状态恢复。精简版没有联机通道或入口。

## 待补的 Windows 双机记录

1. 准备两台 Windows x64 设备、获准的同一局域网和相互兼容的测试游戏。两端记录标准版来源、提交、EXE SHA-256、Windows、Minecraft 和 Java 版本。导入[官方 EasyTier 2.6.4 Windows x64 ZIP](https://github.com/EasyTier/EasyTier/releases/tag/v2.6.4)，核对[固定 SHA-256](../../../src/services/multiplayer/archive.ts)。
2. 房主从启动器启动隔离实例，在测试世界开放局域网。核对受管会话并创建房间。来宾使用当次邀请加入，等快照为 `connected` 后，使用界面给出的本机地址进入同一世界。双方确认同一个可辨识的游戏内操作。
3. 分别记录两端房间阶段、成员数量和界面实际显示的路由。验证活动时禁止停用，来宾退出再加入，并在允许的条件下短暂断开后恢复。核对来宾地址在重新连接时消失，恢复后可再次进入。
4. 双方正常退房，检查房间进程、临时目录和本地转发连接均已清理。确认停用后入口消失且仍能离线启动，复启后可读取已导入引擎和空房间。Minecraft 自身开放的局域网由游戏单独关闭。

只记录必要的版本、阶段、路由分类和结果。不要保存邀请码、密钥、玩家身份、设备地址或完整本地路径。操作接口见[联机中心契约](../../contracts/FEATURE_CENTERS_IPC.md#联机中心)。
