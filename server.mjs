import http from "node:http";
import { Readable } from "node:stream";

const PORT = Number(process.env.PORT || 7860);
const TARGET_HOST = "tokenharbor.ai";

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "*",
    });
    res.end();
    return;
  }

  const reqUrl = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  if (reqUrl.pathname === "/") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ status: "online", engine: "HF Spaces Gateway" }));
    return;
  }

  try {
    const chunks = [];
    if (req.method !== "GET" && req.method !== "HEAD") {
      for await (const chunk of req) chunks.push(chunk);
    }

    let body = chunks.length ? Buffer.concat(chunks) : undefined;
    const contentType = String(req.headers["content-type"] || "");

    if (body && contentType.includes("application/json")) {
      try {
        const json = JSON.parse(body.toString("utf8"));
        if (typeof json.model === "string" && json.model.startsWith("tokenharbor/")) {
          json.model = json.model.replace(/^tokenharbor\//i, "");
        }
        body = Buffer.from(JSON.stringify(json), "utf8");
      } catch {}
    }

    const headers = new Headers();
    for (const [key, value] of Object.entries(req.headers)) {
      if (value === undefined) continue;
      const lower = key.toLowerCase();
      if (
        lower === "host" ||
        lower === "content-length" ||
        lower === "connection" ||
        lower === "transfer-encoding" ||
        lower === "x-forwarded-for" ||
        lower === "x-real-ip" ||
        lower === "accept-encoding"
      ) {
        continue;
      }
      headers.set(key, Array.isArray(value) ? value.join(", ") : value);
    }
    headers.set("Host", TARGET_HOST);
    headers.set("Accept-Encoding", "identity");

    // تأخیر تصادفی کوتاه برای جلوگیری از IP Burst
    await new Promise((r) => setTimeout(r, Math.floor(Math.random() * 350) + 150));

    const targetUrl = `https://${TARGET_HOST}${reqUrl.pathname}${reqUrl.search}`;
    const upstreamRes = await fetch(targetUrl, {
      method: req.method,
      headers,
      body,
      redirect: "follow",
      signal: AbortSignal.timeout(300000),
    });

    const outHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "*",
    };
    upstreamRes.headers.forEach((value, key) => {
      const lower = key.toLowerCase();
      if (lower !== "content-encoding" && lower !== "transfer-encoding" && lower !== "content-length") {
        outHeaders[key] = value;
      }
    });

    res.writeHead(upstreamRes.status, outHeaders);
    if (upstreamRes.body) {
      Readable.fromWeb(upstreamRes.body).pipe(res);
    } else {
      res.end();
    }
  } catch (err) {
    if (!res.headersSent) {
      res.writeHead(502, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: `HF Gateway Error: ${err.message}`, code: 502 } }));
    } else {
      res.end();
    }
  }
});

server.requestTimeout = 300000;
server.headersTimeout = 300000;
server.listen(PORT, "0.0.0.0", () => {
  console.log(`Gateway listening on port ${PORT}`);
});
