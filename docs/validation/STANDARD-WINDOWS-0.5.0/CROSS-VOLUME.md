# 标准版 0.5.0 Windows 跨卷搬迁验收

跟踪 [Issue #22](https://github.com/hns0307/KnitCraftLauncher/issues/22)。目标是在两个本地卷上，用标准版便携 EXE 和真实 Minecraft 1.20.1 验证重新定位、账号与实例可用性，以及同一存档再次读写。普通目录投影的实机验收已完成。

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

## 2026-12-04 至 2026-12-06 公开发行包实机结果

使用 Windows 11 x64 26H2（26300.9974）、Electron 45.0.0、Minecraft 1.20.1 和 Oracle Java 17.0.12 x64。标准版 `v0.5.0` 的公开 EXE 在 D: 源卷、C: 目标卷及发布记录中的 SHA-256 一致。两个卷都是固定 NTFS 卷。

| 步骤 | 实际结果 |
| --- | --- |
| D: 安装与保存 | 第一次安装停在 286.1 MB / 704.6 MB。将测试档案的同时下载文件数调到 8，复用缓存后装好两个独立实例 Alpha 和 Beta。启动 Alpha，在 `CrossVolumeWorld` 的 `(311, 64, -170)` 放置金块，保存并正常退出，退出码为 0。 |
| D: → C: 复制 | 完整关闭后保留源卷备份，旧登记位置不可用。`robocopy /E /SJ /SL /R:0 /W:0` 返回 1，复制 11,290 个文件，失败数为 0。复制前后 EXE、`installation.json` 及 `level.dat` 核验一致。 |
| 重新检测、取消及误选 | C: 上的 EXE 显示旧目录不可用。重新检测和取消选择保留原登记。选择含另一份根标识的空游戏库时显示不匹配。取消和误选后记录修订号仍为 1，存档 SHA-256 均为 `d8486bb55d905759949beef32382ee8bdceea019b58ebc86fbc999454555c384`。 |
| 选择正确位置并重开 | 选中 C: 游戏库后，安装登记修订号从 1 变为 2。关闭并重开正式 EXE，登记仍指向 C:，两个实例都显示已安装，搬迁前的 `level.dat` 摘要保持一致。 |
| C: 第一次启动 | 通过 Alpha 进入同一个 `CrossVolumeWorld`。条件命令读取原金块后输出 `KNIT_CROSS_VOLUME_GOLD_PRESENT`。在 `(312, 64, -170)` 写入钻石块，保存退出，游戏退出码为 0。 |
| C: 第二次启动 | 重新启动 Alpha 并进入同一个世界。仅在两处方块都匹配时输出 `KNIT_CROSS_VOLUME_BOTH_PRESENT`，实测已输出。保存退出，游戏退出码为 0。源卷备份的存档摘要与搬迁前一致。 |

| 标识 | 搬迁前与重开后 |
| --- | --- |
| 游戏库 `rootId` | `28a57331-3050-4da3-8b50-fc98c6e6e2a8` |
| CrossVolume Alpha | `ccbe0a66-a441-5cdc-8923-908138fb7961` |
| CrossVolume Beta | `f7e68f38-5e09-5f14-981e-077a2dd24e91` |

### 目录投影与证据范围

12 月 4 日，C: 的受管暂存目录包含重解析点上级，正式 EXE 未能完成运行环境准备。12 月 6 日在普通 C: 目录重试。已归档的 D: 备份中有两个指向旧位置的 junction。此次从备份复制时它们变成了空目录，发布版的只读重新定位计划因 `assets/indexes` 缺失返回 `ENOENT`，界面拒绝登记并保留存档。

本机无法在测试目标恢复旧 junction。确认两个实例的制品收据均为 `copy` 后，从同一份 C: 副本完整保留的 `store/views` 补齐 `assets` 和 `libraries` 普通目录。只读计划随后接受，返回零项链接修改，再通过正式 EXE 的原生选择器重新定位。以上实机结果覆盖普通目录投影的公开包跨卷启动与存档读写。保留旧 junction 并由应用重新绑定的证据见前述 Windows 跨卷夹具。

[游戏库重新定位契约](../../contracts/ROOTS.md) · [存档夹具](../../../scripts/portable-relocation-fixture.cjs)
