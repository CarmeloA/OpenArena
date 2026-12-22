import { join } from "node:path";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { generate } from "selfsigned";
import {
  inviteSchema,
  roomSchema,
  isPrivateHost,
  type Room,
  type Invitation,
} from "@openarena/protocol/room";
import { createReferee } from "./index.js";
import { SqliteStorage } from "./storage.js";
import { RoomAccess } from "./access.js";

export async function prepareRoom(
  dir: string,
  name: string,
  host: string,
  port: number,
) {
  if (
    !isPrivateHost(host) ||
    !roomSchema.shape.name.safeParse(name).success ||
    !roomSchema.shape.port.safeParse(port).success
  )
    throw Error("请指定回环或私网 IPv4 地址、1024–65535 端口和有效房间名");
  mkdirSync(dir, { recursive: true });
  const config = join(dir, "host.json"),
    filename = join(dir, "arena.sqlite");
  if (!existsSync(config)) {
    const pair = await generate(
      [{ name: "commonName", value: "OpenArena " + name }],
      {
        keyType: "ec",
        curve: "P-256",
        algorithm: "sha256",
        notBeforeDate: new Date(Date.now() - 300000),
        extensions: [
          { name: "basicConstraints", cA: false },
          { name: "keyUsage", digitalSignature: true },
          { name: "extKeyUsage", serverAuth: true },
          { name: "subjectAltName", altNames: [{ type: 7, ip: host }] },
        ],
      },
    );
    const room: Room = { name, host, port, id: randomUUID(), cert: pair.cert };
    writeFileSync(config, JSON.stringify({ room, key: pair.private }), {
      mode: 0o600,
      flag: "wx",
    });
  }
  const stored = JSON.parse(readFileSync(config, "utf8"));
  const room = roomSchema.parse(stored.room);
  if (room.host !== host || room.name !== name || room.port !== port)
    throw Error("已有房间绑定其他地址，请沿用原参数或使用新房间名");
  const db = new SqliteStorage(filename);
  const invitations: Invitation[] = [];
  try {
    const access = new RoomAccess(db, room);
    for (const seat of ["A", "B"] as const) {
      const path = join(dir, seat + ".invite.json");
      const previous = existsSync(path)
        ? inviteSchema.parse(JSON.parse(readFileSync(path, "utf8")))
        : undefined;
      const invite = access.issue(seat, Date.now(), previous);
      if (invite) {
        invitations.push(invite);
        writeFileSync(path, JSON.stringify(invite), { mode: 0o600 });
      }
    }
  } finally {
    db.close();
  }
  return {
    room,
    invitations,
    app: createReferee({
      filename,
      hosted: { room, key: stored.key },
      sessions: new Map(),
    }),
  };
}
