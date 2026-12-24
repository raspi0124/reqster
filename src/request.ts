import type { Environment, RequestDraft, Result, Row } from "./model";
export class RequestError extends Error {
  constructor(
    public code: string,
    public detail = "",
  ) {
    super(code);
  }
}
export function expand(text: string, env?: Environment) {
  const values = new Map(
    env?.variables.filter((r) => r.enabled).map((r) => [r.key, r.value]),
  );
  return text.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (_, key) => {
    if (!values.has(key)) throw new RequestError("undefinedVariable", key);
    return values.get(key)!;
  });
}
export function prepare(d: RequestDraft, env?: Environment) {
  const x = (v: string) => expand(v, env);
  let url: URL;
  try {
    url = new URL(x(d.url));
  } catch (e) {
    if (e instanceof RequestError) throw e;
    throw new RequestError("invalidUrl");
  }
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.hostname.includes("*")
  )
    throw new RequestError("invalidUrl");
  for (const r of d.query.filter((r) => r.enabled && r.key))
    url.searchParams.append(x(r.key), x(r.value));
  const headers = new Headers();
  for (const r of d.headers.filter((r) => r.enabled && r.key)) {
    const key = x(r.key);
    if (
      /^(host|cookie2?|content-length|origin|referer|connection|accept-encoding|accept-charset|access-control-request-.*|date|dnt|expect|keep-alive|te|trailer|transfer-encoding|upgrade|via|proxy-.*|sec-.*)$/i.test(
        key,
      )
    )
      throw new RequestError("forbiddenHeader", key);
    headers.append(key, x(r.value));
  }
  if (d.auth === "bearer") headers.set("Authorization", `Bearer ${x(d.token)}`);
  if (d.auth === "basic") {
    const bytes = new TextEncoder().encode(`${x(d.username)}:${x(d.password)}`);
    headers.set(
      "Authorization",
      `Basic ${btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(""))}`,
    );
  }
  let body: BodyInit | undefined;
  const fields = d.fields.filter((r) => r.enabled && r.key);
  const pair = (r: Row) => [x(r.key), x(r.value)] as [string, string];
  if (!["GET", "HEAD"].includes(d.method)) {
    if (d.bodyType === "json") {
      body = x(d.body);
      try {
        JSON.parse(body);
      } catch {
        throw new RequestError("invalidJson");
      }
      if (!headers.has("content-type"))
        headers.set("content-type", "application/json");
    }
    if (d.bodyType === "text") {
      body = x(d.body);
      if (!headers.has("content-type"))
        headers.set("content-type", "text/plain;charset=UTF-8");
    }
    if (d.bodyType === "urlencoded") {
      body = new URLSearchParams(fields.map(pair));
      if (!headers.has("content-type"))
        headers.set(
          "content-type",
          "application/x-www-form-urlencoded;charset=UTF-8",
        );
    }
    if (d.bodyType === "multipart") {
      const form = new FormData();
      for (const r of fields) {
        if (r.kind === "file") {
          if (!r.file) throw new RequestError("missingFile", r.key);
          form.append(x(r.key), r.file);
        } else form.append(...pair(r));
      }
      body = form;
      headers.delete("content-type");
    }
  }
  if (!Number.isFinite(d.timeout) || d.timeout < 100 || d.timeout > 300000)
    throw new RequestError("invalidTimeout");
  return {
    url: url.href,
    init: {
      method: d.method,
      headers,
      body,
      credentials: d.cookies ? "include" : "omit",
      redirect: "error",
    } as RequestInit,
  };
}
export const MAX_BYTES = 5 * 1024 * 1024;
export function formatBody({ body, size }: Pick<Result, "body" | "size">) {
  if (size > 1024 * 1024) return body;
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {
    return body; // Plain text remains raw.
  }
  // Indentation grows with nesting, so estimate the formatted length first.
  let length = body.length;
  let depth = 0;
  let quoted = false;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (quoted && c === "\\") i++;
    else if (c === '"') quoted = !quoted;
    else if (!quoted && "[]{},".includes(c)) {
      if (c === "[" || c === "{") depth++;
      if (c === "]" || c === "}") depth--;
      length += 1 + 2 * depth;
      if (length > MAX_BYTES) return body;
    }
  }
  return JSON.stringify(value, null, 2);
}
export async function execute(
  prepared: ReturnType<typeof prepare>,
  signal: AbortSignal,
): Promise<Result> {
  const start = performance.now();
  const res = await fetch(prepared.url, { ...prepared.init, signal });
  const reader = res.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0,
    truncated = false;
  if (reader) {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const remaining = MAX_BYTES - size;
        if (value.length > remaining) {
          chunks.push(value.slice(0, remaining));
          size += remaining;
          truncated = true;
          await reader.cancel();
          break;
        }
        chunks.push(value);
        size += value.length;
      }
    } finally {
      reader.releaseLock();
    }
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return {
    status: res.status,
    statusText: res.statusText,
    duration: Math.round(performance.now() - start),
    size,
    headers: [...res.headers.entries()],
    body: new TextDecoder().decode(bytes),
    truncated,
    url: res.url,
  };
}
