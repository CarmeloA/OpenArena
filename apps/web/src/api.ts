import { useEffect, useState } from "react";
import type { State } from "@openarena/strategy";
const token = location.hash.slice(1) || sessionStorage.getItem("arena");
if (token) {
  sessionStorage.setItem("arena", token);
  history.replaceState(null, "", location.pathname);
}
export async function request<T = unknown>(
  path: string,
  data?: object,
  signal?: AbortSignal,
): Promise<T> {
  const res = await fetch("/local/" + path, {
    method: data ? "POST" : "GET",
    headers: {
      authorization: "Bearer " + token,
      ...(data ? { "Content-Type": "application/json" } : {}),
    },
    ...(data ? { body: JSON.stringify(data) } : {}),
    ...(signal ? { signal } : {}),
  });
  if (!res.ok) throw new Error((await res.json()).message || "请求失败");
  return (path.startsWith("events") ? res : await res.json()) as T;
}
export function useArena() {
  const [state, set] = useState<State>();
  const [error, fail] = useState("");
  useEffect(() => {
    const controller = new AbortController(),
      signal = controller.signal;
    let seq = 0;
    async function refresh() {
      const next = await request<State>("state", undefined, signal);
      seq = next.cursor;
      set(next);
      fail("");
    }
    async function connect() {
      while (!signal.aborted) {
        try {
          if (!seq) await refresh();
          const res = await request<Response>(
            "events?after=" + seq,
            undefined,
            signal,
          );
          fail("");
          const reader = res
            .body!.pipeThrough(new TextDecoderStream())
            .getReader();
          let buffer = "";
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += value;
            const blocks = buffer.split("\n\n");
            buffer = blocks.pop()!;
            if (blocks.some((b) => Number(/^id: (\d+)/.exec(b)?.[1]) > seq))
              await refresh();
          }
        } catch (e) {
          if (signal.aborted) return;
          fail(e instanceof Error ? e.message : "正在重新连接");
        }
        await new Promise((r) => setTimeout(r, 1500));
      }
    }
    if (token) void connect();
    else fail("请从本机双身份入口打开，或使用开发终端中的身份链接。");
    return () => controller.abort();
  }, []);
  return { state, error };
}
