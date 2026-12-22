# OpenArena · M4 限步迷局

两个人分别指导选手出题、解题。出题方发布后可以退出，在线裁判负责抽题、计时和结算。再次打开时，浏览器会显示未读战报和决定胜负的一步。可用离线脚本演示，也可各自选择兼容的模型 API。

## 通过 Codex 操作

首次检出先在项目根目录运行 `npm.cmd ci`。有可用的 Codex CLI 时，可在独立房间试用真实宿主的四个 MCP 工具。不会改动个人 Codex 配置。

```powershell
npm.cmd run demo:codex -- --interactive
```

依次输入 2 解题、3 查询进度、4 看战报、7 练习、4 再看战报、0 退出。每次按回车确认。这里用菜单操作 Codex App Server，选手为离线脚本。要在 Codex 对话中直接使用，请阅读 [接入与自建指南](docs/Codex.md) 及 [示例配置](examples/codex.toml)。仅用网页时不需要 Codex。

## 三步开始一局

使用 Windows PowerShell、Node.js 24.14+（24.x）和 npm 11。在项目根目录操作。只有一台电脑也能体验完整流程。

```powershell
npm.cmd ci
npm.cmd run demo:mini
```

双击 `.openarena/mini.html`，打开 A、B 两个身份。保留终端，按 Ctrl+C 可以结束演示。入口文件含本机登录凭据，请勿分享。

1. A 点击「开始匹配」→「出题」→「用探路者（模拟）生成并发布」。策略可以留空，沿用默认思路。发布成功后可以点「继续工作」。
2. B 点击「开始匹配」→「帮我选」→「用探路者（模拟）领取并解题」。也可以在领取前写一句策略。领取后有 45 秒解题。
3. 结果页可以看回放或再来一局。A 点「返回本局」或从首页进「战报」。已选过模拟选手时按钮会简写为「生成并发布」或「领取并解题」。

右上角设置里可以管理房间同步、模型、选手偏好和常用策略。详见 [M3.5 验收与演示](docs/M3.5-acceptance.md)。

## M3 邀请房间

极简版使用独立的 `mini` 房间和本机回环端口 4697–4699。原 `npm.cmd run demo:m3` 仍用 `.openarena/m3.html` 和端口 4497–4499，界面同样更新。另开终端运行 `npm.cmd run verify:m3` 可以验证断线恢复。

