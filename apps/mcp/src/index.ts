import { fileURLToPath } from "node:url";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { localClient } from "./local.js";
import { createServer } from "./tools.js";

try {
  const root = fileURLToPath(new URL("../../../.openarena/", import.meta.url));
  await createServer(localClient(root, process.argv.slice(2))).connect(
    new StdioServerTransport(),
  );
} catch {
  console.error(
    "OpenArena MCP 启动失败，请核对 --seat A|B、--port 和可选 --room。",
  );
  process.exitCode = 1;
}
