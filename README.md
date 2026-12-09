# Magpie Motty Agent · t8y2/Motty

这个插件将 Magpie 本机模型网关接入 **t8y2/motty** 的 AI 助手。它的目标是 Go 编写的 SSH 桌面客户端 [t8y2/motty](https://github.com/t8y2/motty)（其文档见 [motty.page](https://motty.page/en/docs)），**不是**其他同名项目，也不是终端模拟器插件。插件图标从 Motty 上游仓库加载：[`assets/icon.png`](https://raw.githubusercontent.com/t8y2/motty/main/assets/icon.png)。本插件独立维护；[DBX Magpie Agent](https://github.com/zonsunny/magpie-agent-dbx) 是实现思路的参考，并非本插件的上游或许可声明。

> **重要：写入 AI 数据库前，必须完全退出 Motty，包括托盘中的后台进程。** 插件不会结束 Motty 进程；检测到 Motty 仍在运行时会等待并重试，直到它退出。同步成功后再打开 Motty。

## 前置条件

- 已安装 Magpie，并已在 Magpie 中配置至少一个可用模型。
- 已安装并至少启动过一次 t8y2/Motty，且已初始化 AI 助手数据库 `ai.db`。插件不会替你初始化 Motty。
- 已安装 Node.js 22.13 或更新版本，用于运行 doctor 和测试（插件本身运行在 Magpie 的 Bun 宿主中，不依赖 Node）。
- 当前插件仅支持上游 Motty 0.4.69 的 AI 数据库 schema `user_version` 10。较旧、较新或未知的 schema，以及数据库冲突，都会被拒绝；不要手工改数据库绕过检查。

## 安装

在线安装（推荐）：仓库地址 [Celer-Chen/magpie-agent-motty](https://github.com/Celer-Chen/magpie-agent-motty)。

macOS / Linux 一行安装：

```sh
curl -fsSL https://raw.githubusercontent.com/Celer-Chen/magpie-agent-motty/main/install.sh | sh
```

Windows PowerShell 一行安装：

```powershell
powershell -c "irm https://raw.githubusercontent.com/Celer-Chen/magpie-agent-motty/main/install.ps1 | iex"
```

也可以在 Magpie 的 Plugins/Agents 页面添加以下地址，或直接使用命令：

```text
github:Celer-Chen/magpie-agent-motty
```

```sh
magpie plugin add github:Celer-Chen/magpie-agent-motty
```

注意：Magpie「发现」页的搜索只索引 npm 包，本插件未发布到 npm，因此搜索不到；请在安装输入框中直接粘贴完整的 `github:` 坐标（如上）。

本地目录安装（离线或开发调试）：先将仓库克隆或下载到本机，再向 Magpie 提供该目录的**绝对路径**：

```sh
git clone https://github.com/Celer-Chen/magpie-agent-motty.git
magpie plugin add "/absolute/path/to/magpie-agent-motty"
```

Windows PowerShell 示例：

```powershell
magpie plugin add "D:\path\to\magpie-agent-motty"
```

也可以从本地插件目录运行安装脚本（默认使用脚本所在目录，参数可显式指定 source）：

```sh
./install.sh "/absolute/path/to/magpie-agent-motty"
```

```powershell
.\install.ps1 -Source "D:\path\to\magpie-agent-motty"
```

安装脚本不带参数且通过管道远程执行时，会安装 GitHub 上的 `github:Celer-Chen/magpie-agent-motty`。安装失败会保留 Magpie 的原始失败状态，不会显示成功提示。

## 首次连接

1. **初始化并完全退出 Motty**：至少启动过一次 Motty 以创建 AI 数据库，然后退出所有 Motty 窗口和托盘/后台进程。选择模型和同步期间都保持退出。
2. 安装本地插件后，确保 Magpie 插件宿主已启用。宿主建立 `~/.config/magpie/motty-home` 检测链接，并轮询连接设置；若 Motty 还在运行，会报告等待/过期状态并重试，不会强制结束进程。
3. 在 Magpie 的 Agent/模型选择页面选择 **Motty** 并选一个模型。等到宿主报告同步成功后再继续；若检查或数据库版本不兼容，查看宿主诊断信息和下方 doctor 输出。
4. 运行 `node tools/doctor.mjs` 检查插件、Motty 数据目录、数据库和同步状态。doctor 只诊断，不会帮你绕过运行中的 Motty 或 schema 检查。
5. 重新打开 Motty，在 AI 助手中使用已同步的 Magpie 模型。**未固定模型的新对话跟随 Motty 默认模型**；已固定模型的对话继续使用其原有选择。

连接和后续模型切换都需要 Motty 完全退出。切换后等待同步成功，再重新打开 Motty。新选择写入的是 Magpie wire model ID；可用显示名称和非空、无逗号的 effort 值一并同步。

## 断开与卸载

使用 Motty 的 Magpie 命令断开，例如 `magpie motty disconnect`（若所用 CLI 以 `default` 命名该操作，则用 `magpie motty default`）。等待宿主确认恢复完成，然后再卸载插件：

```sh
magpie plugin rm magpie-agent-motty
```

**不要在恢复完成前停用或移除插件宿主**：恢复操作由宿主执行。断开时只移除插件拥有的 Magpie provider/model 记录；若默认项仍指向插件 provider，则恢复先前默认项。若你已自行更改默认模型，则保留你的选择。Motty 的 SSH 主机、vault 密钥和会话不属于插件管理范围。

> **升级警示**：若 Motty 升级后其 AI 数据库 schema 不再是插件支持的版本（当前仅支持 `user_version` 10），断开/恢复会被安全拒绝，`magpie-agent` provider 及其默认项会暂时保留在 Motty 中，插件私有状态也会保留，直到升级本插件到支持新 schema 的版本后才能清理。计划升级 Motty 时，请先断开本插件。

## 安全与数据位置

- 请求只连接本机 Magpie 网关的专用 keyless 地址 `http://127.0.0.1:<port>/agent/motty/v1`（也接受 loopback 的 localhost/IPv6 和 HTTPS 配置）。插件不读取、不写入、不复制 `gateway.key`，也不把网关密钥写入 Motty 的旧 `api_key` 字段；Motty 会将旧字段迁移到 vault。
- 不会更改 Motty 的 SSH 凭据、vault、主机、会话或对话记录。同步仅管理插件自己的 provider、模型、默认模型和私有插件状态。
- 默认数据目录按用户配置目录探测；若使用便携版或自定义安装位置，可在 **Magpie 进程**环境中设置 `MOTTY_DATA_DIR` 指向包含 Motty 数据库的目录。`MOTTY_EXECUTABLE` 可指定 Motty 可执行文件，供进程检测使用。修改终端里的环境变量不一定会传给已运行的 Magpie；应为启动 Magpie 的进程配置这些变量。
- 数据库切换/同步只在 Motty 停止时执行。遇到运行中的进程、数据库不可读、未知 schema 或冲突时，插件会报告问题并重试/停止该次写入，不会杀进程或猜测数据库格式。
- Motty 的 provider 指向 loopback Magpie 网关，因此在其他电脑上使用已同步的 Motty provider 时，每台电脑都必须安装插件并运行本机 Magpie。它不是可跨电脑直接访问的远端服务地址。

## 命令与开发

```sh
node tools/doctor.mjs  # 检查当前机器和插件状态
npm test               # 运行单元测试（选择 payload、路径探测、数据库同步/恢复）
```

主要文件：`motty.agent.mjs` 是无 Node API 依赖的 Magpie agent 描述符和模型映射；`index.mjs` 是插件宿主入口；`lib/` 实现同步、数据库与进程检测；`tools/doctor.mjs` 提供诊断。插件本身运行在 Magpie 的 Bun 宿主中；测试和 doctor 等开发工具需要 Node.js 22.13+（`node:sqlite` 无需额外开关）。Magpie 中的描述符由 moejs 加载。

## License

本插件代码按仓库内 `LICENSE` 的 MIT 条款授权。Motty 名称和图标属于其上游项目；图标通过上游 HTTPS URL 引用，没有将图标文件复制到本插件中。

---

# Magpie Motty Agent (English)

This plugin connects Magpie's local model gateway to the AI assistant in **[t8y2/motty](https://github.com/t8y2/motty)**, the Go SSH desktop client. It is not a different project that happens to be named Motty. The upstream documentation is at [motty.page](https://motty.page/en/docs). The [DBX Magpie Agent](https://github.com/zonsunny/magpie-agent-dbx) informed implementation patterns but is not this plugin's upstream. The icon is referenced from Motty's upstream HTTPS URL, not copied into this repository.

**Completely quit Motty, including its tray/background process, before any database write.** The plugin never kills Motty. It waits and retries while Motty is running; reopen Motty only after a successful sync.

Online install (recommended), repository [Celer-Chen/magpie-agent-motty](https://github.com/Celer-Chen/magpie-agent-motty): `magpie plugin add github:Celer-Chen/magpie-agent-motty`, or use the one-line installers — macOS/Linux `curl -fsSL https://raw.githubusercontent.com/Celer-Chen/magpie-agent-motty/main/install.sh | sh`, Windows `powershell -c "irm https://raw.githubusercontent.com/Celer-Chen/magpie-agent-motty/main/install.ps1 | iex"`. You can also paste `github:Celer-Chen/magpie-agent-motty` into Magpie's plugin install box. Note: Magpie's Discover search only indexes npm packages, and this plugin is not published to npm — paste the full `github:` reference instead of searching. Piped installers with no argument install from GitHub.

For offline or local development installs, clone the repo and give Magpie the directory's absolute path: `magpie plugin add "/absolute/path/to/magpie-agent-motty"` (Windows: `magpie plugin add "D:\path\to\magpie-agent-motty"`). `install.sh` and `install.ps1` default to their own checkout directory when run from disk, and accept an explicit local source or `github:` reference.

First launch Motty once to initialize its AI `ai.db`, then fully quit it. Install and enable the plugin host, select a model for **Motty** in Magpie, wait for the host's success/stale status, run `node tools/doctor.mjs`, and reopen Motty. Repeat the quit/select/wait/reopen sequence for model changes. New unpinned conversations follow Motty's default model. This first release supports only schema `user_version` 10 (upstream Motty 0.4.69); older, newer, and unknown schemas are refused rather than guessed.

Disconnect with `magpie motty disconnect` (or `magpie motty default` where that operation is named `default`). Wait for restoration to finish before removing the plugin with `magpie plugin rm magpie-agent-motty`; keep the host active until then. The plugin only changes its own provider/model/default state and never edits Motty SSH credentials, vault contents, hosts, or conversations. **Upgrade note:** if Motty upgrades its AI database beyond the schema this plugin supports (currently only `user_version` 10), disconnects and restores are refused by design; the `magpie-agent` provider, any default pointing at it, and the plugin's private state remain until a plugin release supports the new schema. Disconnect before upgrading Motty.

The connection uses the keyless loopback endpoint `http://127.0.0.1:<port>/agent/motty/v1` (localhost and IPv6 loopback are also supported). It never persists the gateway key to Motty's legacy `api_key` field. Configure `MOTTY_DATA_DIR` and, if needed, `MOTTY_EXECUTABLE` in the **Magpie process environment** for portable/custom installs; setting them only in an unrelated terminal will not affect a running Magpie process. Since the provider points to a local gateway, every other computer needs its own local Magpie and plugin installation.

Run `npm test` for the unit tests (selection payload, path detection, database sync/restore). `node tools/doctor.mjs` diagnoses the current host without bypassing safety checks. Development tooling requires Node.js 22.13 or later; the installed plugin itself runs on Magpie's Bun host.
