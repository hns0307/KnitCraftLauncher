# 标准版 0.5.0 Windows 跨卷搬迁验收

跟踪 [Issue #22](https://github.com/hns0307/KnitCraftLauncher/issues/22)。目标是在两个本地卷上，用标准版便携 EXE 和真实 Minecraft 1.20.1 验证重新定位、账号与实例可用性，以及同一存档再次读写。当前实机验收待继续。

## 已取得的证据

| 项目 | 结果 |
| --- | --- |
| 官方制品 | `KnitCraftLauncher-0.5.0.exe`，发行标签 `v0.5.0`，源提交 `43204402ed073c4df0d4f5d424b9dc51558b321c`。GitHub 发行记录中的 SHA-256 为 `2f030c3f61418ad3ee3074b2dc94bcec79e7a1ec88b42c1b9d19975411d8b5e1`。 [发行记录](https://github.com/hns0307/KnitCraftLauncher/releases/tag/v0.5.0) |
| 本次源码重建 | 用该提交和锁定依赖通过 `node scripts/build.mjs` 与 `node scripts/bootstrap-package.mjs`。标准版 EXE 共 839,168 字节，SHA-256 为 `7d6bc8727c8bcb98a95a605a407e09889b3a35115d06cc61e8fd0091c5832dc1`，已在本地复算。 |
| 既有跨卷夹具 | Windows CI 日志记录 C: → D:、`SMOKE_PORTABLE_RELOCATION_PASS` 和 `SMOKE_PORTABLE_RELOCATION_RESTART_PASS`。该夹具通过受控选择器和测试 JVM 验证了原存档文件读取。 [跨卷夹具日志](https://github.com/hns0307/KnitCraftLauncher/actions/runs/46911940229/job/143569516303) |
| 既有真实游戏记录 | 0.5.0 标准版已在 Windows 11 x64 同盘搬迁后重新进入原有测试世界。 [同盘实机报告](REPORT.md) |
| 本次本地夹具 | 已确认 C:、D: 均为固定 NTFS 卷，使用 Electron 45.0.0、Oracle Java 17.0.12。首轮在 Windows 临时目录内生成测试 JAR 时失败，未到达重新定位阶段。Windows 环境在重试期间不可用，重试结果未知。 |

## 实机步骤

1. 使用官方发行 EXE 并核对 SHA-256。在源卷上创建可写测试目录，启动 EXE，准备运行时和 Java 17，创建离线档案及两个 Minecraft 1.20.1 隔离实例。打开其中一个实例的单人世界，放置第一处可识别标记，保存、退出游戏并从启动器打开存档目录。记录游戏库与两个实例的 ID。
2. 完整退出启动器后，把测试便携目录复制到另一卷，保持符号链接和目录连接的语义。仓库夹具的跨卷复制使用 Robocopy 的 `/E /SJ /SL` 参数。确认复制结果后，将源测试目录改名保留作备份，使原登记位置不可用。 [移动夹具](../../../scripts/smoke.mjs)
3. 在目标卷打开 EXE，进入 **设置 → 游戏存放位置**。先确认 **重新检测** 仍显示旧目录不可用。分别取消选择和选择一个无关游戏库，核对两次操作均保留原登记和测试存档。选择新位置后，确认可用状态恢复。
4. 完整退出并重开 EXE。核对游戏库 ID 和两个实例 ID 与步骤 1 一致，并用两个实例的就绪状态复核重绑。确认原实例的存档目录位于目标卷。
5. 启动原实例，载入原测试世界，确认第一处标记仍在。写入第二处标记后保存退出，重新启动并确认两处标记可见。记录两次 JVM 退出结果。

## 待补实机证据

归档实际使用的 EXE 版本及摘要、Windows 构建号、源卷和目标卷文件系统、Minecraft/Java 版本、迁移前后的游戏库和实例 ID、取消和误选结果，以及两次进世界和退出记录。验收时使用独立测试存档，并区分本地重建包、公开发行包与自动化夹具的结果。

[游戏库重新定位契约](../../contracts/ROOTS.md) · [存档夹具](../../../scripts/portable-relocation-fixture.cjs)
