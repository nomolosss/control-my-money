import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defaultDatabasePath, openDatabase, type DB } from "./lib/db.ts";
import { ApiError } from "./lib/errors.ts";
import { route } from "./lib/router.ts";
import { sqliteSql } from "./lib/sql.ts";

// shortcut: no auth and no CORS, the process listens on 127.0.0.1 only

const BODY_LIMIT = 15 * 1024 * 1024;
const SKIP_HEADERS = new Set(["connection", "content-length", "host", "keep-alive", "transfer-encoding", "upgrade"]);

export function startServer(db: DB, port = Number(process.env.PORT) || 3000) {
  const sql = sqliteSql(db);
  const server = createServer(async (req, res) => {
    try {
      const body = await readBody(req);
      const response = await route(sql, toRequest(req, body));
      await writeResponse(res, response);
    } catch (error) {
      if (error instanceof ApiError) send(res, error.status, { error: error.message });
      else {
        console.error(error);
        send(res, 500, { error: "internal error" });
      }
    }
  });

  return new Promise<{ port: number; close: () => Promise<void> }>((resolveListen) => {
    server.listen(port, "127.0.0.1", () => {
      const address = server.address();
      const actual = typeof address === "object" && address ? address.port : port;
      resolveListen({
        port: actual,
        close: () =>
          new Promise((done, reject) => {
            server.close((error) => (error ? reject(error) : done()));
          }),
      });
    });
  });
}

function toRequest(req: IncomingMessage, body: Buffer): Request {
  const url = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`);
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value == null || SKIP_HEADERS.has(key)) continue;
    if (Array.isArray(value)) {
      for (const part of value) headers.append(key, part);
    } else {
      headers.set(key, value);
    }
  }
  const method = req.method || "GET";
  if (method === "GET" || method === "HEAD") return new Request(url, { method, headers });
  return new Request(url, { method, headers, body });
}

async function writeResponse(res: ServerResponse, response: Response) {
  const payload = Buffer.from(await response.arrayBuffer());
  const headers: Record<string, string> = {};
  response.headers.forEach((value, key) => {
    headers[key] = value;
  });
  if (!headers["content-length"]) headers["content-length"] = String(payload.length);
  res.writeHead(response.status, headers);
  res.end(payload);
}

function send(res: ServerResponse, status: number, body: unknown) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolveBody, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > BODY_LIMIT) {
        reject(new ApiError(413, "file is too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolveBody(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isMain) {
  const db = openDatabase(defaultDatabasePath());
  const { port } = await startServer(db);
  console.log(`listening on http://127.0.0.1:${port}`);
}
