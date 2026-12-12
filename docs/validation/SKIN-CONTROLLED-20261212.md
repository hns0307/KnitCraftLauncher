# 皮肤与第三方角色受控验收（#29）

2026-12-12 在 Linux x64、Node.js 24、pnpm 12 上验证。开发分支为 `fix/portability-20261212`。从仓库根目录使用冻结依赖生成测试制品，记录提交后复验。

```sh
git rev-parse HEAD
pnpm check
node --test .test-build/tests/skin-acceptance.test.js .test-build/tests/skin-center.test.js .test-build/tests/microsoft-acceptance.test.js .test-build/tests/launch-plan.test.js .test-build/tests/game-process.test.js
```

定向回归 30 项全部通过，进程正常退出，退出码为 0。使用真实插件宿主、IPC、皮肤服务、角色记录及签名验证。模拟站点只在进程内接收请求。两张 64 × 64 PNG 和签名密钥均由测试生成，未访问外部站点或上传真实皮肤。

| 检查 | 观察结果 |
| --- | --- |
| 发现、授权和选择角色 | 确认最终认证域后才保存站点。授权失败、取消待选角色和错误的角色响应均未替换原账号。IPC 响应和本地记录中未发现测试凭证明文。 |
| 上传与重载 | 模拟 403、401 和 503 分别报告拒绝、认证失效和网络失败，模拟站点未写入。204 成功后即使预览暂不可用也保留成功回执。插件重开后仍是同一角色，读到新 PNG，未重复提交。恢复初始 PNG 后登出，重开可见未就绪状态。 |
| 插件依赖 | 停用皮肤后端后，实际工具箱贡献被能力筛选移除，旧 IPC 句柄失效，Microsoft 聚合项仍可用。复启后入口恢复、角色可重新授权。停用 Microsoft 时皮肤账号仍可见。离线档案可生成不带第三方 Agent 的原版 1.20.1 启动计划。 |
| Agent | 请求指向 Authlib-Injector 1.2.8，伪造制品被拒绝，未入缓存。源码[固定的 SHA-256](../../src/services/skin/agent.ts) 为 `9c7f4343e6c82034958ffb48c14a2cb0c85928be7283103ce17da00c6d5a7b10`，本次未下载或运行官方制品。 |

**仍待实机验收**。在获准站点使用专属角色、许可 PNG 和 Windows 发行构建，核对站点、重启后预览及隔离游戏中的皮肤。记录制品摘要、Agent 实测摘要、原版离线启动与游戏退出结果，随后恢复皮肤并登出。测试未覆盖真实浏览器、系统密钥存储、WebGL 绘制或真实游戏进程。
