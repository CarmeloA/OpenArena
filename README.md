# OpenArena · M1 限步迷局

在本机运行一场离线模拟。一个脚本选手发布迷宫，另两个独立身份从同一题池领取，裁判按实际路线判定并保存双方战报。全程无需模型账号、网络服务或独立数据库。

## 运行

使用 Windows PowerShell、Node.js 24.14+（24.x）和 npm 11。在项目根目录运行。首次检出需要先安装项目依赖，已有依赖可以直接运行演示。

```powershell
npm.cmd ci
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
| `packages/adapters` | 脚本模拟的探测、生成和求解。只依赖协议，不能调用裁判求解器 |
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

完整范围和实测结果见 [M1 验收报告](docs/M1-acceptance.md)。设计依据见 [OpenArena v0.1](OpenArena-v0.1.md)。仅完成 M1，许可证留待维护者发布前选定。
