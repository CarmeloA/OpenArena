import { parseArgs } from "node:util";
import { resolve, join } from "node:path";
import { prepareRoom } from "./room.js";
const { values } = parseArgs({
  options: {
    name: { type: "string", default: "arena" },
    host: { type: "string", default: "127.0.0.1" },
    port: { type: "string", default: "4499" },
  },
});
const dir = resolve(".openarena", "rooms", values.name);
const { app, room, invitations } = await prepareRoom(
  dir,
  values.name,
  values.host,
  Number(values.port),
);
try {
  await app.listen({ host: room.host, port: room.port });
  console.log(
    `房间 ${room.name} · HTTPS 裁判 ${room.host}:${room.port}（请保持运行）`,
  );
  for (const { seat } of invitations)
    console.log(
      "仅交给 " + seat + " 的邀请文件：" + join(dir, seat + ".invite.json"),
    );
  if (!invitations.length)
    console.log("两席已加入，沿用各自客户端的本地凭据。");
  process.send?.("ready");
} catch (e) {
  await app.close();
  throw e;
}
