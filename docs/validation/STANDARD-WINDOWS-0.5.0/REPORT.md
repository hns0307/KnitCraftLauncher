# 标准版 0.5.0 Windows x64 实机验收

## 制品与环境

- [v0.5.0 发行页](https://github.com/hns0307/KnitCraftLauncher/releases/tag/v0.5.0)：标准版 `KnitCraftLauncher-0.5.0.exe`，源码提交 `43204402ed073c4df0d4f5d424b9dc51558b321c`。
- EXE SHA-256：`2f030c3f61418ad3ee3074b2dc94bcec79e7a1ec88b42c1b9d19975411d8b5e1`。正式发布后，未登录下载 EXE 和校验文件，核对了制品。
- Windows 11 家庭版 x64（内部版本 26300）、Electron 45.0.0、Minecraft Java 版 1.20.1、Java 17.0.12（Oracle）。

## 测试步骤与结果

| 步骤 | 结果 |
| --- | --- |
| 将 EXE 放到全新可写目录并启动 | 首次联网下载并校验 Electron，打开标准版主界面，自动登记默认便携游戏库。 |
| 在首页创建离线档案，安装并启动原版 1.20.1 | 安装完成。真实客户端进入单人世界，保存返回标题后正常退出，退出码为 0。 |
| 建立两个账号和两个实例，选中第二组后完全退出并重开 | 恢复已选账号与实例，启动按钮可用。 |
| 同盘移动整个便携目录，在设置里选择新的游戏库位置 | 正确提示旧目录不可用。重新定位后保留原游戏库与两个实例，重开后仍可识别。 |
| 在新位置启动原实例，选择原测试存档 | 成功进入同一世界，保存并正常退出，退出码为 0。 |

验收使用独立测试目录，未使用已有玩家存档。未验证跨盘迁移。公开制品与实测制品一致；实测时 README 下载入口尚未合入。

相关记录：[下载入口 #10](https://github.com/hns0307/KnitCraftLauncher/issues/10#issuecomment-7364847091) · [实机验收 #11](https://github.com/hns0307/KnitCraftLauncher/issues/11#issuecomment-7364858876)。
