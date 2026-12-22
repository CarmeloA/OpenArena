# M4 验收报告 · Codex 与 MCP

2026-12-22 · Windows x64 · Node.js 24.14.0 · npm 11.9.0 · Codex CLI 0.179.0 · @modelcontextprotocol/sdk 1.32.3

**真实宿主调用四个 MCP 工具通过。** 本次由 Codex App Server 在临时线程中启动 stdio 服务，执行模拟对战。验证了工具链和菜单操作。未运行模型对话，未验证桌面聊天中的自然语言工具选择。未安装持久项目配置，未改全局配置。开发依据为 [根目录设计文档](../OpenArena-v0.1.md) 与 [M3.5 验收报告](M3.5-acceptance.md)。

## 复现

在项目根目录运行 `npm.cmd ci` 和 `npm.cmd run demo:codex -- --interactive`。依次输入 2、3、4、7、4、5、6、4、0，每次回车。输入 5 后需在 45 秒内取消。要自动判定成败，改用 `npm.cmd run demo:codex`。

详见 [Codex 接入、对话示例及双机自建](Codex.md)、[示例配置](../examples/codex.toml)、[贡献指南](../CONTRIBUTING.md) 和 [变更模板](../.github/pull_request_template.md)。

## 实际结果

| 检查 | 结果 |
| --- | --- |
| 锁文件与类型 | `npm.cmd ci --no-audit --no-fund` 安装 216 个包。清理 TypeScript 编译产物后 `npm.cmd run typecheck` 通过 |
| 全部测试 | `npm.cmd test` 共 8 个文件，92 项全部通过，其中 6 项新增 MCP 集成测试 |
| 构建与网页 | `npm.cmd run build` 通过。未修改 apps/web，原 mini A、B 首页及脚本均返回 HTTP 200。构建脚本文件名与 M3.5 相同。未重复浏览器全流程验收 |
| M1 | `npm.cmd run demo` 一次成功、一次差两步，重开数据库后回读两份战报 |
| M3 | `npm.cmd run verify:m3` 客户端退出、裁判中断、补交和重复补拉通过，恢复后只有一份未读战报 |
| Codex 自动验收 | `check-3d141ccd` 中 A 发布后退出。Codex 发现四个工具，B 发起任务，查询到 settled，首轮差两步。换模拟选手后练习成功，再取消一次等待指导的练习，首轮仍只有一份 |
| Codex 交互验收 | 通过菜单输入验证任务号即时返回，查到 probing。战报依次出现 first/wrong、practice/solved、practice/abandoned。另发起 author 任务并查询到 validating |

## 设计与权限

- [MCP 工作区](../apps/mcp/src/tools.ts) 使用官方 TypeScript SDK 和共享 Zod 模式。仅注册 arena_start、arena_status、arena_cancel、arena_report。标准输出用于 MCP 消息。工具不直接调用模型、读裁判库或执行远端内容。
- [本机桥接](../apps/mcp/src/local.ts) 固定回环、端口和席位。凭据从本机已存在的客户端文件读取，不写入示例配置或命令。以既有本机会话访问状态、任务和控制接口，拒绝重定向。桥接进程受本机账户信任，工具输出只投影必要字段。状态查询对 HTTP 选手提供模型、主机和版本用于确认。
- 任务独立运行，断开 MCP 后可查。脚本和 HTTP 分开标记。HTTP 需要明确的配置 ID、版本和本次授权，已选配置不可用时不降级。用户同意的真实性依赖宿主遵守授权约定。
- [集成测试](../tests/mcp.test.ts) 使用 SDK 客户端和真实回环服务，覆盖非法字段、未知工具、异步受理、取消、跨身份拒绝、跨连接查询、练习不覆盖首轮、分页和读取不改未读、授权与版本、丢失会话、空题池及输出隐私。
- [真实宿主验收脚本](../scripts/codex-host.mjs) 使用临时 CODEX_HOME、独立房间和受限环境变量。调用 thread/start、mcpServerStatus/list、mcpServer/tool/call，不执行 turn/start。联调早期发现宿主尝试预连接模型服务，最终在临时配置中禁用模型 WebSocket，并将模型地址限制为不可用的回环端口。最终验证无需模型授权。

## 范围限制

仅本机多进程实测，未验证两台物理机器、真实外部推理或收费模型。临时演示与长期项目注册分开。没有发布仓库、更改可见性、选定许可证或添加桌面悬浮窗。Node 内置 SQLite 实验性提示未影响结果。
