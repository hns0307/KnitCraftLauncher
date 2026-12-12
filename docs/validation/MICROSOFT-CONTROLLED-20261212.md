# Microsoft 账号受控验收（#28）

2026-12-12 在 Linux x64、Node.js 24.22.3、pnpm 12.3.4 上验证。开发分支为 `fix/portability-20261212`，测试制品是 `pnpm check` 生成的 `.test-build`，没有使用发行版 EXE。在仓库根目录完成冻结安装后执行以下命令，记录当前提交以区分后续集成版本。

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

## Windows 系统加密

Windows CI 的 `pnpm test:workers-runtime` 在临时 profile 中运行[系统加密测试](../../tests/runtime/windows-account-storage.ts)。Electron 的实际 `safeStorage` 通过应用的 `accountSecrets` 加密每次生成的随机缓存。测试检查磁盘注册表和解码后的密文均未包含明文，关闭账号服务后重新打开，验证凭据可解密、刷新处理收到同一份缓存、退出后重开列表为空。测试使用本地身份与权益替身，输出仅含 `windowsAccountStorage` 状态。Windows 通过时值为 `verified`，其他平台返回 `not-windows`。

## 真实 Microsoft 授权与游戏启动（BLOCKED）

当前 Linux 夹具没有项目获准的公共客户端、授权测试账号和可交互的 Windows 发行环境。按[账号配置说明](../FEATURE_CENTERS.md)准备项目自有且获准访问 Minecraft Java 游戏服务的公共客户端，在移动和桌面应用平台登记 `http://localhost/oauth/callback`，在测试机设置 `OUCL_MICROSOFT_CLIENT_ID`。使用获准且有 Java 游玩权益和 Profile 的测试账号。

在当前 Windows 发行构建上通过系统浏览器登录，核对真实权益与档案，选同一账号进入受支持的原版实例并正常退出。核对 Windows 系统加密缓存，重开后刷新、登出并再次重开。复验等待授权时取消和停用限制，结束后切换插件。记录分支、提交、制品摘要、脱敏结果与退出码，不保存授权 URL、密钥、账号标识、原始日志或命令行。