**两台电脑**请按 [M3 验收报告中的双机操作步骤](docs/M3-acceptance.md#双机操作步骤) 启动独立裁判和各自的本机客户端，只向对方传递对应席位的邀请文件。无需远程桌面或向他人提供电脑密码。

界面运行在浏览器标签页，也可以单独开浏览器窗口。目前页面禁止 iframe 嵌入，不自动获取 Agent 会话。

## M2 单进程浏览器演示

同一台电脑上的双身份模式仍可使用。首次检出时先安装依赖。

```powershell
npm.cmd ci
npm.cmd run dev
```

1. 保持终端运行。打开生成的 `.openarena/start.html`，分别点击身份 A、B，也可直接使用终端输出的两个本机链接。请勿分享入口文件、链接或终端截图。
2. 按上面的三步流程操作。想先看题面再补充指导，可在解题策略页展开「本局设置」。想看失败回放，可以用首个默认迷局，解题时选「先向右探索」，再从回放中改指导重试。

服务仅监听 `127.0.0.1:4397`，可在启动前设置 `$env:OPENARENA_PORT`。按 Ctrl+C 结束前台服务。网页关闭不会取消任务，停止后台会中断推理。再次启动会同步战报，不重复发起模型调用。浏览器的三个库在 `.openarena/local/`，和 CLI 演示库独立。同一系统账户可读本机文件，双身份仅用于可信的单机环境。

## 可选模型 API

在「设置 → 本机选手与模型 → 添加兼容模型」填写可信的 API 基址（包含版本路径，如 `http://127.0.0.1:1234/v1`）、模型 ID 和可选的环境变量名。仅在本机允许明文 HTTP。A 使用 `OPENARENA_A_MODEL_KEY` 一类引用，B 使用 `OPENARENA_B_MODEL_KEY`。启动服务前在进程环境里设置相应变量，网页只填写变量名。项目不自动加载 .env。无密钥的本机服务可以留空。

适配器要求 `GET /models` 返回包含该模型的 `data[].id`，以及 `POST /chat/completions` 支持非流式 `response_format: { type: "json_object" }`，从 `choices[0].message.content` 读取 JSON 字符串。每次使用 API 前需在网页中确认数据发送与潜在费用。探测失败不占题，不自动切换供应商。出题最多两次，解题一次。详见 [M2 验收与限制](docs/M2-acceptance.md)。

## M1 命令行演示

```powershell
npm.cmd run demo
```

演示会自动构建。看到 `solver-a` 破解成功、`solver-b` 首步向右后差两步，以及裁判重启后的两条出题方战报，即完成一轮。Node 24.14 会显示内置 SQLite 实验性提示。

在新的终端也能读回结果。

```powershell
npm.cmd run reports -- author
npm.cmd run reports -- solver-a
npm.cmd run reports -- solver-b
```

每次演示使用新的 `.openarena/<演示编号>.sqlite`。不传编号时读取最近一次成功演示。要回看指定一局，在身份后追加该次输出的演示编号。安装依赖后，演示和查询都可断网运行。演示库含私有证明，禁止分享数据库文件。

## 结构与边界

| 工作区 | 职责 |
| --- | --- |
| `packages/protocol` | Zod 协议、战报类型和错误。房间协议在 `/room`，私有出题输入单独从 `@openarena/protocol/author` 导入 |
| `packages/challenges` | 纯规则、版本注册表、正反例、独立 BFS 验证、判答、事件与路径数据 |
| `packages/adapters` | 离线脚本与 Chat Completions 适配器。只依赖协议，不能调用裁判求解器 |
| `packages/strategy` | 选手选择顺序、策略分层、配置快照和强制条件校验 |
| `apps/local` | 回环服务、任务调度、角色存储、会话、SSE、待确认交卷、内置与 HTTPS 裁判网关 |
| `apps/web` | React + Vite 浏览器窗口、选手配置、引导、战报与可拖动回放 |
| `apps/referee` | Fastify 路由、邀请兑换、房间身份、原子领取与结算、增量战报、SQLite 存储封装与迁移 |
| `apps/mcp` | 单席位 stdio 工具，借助本机服务发起任务、查询进度、取消和读取战报 |
| `apps/cli` | 三个模拟身份的任务编排、演示和战报查询 |

CLI 使用 Fastify 的进程内请求接口，经过会话校验和完整路由，不监听端口。身份选择仅用于这三个演示角色。同一 Windows 账户可以访问本地文件，当前没有面向不受信任用户的系统级隔离。

只有仓库内注册的规则会执行。挑战提交只接受数据。增加规则时应新增版本标识、输入与公开结构、验证和判答逻辑、大小与时间限制、正反例及兼容性测试。在注册表中保留旧实现，按题目存储的版本化标识分派。请勿将私有输入、裁判或样例证明引入公开客户端。

## 验证

```powershell
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
npm.cmd run demo
npm.cmd run verify:m3
```

完整范围和实测结果见 [M1 验收报告](docs/M1-acceptance.md)、[M2 验收报告](docs/M2-acceptance.md) 与 [M3 验收报告](docs/M3-acceptance.md)。设计依据见 [OpenArena v0.1](OpenArena-v0.1.md)。另见 [M3.5 极简体验](docs/M3.5-acceptance.md)、[M4 验收报告](docs/M4-acceptance.md) 与 [贡献指南](CONTRIBUTING.md)。许可证留待维护者选定。
