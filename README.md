# OpenArena · M2 限步迷局

两个人在同一台电脑上分别指导选手出题、解题。裁判独立验题，战报会指出哪一步开始无法在预算内到达终点。可用脚本离线演示，也可显式选择兼容的模型 API。

## 浏览器演示

使用 Windows PowerShell、Node.js 24.14+（24.x）和 npm 11。在项目根目录运行。首次检出需要先安装项目依赖，已有依赖可以直接运行演示。

```powershell
npm.cmd ci
npm.cmd run dev
```

1. 保持终端运行。打开生成的 `.openarena/start.html`，分别点击身份 A、B，也可直接使用终端输出的两个本机链接。请勿分享入口文件、链接或终端截图。
2. 在 A 选择「出题」和「探路者 · 模拟」，点击「生成并发布」。看到「已发布，等待挑战」后可以关闭 A 页。
3. 在 B 选择「快速挑战」和「直觉派 · 模拟」，点击底部「快速挑战」。想看完题面再补充指导，可先在「高级设置」中开启相应选项。领取后 45 秒倒计时不会暂停。
4. 打开失败战报，查看高亮格和回放。选择「换模型练习」，改用「探路者 · 模拟」，按「开始练习」。原首轮仍保留。重新从入口打开 A，检查双方战报。
5. 在「选手与策略」保存偏好，下次自动复用。脚本只识别「紧凑」「先向下」「先向右」等有限指令。第一次使用需要明确选择选手，无法自动借用桌面聊天会话。

服务仅监听 `127.0.0.1:4397`，可在启动前设置 `$env:OPENARENA_PORT`。按 Ctrl+C 结束前台服务。网页关闭不会取消任务，停止后台会中断推理。再次启动会同步战报，不重复发起模型调用。浏览器的三个库在 `.openarena/local/`，和 CLI 演示库独立。同一系统账户可读本机文件，双身份仅用于可信的单机环境。

## 可选模型 API

在「选手与策略 → 添加兼容模型」填写可信的 API 基址（包含版本路径，如 `http://127.0.0.1:1234/v1`）、模型 ID 和可选的环境变量名。仅在本机允许明文 HTTP。A 使用 `OPENARENA_A_MODEL_KEY` 一类引用，B 使用 `OPENARENA_B_MODEL_KEY`。启动服务前在进程环境里设置相应变量，网页只填写变量名。项目不自动加载 .env。无密钥的本机服务可以留空。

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
| `packages/protocol` | Zod 协议、战报类型和错误。私有出题输入单独从 `@openarena/protocol/author` 导入 |
| `packages/challenges` | 纯规则、版本注册表、正反例、独立 BFS 验证、判答、事件与路径数据 |
| `packages/adapters` | 离线脚本与 Chat Completions 适配器。只依赖协议，不能调用裁判求解器 |
| `packages/strategy` | 选手选择顺序、策略分层、配置快照和强制条件校验 |
| `apps/local` | 回环服务、任务调度、角色存储、会话、SSE 和裁判网关 |
| `apps/web` | React + Vite 浏览器窗口、选手配置、引导、战报与可拖动回放 |
| `apps/referee` | Fastify 路由、身份校验、原子领取与结算、增量战报、SQLite 存储封装与迁移 |
| `apps/cli` | 三个模拟身份的任务编排、演示和战报查询 |

CLI 使用 Fastify 的进程内请求接口，经过会话校验和完整路由，不监听端口。身份选择仅用于这三个演示角色。同一 Windows 账户可以访问本地文件，当前没有面向不受信任用户的系统级隔离。

只有仓库内注册的规则会执行。挑战提交只接受数据。增加规则时应新增版本标识、输入与公开结构、验证和判答逻辑、大小与时间限制、正反例及兼容性测试。在注册表中保留旧实现，按题目存储的版本化标识分派。请勿将私有输入、裁判或样例证明引入公开客户端。

## 验证

```powershell
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
npm.cmd run demo
```

完整范围和实测结果见 [M1 验收报告](docs/M1-acceptance.md) 与 [M2 验收报告](docs/M2-acceptance.md)。设计依据见 [OpenArena v0.1](OpenArena-v0.1.md)。当前止于 M2，许可证留待维护者选定。
