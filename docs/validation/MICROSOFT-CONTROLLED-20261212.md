# Microsoft 账号受控验收（#28）

2026-12-12 在 Linux x64、Node.js 24、pnpm 12 上验证。开发分支为 `fix/portability-20261212`，测试制品是 `pnpm check` 生成的 `.test-build`，没有使用发行版 EXE。在仓库根目录完成冻结安装后执行以下命令，记录当前提交以区分后续集成版本。

```sh
git rev-parse HEAD
pnpm check
node --test .test-build/tests/microsoft-acceptance.test.js .test-build/tests/online-accounts.test.js .test-build/tests/launch-plan.test.js .test-build/tests/game-process.test.js
```

定向回归共 25 项，全部通过，进程正常退出，退出码为 0。夹具运行实际插件宿主、账号聚合 IPC、存储 worker、账号注册表和 OUCL 的 OAuth 回调。MSAL、系统浏览器、系统密钥存储和外部服务均由本地夹具替代。仅向本进程监听的 IPv4 回环端口返回随机生成的测试码。

| 检查 | 观察结果 |
| --- | --- |
| 授权等待与插件 | 重复登录和停用均被拒绝。主动取消与窗口撤权均返回 `CANCELLED`，未写入账号。停用后可用聚合列表和离线档案，复启后能完成回调并核对 PKCE。 |
| Java 资格 | 无权益和缺档案分别阻止启动，返回 `NO_LICENSE` 和 `NO_PROFILE`。刷新补齐后仍是原账号。 |
| 凭证 | 插件重开可解密缓存并刷新。模拟失效授权后持久化 `reauth`，重新授权后恢复。登出重开无记录。篡改密文会在静默刷新前失败。 |
| 脱敏 | 临时 AES-256-GCM 密钥保护测试缓存。注册表、密文字节、公开响应、插件状态及捕获的控制台输出未发现测试凭证。启动预览遮蔽令牌、会话与身份参数，模拟游戏输出只保留固定事件。 |

**仍待实机验收**。使用获准的公共客户端 ID 与测试账号，在 Windows 发行构建上核对浏览器登录、真实 Java 权益和档案、系统加密、重开刷新、同一账号进入游戏与退出、登出及脱敏日志。记录提交、制品摘要与退出码，避免保存授权 URL、密钥、账号标识、原始日志和命令行。
