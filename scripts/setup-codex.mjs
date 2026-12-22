import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { registration } from "./codex-host.mjs";
const config = registration("mini", "B", 4698);
const path = resolve(".codex/config.toml");
if (existsSync(path)) {
  if (!readFileSync(path, "utf8").includes(config.trim())) {
    console.error(
      "已有项目配置，未修改。请检查是否已有同名服务并合并以下配置。\n" + config,
    );
    process.exitCode = 1;
  } else console.log("已配置本项目的 OpenArena。");
} else {
  mkdirSync(resolve(".codex"), { recursive: true });
  writeFileSync(path, config, { flag: "wx" });
  console.log("已生成本项目配置", path, "· mini 房间 B 席");
}
