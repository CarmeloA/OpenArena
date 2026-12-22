import { randomBytes, X509Certificate } from "node:crypto";
import { request } from "node:https";
import { checkServerIdentity } from "node:tls";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
} from "node:fs";
import { join } from "node:path";
import { ArenaError } from "@openarena/protocol";
import {
  connectionSchema,
  membershipSchema,
  type Connection,
  type Invitation,
  type Room,
} from "@openarena/protocol/room";

type Response = { status: number; data: unknown; serverTime: number };
export type Transport = (
  room: Room,
  path: string,
  headers: Record<string, string>,
  payload?: object,
) => Promise<Response>;

export const transmit: Transport = (room, path, headers, payload) =>
  new Promise((resolve, reject) => {
    const cert = new X509Certificate(room.cert);
    const signal = AbortSignal.timeout(3500);
    const req = request(
      {
        hostname: room.host,
        port: room.port,
        path,
        agent: false,
        ca: room.cert,
        rejectUnauthorized: true,
        minVersion: "TLSv1.2",
        signal,
        checkServerIdentity: (host, peer) =>
          checkServerIdentity(host, peer) ??
          (peer.raw.equals(cert.raw) ? undefined : new Error("房间证书不匹配")),
        method: payload ? "POST" : "GET",
        headers: {
          ...headers,
          ...(payload ? { "content-type": "application/json" } : {}),
        },
      },
      (res) => {
        let raw = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          raw += chunk;
          if (raw.length > 524288) res.destroy(new Error("响应过大"));
        });
        res.on("error", reject);
        res.on("end", () => {
          try {
            resolve({
              status: res.statusCode ?? 500,
              data: JSON.parse(raw),
              serverTime: Number(res.headers["x-arena-time"]),
            });
          } catch {
            reject(new Error("无效裁判响应"));
          }
        });
      },
    );
    req.on("error", reject);
    req.end(payload ? JSON.stringify(payload) : undefined);
  });

export class Remote {
  constructor(
    readonly connection: Connection,
    private transport: Transport = transmit,
  ) {}
  async call(
    path: string,
    payload?: object,
    headers: Record<string, string> = {},
  ) {
    const { room, session } = this.connection;
    let result: Response;
    const before = Date.now();
    try {
      result = await this.transport(
        room,
        path,
        { ...headers, authorization: "Bearer " + session },
        payload,
      );
    } catch {
      throw new ArenaError(
        "OFFLINE",
        "无法连接已验证的房间裁判，请检查网络、地址和证书",
        503,
      );
    }
    if (result.status < 200 || result.status >= 300) {
      const err = result.data as { code?: string; message?: string };
      throw new ArenaError(
        err?.code ?? "REFEREE",
        "裁判：" + (err?.message ?? "请求失败"),
        result.status,
      );
    }
    return { data: result.data, offset: before - result.serverTime };
  }
  async join(token: string) {
    const { room, seat, session } = this.connection;
    const reply = await this.call("/v1/join", {
      roomId: room.id,
      session,
      token,
    });
    const member = membershipSchema.parse(reply.data);
    if (member.roomId !== room.id || member.seat !== seat)
      throw new ArenaError("ROOM", "邀请身份不匹配");
  }
}

export const secret = () => randomBytes(32).toString("base64url");

// Persist the proposed random session before exchanging the invitation.
// If the join reply is lost, /me proves ownership without consuming a second seat.
export async function connect(
  dir: string,
  invitation?: Invitation,
): Promise<Connection> {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "connection.json"),
    pending = join(dir, "joining.json");
  const load = (file: string) =>
    connectionSchema.parse(JSON.parse(readFileSync(file, "utf8")));
  const existing = existsSync(path);
  if (!existing && !invitation)
    throw Error("尚未加入，请用 --invite 指定本人邀请文件");
  const connection = existing
    ? load(path)
    : existsSync(pending)
      ? load(pending)
      : {
          room: invitation!.room,
          seat: invitation!.seat,
          session: secret(),
        };
  if (
    invitation &&
    (invitation.seat !== connection.seat ||
      JSON.stringify(invitation.room) !== JSON.stringify(connection.room))
  )
    throw Error("本地身份已绑定另一个房间，请使用不同的本地存储目录");
  if (existing) return connection;
  const client = new Remote(connection);
  if (existsSync(pending)) {
    try {
      const info = membershipSchema.parse((await client.call("/v1/me")).data);
      if (info.roomId !== connection.room.id || info.seat !== connection.seat)
        throw Error("本地身份不匹配");
      renameSync(pending, path);
      return connection;
    } catch (e) {
      if (!(e instanceof ArenaError && e.status === 401)) throw e;
    }
  } else
    writeFileSync(pending, JSON.stringify(connection), {
      flag: "wx",
      mode: 0o600,
    });
  await client.join(invitation!.token);
  renameSync(pending, path);
  return connection;
}
