import { describe, it, expect, afterEach, vi } from "vitest";
import {
  clearHistoryFields,
  fresh,
  historyRequest,
  initial,
  row,
  sanitized,
  type Environment,
} from "../src/model";
import {
  prepare,
  execute,
  expand,
  formatBody,
  MAX_BYTES,
} from "../src/request";
const request = () => ({ ...fresh(), url: "https://example.test/path" });
const env: Environment = {
  id: "dev",
  name: "dev",
  variables: [
    { ...row(), key: "host", value: "example.test" },
    { ...row(), key: "value", value: "日本語" },
  ],
};
afterEach(() => vi.unstubAllGlobals());
describe("request construction", () => {
  it("encodes repeated query parameters without losing existing ones", () => {
    const d = request();
    d.url += "?q=old";
    d.query = [
      { ...row(), key: "q", value: "hello & world" },
      { ...row(), enabled: false, key: "ignored", value: "x" },
    ];
    expect(new URL(prepare(d).url).searchParams.getAll("q")).toEqual([
      "old",
      "hello & world",
    ]);
  });
  it.each(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"])(
    "supports %s",
    (method) =>
      expect(prepare({ ...request(), method }).init.method).toBe(method),
  );
  it("expands URL, query, header, body and credentials", () => {
    const d = {
      ...request(),
      method: "POST",
      url: "https://{{host}}",
      query: [{ ...row(), key: "q", value: "{{value}}" }],
      headers: [{ ...row(), key: "X-Test", value: "{{host}}" }],
      bodyType: "json" as const,
      body: '{"value":"{{value}}"}',
      auth: "bearer" as const,
      token: "{{host}}",
    };
    const p = prepare(d, env);
    expect(new URL(p.url).searchParams.get("q")).toBe("日本語");
    expect((p.init.headers as Headers).get("X-Test")).toBe("example.test");
    expect(p.init.body).toBe('{"value":"日本語"}');
    expect((p.init.headers as Headers).get("Authorization")).toBe(
      "Bearer example.test",
    );
  });
  it("rejects undefined variables", () =>
    expect(() => expand("{{missing}}", env)).toThrow("undefinedVariable"));
  it.each([
    "file:///tmp/a",
    "ftp://example.test",
    "https://user:pass@example.test",
    "no url",
    "https://*.example.test",
    "https://%2A.example.test",
  ])("rejects invalid URL %s", (url) =>
    expect(() => prepare({ ...request(), url })).toThrow("invalidUrl"),
  );
  it("rejects invalid JSON and timeout", () => {
    expect(() =>
      prepare({ ...request(), method: "POST", bodyType: "json", body: "{" }),
    ).toThrow("invalidJson");
    expect(() => prepare({ ...request(), timeout: 0 })).toThrow(
      "invalidTimeout",
    );
  });
  it("ignores body for GET and HEAD", () => {
    for (const method of ["GET", "HEAD"])
      expect(
        prepare({ ...request(), method, bodyType: "json", body: "invalid" })
          .init.body,
      ).toBeUndefined();
  });
  it("encodes UTF-8 Basic auth", () => {
    const p = prepare({
      ...request(),
      auth: "basic",
      username: "日本",
      password: "pass",
    });
    expect((p.init.headers as Headers).get("Authorization")).toBe(
      "Basic 5pel5pysOnBhc3M=",
    );
  });
  it("encodes form fields", () => {
    const p = prepare({
      ...request(),
      method: "POST",
      bodyType: "urlencoded",
      fields: [{ ...row(), key: "a", value: "a & b" }],
    });
    expect(p.init.body?.toString()).toBe("a=a+%26+b");
  });
  it("preserves multipart files and lets fetch set the boundary", () => {
    const file = new File(["hello"], "hello.txt");
    const p = prepare({
      ...request(),
      method: "POST",
      bodyType: "multipart",
      fields: [{ ...row(), key: "upload", kind: "file", file }],
      headers: [{ ...row(), key: "Content-Type", value: "invalid" }],
    });
    expect((p.init.body as FormData).get("upload")).toBeInstanceOf(File);
    expect((p.init.headers as Headers).has("content-type")).toBe(false);
  });
  it("requires reselecting absent files", () =>
    expect(() =>
      prepare({
        ...request(),
        method: "POST",
        bodyType: "multipart",
        fields: [{ ...row(), key: "f", kind: "file" }],
      }),
    ).toThrow("missingFile"));
  it("rejects browser-controlled headers", () =>
    expect(() =>
      prepare({
        ...request(),
        headers: [{ ...row(), key: "Cookie", value: "a=b" }],
      }),
    ).toThrow("forbiddenHeader"));
  it("omits cookies by default and supports explicit opt-in", () => {
    expect(prepare(request()).init.credentials).toBe("omit");
    expect(prepare({ ...request(), cookies: true }).init.credentials).toBe(
      "include",
    );
  });
  it("blocks redirects rather than expanding access implicitly", () =>
    expect(prepare(request()).init.redirect).toBe("error"));
});
describe("local data privacy", () => {
  it("removes credentials, known and marked secrets, raw bodies, and files", () => {
    const d = {
      ...request(),
      url: "https://user:pass@example.test/?api_key=secret&normal=ok",
      username: "u",
      password: "p",
      token: "t",
      body: "secret body",
      headers: [
        { ...row(), key: "Authorization", value: "Bearer key" },
        { ...row(), key: "X-Custom", value: "secret", secret: true },
        { ...row(), key: "Accept", value: "application/json" },
      ],
      query: [{ ...row(), key: "token", value: "secret" }],
      fields: [{ ...row(), key: "upload", file: new File(["x"], "x.txt") }],
    };
    const s = sanitized(d);
    expect(s.url).not.toContain("secret");
    expect(s.url).not.toContain("user");
    expect(s.password + s.token + s.username + s.body).toBe("");
    expect(s.headers.map((r) => r.value)).toEqual(["", "", "application/json"]);
    expect(s.query[0].value).toBe("");
    expect(s.fields[0].file).toBeUndefined();
    expect(d.token).toBe("t");
  });
  it("redacts URL secrets even with an unresolved base URL", () =>
    expect(
      sanitized({ ...request(), url: "{{base}}/x?token=secret&x=ok" }).url,
    ).toBe("{{base}}/x?token=&x=ok"));
  it("preserves URL template syntax on save", () =>
    expect(
      sanitized({
        ...request(),
        url: "https://example.test/{{id}}?q={{value}}",
      }).url,
    ).toBe("https://example.test/{{id}}?q={{value}}"));
  it("includes secrets only when explicitly requested; never persists files", () => {
    const d = {
      ...request(),
      token: "secret",
      body: "body",
      fields: [{ ...row(), key: "file", file: new File(["x"], "x.txt") }],
    };
    const s = sanitized(d, true);
    expect(s.token).toBe("secret");
    expect(s.body).toBe("body");
    expect(s.fields[0].file).toBeUndefined();
  });
});
describe("saved names, URLs, and history", () => {
  const values = (keys: string[]) =>
    sanitized({
      ...request(),
      query: keys.map((key) => ({ ...row(), key, value: "v" })),
    }).query.map((r) => r.value);
  it("matches whole short words and longer names", () => {
    const matched =
      "passwd pwd key sig signature session sid jwt code accessKey AWSKey auth_code sessionId";
    expect(values(matched.split(" ")).join("")).toBe("");
    const kept = "monkey keyboard design inside barcode encoded page";
    expect(values(kept.split(" "))).toEqual(Array(7).fill("v"));
    expect(
      sanitized({ ...request(), url: "https://example.test/?sig=a&page=2" })
        .url,
    ).toBe("https://example.test/?sig=&page=2");
  });
  it.each([
    ["HTTPS://user:pass@host.test/a", "HTTPS://host.test/a"],
    ["https://user:p@ss@host.test/a@b", "https://host.test/a@b"],
    ["https://user:p/a#s?s@host.test/a", "https://host.test/a"],
    ["https://user:p@ss@{{host}}/{{id}}", "https://{{host}}/{{id}}"],
    ["{{scheme}}://user:pass@host.test/a@b", "{{scheme}}://host.test/a@b"],
    ["https://host.test/a@b?q=c@d", "https://host.test/a@b?q=c@d"],
    ["{{base}}/a@b?u=https://c@d", "{{base}}/a@b?u=https://c@d"],
  ])("keeps only the address of %s", (url, expected) =>
    expect(sanitized({ ...request(), url }).url).toBe(expected),
  );
  it("keeps form field names but not values in history", () => {
    const fields = [{ ...row(), key: "comment", value: "hello" }];
    const d = { ...request(), fields };
    expect(historyRequest(d).fields).toEqual([{ ...fields[0], value: "" }]);
    expect(sanitized(d).fields).toEqual(fields);
  });
  it("clears only form values from existing history", () => {
    const d = {
      ...request(),
      query: [{ ...row(), key: "page", value: "2" }],
      fields: [{ ...row(), key: "comment", value: "hello" }],
    };
    const entry = { id: "1", at: "2026-01-01", request: d, summary: "200" };
    const data = { ...initial(), requests: [d], history: [entry] };
    const cleared = clearHistoryFields(data);
    expect(cleared).toEqual({
      ...data,
      history: [
        {
          ...entry,
          request: { ...d, fields: [{ ...d.fields[0], value: "" }] },
        },
      ],
    });
    expect(clearHistoryFields(cleared)).toBe(cleared);
  });
});
describe("response formatting", () => {
  const format = (body: string) => formatBody({ body, size: body.length });
  it("formats JSON and leaves other text unchanged", () => {
    expect(format('{"a":["[\\"{",1]}')).toBe(
      '{\n  "a": [\n    "[\\"{",\n    1\n  ]\n}',
    );
    expect(format("plain")).toBe("plain");
  });
  it("leaves large or deeply nested JSON unchanged", () => {
    const large = JSON.stringify(["x".repeat(1024 * 1024)]);
    expect(format(large)).toBe(large);
    const deep = "[".repeat(5000) + "]".repeat(5000);
    expect(format(deep)).toBe(deep);
  });
});
describe("response reading", () => {
  it("retains HTTP errors and headers as responses", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response('{"error":true}', {
          status: 422,
          headers: { "X-Test": "yes" },
        }),
      ),
    );
    const r = await execute(prepare(request()), new AbortController().signal);
    expect(r.status).toBe(422);
    expect(r.headers).toContainEqual(["x-test", "yes"]);
    expect(r.body).toBe('{"error":true}');
  });
  it("stops at 5 MiB and cancels the stream", async () => {
    let cancelled = false;
    const stream = new ReadableStream({
      pull(c) {
        c.enqueue(new Uint8Array(MAX_BYTES + 1).fill(65));
      },
      cancel() {
        cancelled = true;
      },
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(stream)));
    const r = await execute(prepare(request()), new AbortController().signal);
    expect(r.size).toBe(MAX_BYTES);
    expect(r.truncated).toBe(true);
    expect(cancelled).toBe(true);
  });
  it("does not truncate an exactly 5 MiB response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(new Uint8Array(MAX_BYTES))),
    );
    const r = await execute(prepare(request()), new AbortController().signal);
    expect(r.truncated).toBe(false);
  });
});
