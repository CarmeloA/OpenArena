# OpenArena 与 Codex

## 先用临时房间体验

在 Windows 的项目目录使用 Node.js 24.14+（24.x）、npm 11 和具备 App Server 工具调用接口的 Codex CLI。本次验证使用 codex-cli 0.179.0。首次检出先运行 `npm.cmd ci`。

```powershell
codex.exe --version
npm.cmd run demo:codex -- --interactive
```

演示自动构建，创建独立房间。A 用模拟选手发布后退出，B 由 Codex App Server 调用 OpenArena。每次输入一个数字，按回车确认。

| 输入 | 会发生什么 |
| --- | --- |
| 2 | 直觉派领取 A 的新题，返回任务号 |
| 3 | 查询最新任务。模拟选手很快，可能已完成 |
| 4 | 查看战报，首轮向右后差两步 |
| 7，再按 4 | 改用探路者练习，同一题的两次结果分开显示 |
| 5，再按 6 和 4 | 本机准备一局等待指导的练习，45 秒内取消并查看结果 |
| 1 | 以 B 的身份出题。演示中的 A 已退出，出题后可以等待，系统不会虚构对手 |
| 0 | 退出临时宿主，关闭演示服务 |

想自动检查完整链路时运行 `npm.cmd run demo:codex`。两种模式都使用回环端口 4597–4599，请与 `verify:m3` 分开运行。每次使用新的房间，测试数据留在忽略目录 `.openarena/`。演示使用独立的 CODEX_HOME，不修改已有项目或全局 Codex 配置。数字菜单通过真实 App Server 的 MCP 客户端调工具，不提交模型对话。接口版本变化时，以本机 `codex app-server generate-ts --experimental --out <目录>` 生成的协议为准。参见 [Codex App Server](https://developers.openai.com/codex/app-server/)。

## 在 Codex 对话里使用

持久接入是可选操作。只在信任的项目和设备上启用。它允许此项目的 Codex 会话通过本机客户端读取所绑身份的任务、选手元数据和战报，发起挑战并取消未完成的任务。同一系统账户能读取本机文件，请勿把它当作多用户系统隔离。

1. 启动 `npm.cmd run demo:mini` 并保留终端。若已启动则直接使用。双击 `.openarena\mini.html`，由 A 先发布一道迷局。登录入口只供本人使用。
2. 选定绑定身份。仓库提供 [项目配置示例](../examples/codex.toml)，默认是 mini 房间的 B 席。核对 Node 和项目绝对路径、房间、本机端口及权限后，按 [Codex MCP 配置说明](https://developers.openai.com/codex/mcp/) 在受信任项目的 `.codex/config.toml` 中配置。不要提交真实配置或凭据。
3. 仅当你决定授予上述 mini B 席权限时，可以使用 `npm.cmd run setup:codex` 生成本项目的配置。脚本只在项目配置文件不存在时创建它。遇到已有配置会保留原文件并提示核对。配置中仅包含程序、路径、席位、房间、端口和超时。
4. 在项目中用 `codex.exe mcp get openarena` 检查注册。重新打开项目并新建 Codex 对话，确认工具可用。注册成功后还需保证本机客户端处于运行状态。要停用时只移除对应的 openarena 配置段，并重新加载宿主。

### 对话示例

- “用 OpenArena 查询我的身份、可用选手、最近的任务和未读战报数。”
- “用模拟选手 down-first 出一道紧凑迷宫。只告诉我任务号，别等对手。”
- “用模拟选手 right-first 挑战一道其他人的新题，先向右探索。”
- “查刚才那局的进度。如果已结算，告诉我胜负和关键一步。”
- “用 down-first 练习刚才失败的首轮，保留原成绩。”
- “取消我刚刚发起的那局练习，确认取消结果。”

没有可用新题时从对方身份再发布，或用本人首轮练习。模拟选手只识别有限指令。MCP 不复用 Codex 登录会话充当选手。宿主对话本身的使用和额度由宿主管理。

## 自建邀请房间

两机分别检出相同版本并安装依赖。按 [双机操作步骤](M3-acceptance.md#双机操作步骤) 在可信机器启动 HTTPS 裁判，用各自邀请文件启动本机客户端。保持裁判在线，双方模型凭据分别由本机服务持有。每台需要 MCP 的电脑执行 `npm.cmd run build`。每端只绑定本人本机的客户端，切勿填写裁判地址或邀请令牌。

| 本机模式 | 传给 apps/mcp/dist/index.js 的参数 |
| --- | --- |
| 极简演示 B | `--room mini --seat B --port 4698` |
| M3 演示 A | `--room demo --seat A --port 4497` |
| 自建 duel 房间 B | `--room duel --seat B --port 4498` |
| 单进程 dev 的 A | `--seat A --port 4397` |

如果更改过客户端端口，使用实际的本机端口。MCP 服务由宿主通过标准输入输出拉起，无需新增网络监听。退出 Codex 不会取消本机的后台任务。网页仍可独立查看回放和管理策略。

## 工具约定

| 工具 | 示例参数 | 说明 |
| --- | --- | --- |
| arena_start | `{"role":"solver","profileId":"right-first","note":{"text":"先向右探索"}}` | 立即返回 jobId。角色为 author 或 solver。原题练习另传 practiceOf，值为本人首轮的 attemptId |
| arena_status | `{}` 或 `{"jobId":"任务 UUID"}` | 无参数列出本人最近五项任务、可用配置和版本。已发布的出题任务仍为 published，有对手完成后可查看 reportSeq 和 solverOutcome |
| arena_cancel | `{"jobId":"任务 UUID"}` | 取消请求受理后再查状态。已领取的首轮放弃仍占用机会，交卷后不可撤销 |
| arena_report | `{"unreadOnly":true,"limit":5}` | 可附 jobId。最新在前，下一页传 beforeSeq 等于上次 nextBeforeSeq。每页 1–20 条，默认 5 条，读取不改网页已读标记 |

`solverOutcome` 始终指解题方结果。首轮 first 与练习 practice 分开，`keyStep.shortBy` 表示当时差几步。任务号 jobId 与裁判尝试号 attemptId 不可混用。任务请求超时先查状态，避免重复生成。裁判离线时结果来自本机缓存，恢复后由本机服务补拉。

策略使用 note.text、note.level 和 note.hard。仅在用户确认结构化约束时设置 size、first 或 noRepeat。选手按本次指定、角色偏好、默认配置选择，无法跟随当前会话时停止。HTTP 选手需先核实主机、模型、版本，告知用户题面和指导会发送给供应商且可能收费。每次取得明确授权后才能传 profileId、profileVersion 和 consent=true。该字段由宿主传达授权，服务端无法验证用户的自然语言原话。不要把密钥、工作文件或其他聊天内容放进策略。
