import http from "node:http";
export function makeServer() {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://test");
      if (url.pathname === "/set-cookie") {
        res.setHeader(
          "Set-Cookie",
          "reqster_session=test-session; Path=/; HttpOnly; SameSite=Lax",
        );
        res.end("Cookie set");
        return;
      }
      if (url.pathname === "/redirect") {
        res.writeHead(302, { Location: "/echo" });
        res.end();
        return;
      }
      if (url.pathname === "/large") {
        res.end("x".repeat(5 * 1024 * 1024 + 1));
        return;
      }
      if (url.pathname === "/slow")
        await new Promise((r) => setTimeout(r, 5000));
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = Buffer.concat(chunks).toString();
      const record = {
        method: req.method,
        path: url.pathname,
        query: [...url.searchParams],
        headers: req.headers,
        body,
      };
      calls.push(record);
      res.setHeader("Content-Type", "application/json");
      res.setHeader("X-Reqster-Test", "verified");
      res.statusCode = url.pathname === "/error" ? 422 : 200;
      res.end(JSON.stringify(record));
    } catch (e) {
      if (e.code !== "ECONNRESET") console.error(e);
      res.destroy();
    }
  });
  return { server, calls };
}
