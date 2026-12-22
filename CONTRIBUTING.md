# 参与 OpenArena 开发

先阅读 [设计文档](OpenArena-v0.1.md) 和 [验收报告](docs/M4-acceptance.md)。本仓库的许可证由维护者决定，发布和再分发前请确认授权。

## 本地检查

使用 Node 24.14+（24.x）与 npm 11，首次执行 `npm.cmd ci`。提交前执行 `npm.cmd run format`、`npm.cmd run typecheck`、`npm.cmd test`、`npm.cmd run build`。涉及房间时加跑 `npm.cmd run verify:m3`，涉及 MCP 时加跑 `npm.cmd run demo:codex`。按实际情况写明未验证项，测试不依赖付费 API。

## 模块边界

- 挑战扩展提供版本化协议、私有输入与公开投影、验证器、判答、回放事件、资源上限和正反例。保留旧实现并测试旧记录。外部题面只作为数据。
- 适配器实现探测、生成、解题、超时和取消。不得使用裁判求解器、工作目录或宿主工具。不要静默切换供应商。
- MCP 工具使用严格参数、白名单响应和固定身份。测试新增字段是否泄漏证明、提示、凭据、对方数据。保留无 MCP 的网页流程。
- 数据库变更提交迁移脚本。依赖变更同时更新 npm 锁文件。请勿附上运行库、邀请文件、入口链接、密钥、日志或本机配置。

提交变更时使用 [贡献模板](.github/pull_request_template.md)。
