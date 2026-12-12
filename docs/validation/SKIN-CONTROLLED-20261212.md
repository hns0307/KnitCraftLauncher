# 皮肤与第三方角色受控验收（#29）

2026-12-12 在 Linux x64、Node.js 24.22.3、pnpm 12.3.4 上验证。开发分支为 `fix/portability-20261212`。从仓库根目录使用冻结依赖生成测试制品，记录提交后复验。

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

## Windows 加密与上游摘要补验

[同一组角色存储检查](../../tests/helpers/skin-storage.ts)在 Node.js 使用临时密钥，在 Windows 的 `pnpm test:workers-runtime` 中使用 Electron 的 `safeStorage` 和应用的 `accountSecrets`。测试在临时目录确认认证域，从两个测试角色中选择一个，使用随机生成的凭证登录。重新打开服务后，原角色能取回签名预览，换肤后再次重开可看到新图。恢复初始 PNG 并登出后，原角色保留，凭证字段为 `null`。站点收发限于进程内，Windows 检查通过时输出 `windowsSkinStorage=verified`。

北京时间 2026-12-12 11:42，独立复核 [Authlib-Injector 1.2.8 官方发布](https://github.com/yushijinhun/authlib-injector/releases/tag/v1.2.8)。通过 HTTPS 读取 `authlib-injector-1.2.8.jar` 的全部 349,681 字节。流式计算的 SHA-256 为 `9c7f4343e6c82034958ffb48c14a2cb0c85928be7283103ce17da00c6d5a7b10`，与 GitHub 发行资产的摘要和代码固定值一致。未执行该文件。

## 真实皮肤站与第三方账号游戏启动（BLOCKED）

当前 Linux 夹具没有获准的 HTTPS 皮肤站、独立测试角色、许可 PNG 和可交互的 Windows 发行环境。按[皮肤中心说明](../FEATURE_CENTERS.md)准备具有换肤授权的角色和可恢复的原皮肤，使用当前 Windows 发行构建。历史匿名发现和 Agent 校验记录不能证明该角色已在本次构建中完成换肤和启动。

核对发现的最终认证域，确认后授权、选择测试角色并记录初始皮肤。上传许可 PNG 后对照站点、重启后的预览与同一角色在隔离游戏中的皮肤。核对官方 Agent 版本和实测 SHA-256，实测停用后原版离线启动与复启后重新授权。结束后恢复原皮肤并登出。记录分支、提交、制品摘要和游戏退出码，剔除账号、令牌及本地路径。当前受控测试未覆盖真实站点的 WebGL 预览或真实游戏进程。
