import { createHash, randomBytes, randomUUID } from "node:crypto";
import { ArenaError } from "@openarena/protocol";
import {
  exchangeSchema,
  type Invitation,
  type Room,
} from "@openarena/protocol/room";
import type { Storage } from "./storage.js";

const hash = (s: string) => createHash("sha256").update(s).digest("hex");
type Seat = {
  seat: "A" | "B";
  user_id: string;
  invite_digest: string | null;
  expires: number;
  session_digest: string | null;
  room_id: string;
};
export class RoomAccess {
  constructor(
    private db: Storage,
    readonly room: Room,
  ) {
    const existing = db.get<Seat>("SELECT * FROM room_seats LIMIT 1");
    if (existing && existing.room_id !== room.id)
      throw Error("房间与裁判库不匹配");
  }
  // Only the host process can mint an invitation. Never expose this over HTTP.
  issue(
    seat: Seat["seat"],
    now: number,
    previous?: Invitation,
  ): Invitation | undefined {
    return this.db.transaction(() => {
      const row = this.db.get<Seat>(
        "SELECT * FROM room_seats WHERE seat=?",
        seat,
      );
      if (row?.session_digest) return;
      if (
        previous &&
        row &&
        row.expires > now &&
        previous.room.id === this.room.id &&
        row.invite_digest === hash(previous.token)
      )
        return { ...previous, room: this.room, expires: row.expires, seat };
      const token = randomBytes(32).toString("base64url"),
        expires = now + 86400000;
      this.db.run(
        "INSERT OR REPLACE INTO room_seats(seat,room_id,invite_digest,expires,user_id) VALUES(?,?,?,?,?)",
        seat,
        this.room.id,
        hash(token),
        expires,
        randomUUID(),
      );
      return { room: this.room, seat, token, expires };
    });
  }
  exchange(body: unknown, now: number) {
    const value = exchangeSchema.safeParse(body);
    const denied = new ArenaError("INVITE", "邀请无效、已使用或已过期", 403);
    if (!value.success || value.data.roomId !== this.room.id) throw denied;
    const { token, session } = value.data;
    return this.db.transaction(() => {
      const row = this.db.get<Seat>(
        "SELECT * FROM room_seats WHERE invite_digest=? AND expires>?",
        hash(token),
        now,
      );
      if (!row || token === session || this.authenticate(session)) throw denied;
      this.db.run(
        "UPDATE room_seats SET invite_digest=NULL,session_digest=? WHERE seat=?",
        hash(session),
        row.seat,
      );
      return { roomId: this.room.id, seat: row.seat };
    });
  }
  authenticate(session: string) {
    return this.db.get<Seat>(
      "SELECT * FROM room_seats WHERE session_digest=? AND room_id=?",
      hash(session),
      this.room.id,
    );
  }
}
