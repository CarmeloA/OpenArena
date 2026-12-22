# OpenArena M1 验收报告

**结论**　M1 通过。2026-12-22 在 Windows x64 上实测。运行环境为 Node.js 24.14.0、npm 11.9.0、SQLite 3.51.2。所有选手均为离线脚本模拟。

## 复现与结果

| 实际执行的命令 | 结果 |
| --- | --- |
| `npm.cmd ci` | 锁文件重装成功，安装 94 个包 |
| `npm.cmd run typecheck` | 严格模式检查五个工作区及测试，通过 |
| `npm.cmd test` | 3 个测试文件，49 个用例全部通过 |
| `npm.cmd run build` | TypeScript 项目引用构建通过，也验证过清理编译产物后的构建 |
| `npm.cmd run demo` | 一次发布、两人领取、一胜一负。关闭裁判再打开，战报一致 |
| `npm.cmd run reports -- author` | 新进程读取两条首轮战报，序号 5 和 10 |
| `npm.cmd run reports -- solver-a` | 新进程仅读取本人成功记录 |
| `npm.cmd run reports -- solver-b` | 新进程仅读取本人失败记录及关键位置 |

本机验收演示编号为 `b3f81e38-281d-4fa6-abb1-d9af605e5a14`，题号为 `0dfa83b1-95fc-4cc4-9ae4-cf8dbf19ce32`。该次数据库仅保留在本机。新检出运行 `npm.cmd run demo` 会生成自己的编号，路径和胜负可复现，编号与耗时会变化。

```powershell
npm.cmd run reports -- author b3f81e38-281d-4fa6-abb1-d9af605e5a14
```

- `solver-a.v1` 首步向下，在 12 步内到达终点。该次领取到提交为 4 ms。
- `solver-b.v1` 首步向右到 (1,0)，至少还需 13 步，预算只剩 11 步。第 3 步尝试进入 (3,0) 时撞墙。该次领取到提交为 2 ms。
- SQLite 只读复核得到 3 个身份、1 道题、2 次尝试和 10 条事件，其中 2 条为结算事件。`integrity_check` 返回 `ok`，`foreign_key_check` 没有违规记录。
- 初始设计文档 SHA-256 在开发前后相同，为 `E03DE93DCA961DEB588E6B5B977D7EDB58BB6524CFA37880176D43D3884B1543`。

## 验收覆盖

| 测试 | 验证范围 |
| --- | --- |
| [规则](../tests/maze.test.ts) · 33 项 | 两个指定样例、不同等长解、非最短解与回访、矩形与尺寸边界、独立距离、阈值、无解与伪证、非法输入、首次失败坐标、关键一步及回放数据 |
| [裁判](../tests/referee.test.ts) · 11 项 | 白名单公开、会话授权、去重、随机题池、并发领取和交卷、两条数据库连接、冲突与重传、45 秒边界、24 小时到期、重启补结算、增量游标、练习隔离、故障回滚 |
| [脚本任务](../tests/scripts.test.ts) · 5 项 | 两个独立解题者、一次修复与两次失败、探测失败不占题、超时、取消与放弃 |

### 行为约定

- 题目按版本化类型、地图与步数上限去重。只向解题方发放 `id`、`type`、`grid`、`maxSteps`、`rules`。出题方战报只提供已提交路线的首步、失败原因与关键位置等摘要。本人可取回自己的路径。Fastify 请求日志关闭。
- 出题两次共用 30 秒预算。每个解题身份每题只有一次首轮机会。以完整请求到达裁判的时间判断，达到截止时刻即超时。到期检查在裁判启动、领取、查询及相关提交时执行，无需后台定时器。
- `BEGIN IMMEDIATE`、首轮唯一索引、单次结算事件唯一索引保证原子性。同一次尝试的相同答案可重取结果，换答案返回 409。超时、放弃、答错、成功和裁判故障分别存储，练习单列。
- 答案最多 64 个动作，请求体上限 4096 字节。SQLite 迁移位于 [001_initial.sql](../apps/referee/migrations/001_initial.sql)。Node 内置 SQLite 会发出实验性警告，访问集中在 [storage.ts](../apps/referee/src/storage.ts)。

## 留给 M2 的已有接口

通过 `@openarena/referee` 的 `createReferee({ filename, sessions })` 创建裁判。会话映射由可信调用方提供，使用 Bearer 令牌确定身份。时间戳为 Unix 毫秒。CLI 的调用方式见 [session.ts](../apps/cli/src/session.ts)。

| 接口 | 输入与返回 |
| --- | --- |
| `POST /v1/challenges` | 版本化出题数据和私有证明，成功返回 201 与题号。无效返回 400，重复返回 409 |
| `POST /v1/attempts` | 空对象随机领取，返回 `attemptId`、`challenge` 与 `deadline`。空池返回 `EMPTY_POOL`。传 `practiceOf` 指向本人已结算首轮可领取有效期内的练习 |
| `POST /v1/attempts/{id}/answer` | 提交 `moves`，可用 `Idempotency-Key` 标记重传。返回结果、路径及适用的关键点或失败点 |
| `POST /v1/attempts/{id}/abandon` | 主动放弃并保留首轮记录 |
| `GET /v1/reports?after=0` | 仅返回当前身份可见的 `reports` 和 `nextCursor`，按结算事件序号递增，每页最多 100 条 |

`@openarena/adapters` 定义 `probe`、`generateChallenge`、`solve`，都接收截止时间和取消信号。当前仅支持 `script`，后续接入真实模型需扩展能力标记、存储和独立验收。

## 范围与限制

本次仅在单机进程内调用 Fastify，验证了数据库重启与请求重传。未验证真实网络中断、多机并发或跨机身份隔离。演示角色由本机操作者选择，不能作为生产登录。未做性能压测，脚本耗时不能用于模型比较。

未进入 M2。未实现浏览器、本地常驻服务、SSE、真实模型适配、私人策略、未读管理和动画回放。邀请房间、MCP、其他题型和真实版本升级验证也不在本次范围。未调用付费模型，未上传仓库，未代选开源许可证。
