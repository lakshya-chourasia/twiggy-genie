import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { DatabaseSync } from "node:sqlite";
import { randomBytes, createHash, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { readFileSync } from "node:fs";
import { tools, run, profile, status } from "./commerce.js";
import { demo, restaurants } from "./catalog.js";
import { genie } from "./genie.js";
import { z } from "zod";
if (demo && process.env.NODE_ENV === "production")
  throw Error("Run npm run seed");
const db = new DatabaseSync(process.env.DB_PATH || "twiggy.db");
db.exec(
  "CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,email TEXT UNIQUE,salt TEXT,secret BLOB,session TEXT UNIQUE,expiry INTEGER,state TEXT NOT NULL)",
);
const hash = (x) => createHash("sha256").update(x).digest("hex");
const random = () => randomBytes(32).toString("hex");
const json = Response.json.bind(Response);
async function authenticate(path, b) {
  let email = null,
    salt = random(),
    secret = null,
    id;
  if (path !== "/api/eval/token") {
    email = z.string().email().max(200).parse(b.email).toLowerCase();
    const row = db.prepare("SELECT * FROM users WHERE email=?").get(email);
    salt = row?.salt ?? salt;
    secret = await promisify(scrypt)(
      z.string().min(10).max(128).parse(b.password),
      salt,
      64,
    );
    if (path === "/api/login") {
      if (!row || !timingSafeEqual(row.secret, secret))
        return json({ error: "Invalid login" }, { status: 401 });
      id = row.id;
    } else if (row)
      return json({ error: "Email already registered" }, { status: 409 });
  }
  const token = random(),
    expiry = Date.now() + 86400000;
  if (id)
    db.prepare("UPDATE users SET session=?,expiry=? WHERE id=?").run(
      hash(token),
      expiry,
      id,
    );
  else
    db.prepare(
      "INSERT INTO users(email,salt,secret,session,expiry,state) VALUES(?,?,?,?,?,?)",
    ).run(
      email,
      salt,
      secret,
      hash(token),
      expiry,
      JSON.stringify({ profile: profile.parse(b), lines: [], orders: [] }),
    );
  return json({ token });
}
function access(token, fn) {
  const row = db
    .prepare("SELECT id,state FROM users WHERE session=? AND expiry>?")
    .get(hash(token), Date.now());
  if (!row) throw Error("Unauthorized");
  const u = JSON.parse(row.state);
  const result = fn(u);
  const state = JSON.stringify(u);
  if (state !== row.state)
    db.prepare("UPDATE users SET state=? WHERE id=?").run(state, row.id);
  return result;
}
async function mcp(req, token) {
  if (req.method !== "POST")
    return new Response(null, { status: 405, headers: { Allow: "POST" } });
  const server = new McpServer({ name: "twiggy", version: "1.0.0" });
  for (const [name, [description, inputSchema, outputSchema]] of Object.entries(
    tools,
  )) {
    server.registerTool(
      name,
      { description, inputSchema, outputSchema },
      (args) => {
        const structuredContent = access(token, (u) => run(u, name, args));
        return {
          structuredContent,
          content: [{ type: "text", text: JSON.stringify(structuredContent) }],
        };
      },
    );
  }
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  return transport.handleRequest(req);
}
export async function connect(
  token,
  url = "http://twiggy.local/mcp",
  remote = false,
) {
  const client = new Client({ name: "Genie", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url), {
      requestInit: { headers: { authorization: "Bearer " + token } },
      ...(remote ? {} : { fetch: (url, init) => app(new Request(url, init)) }),
    }),
  );
  return client;
}
const active = new Set();
function stream(work) {
  return new Response(
    new ReadableStream({
      async start(controller) {
        let send = (data) => {
          try {
            controller.enqueue(
              new TextEncoder().encode(
                "data: " + JSON.stringify(data) + "\n\n",
              ),
            );
          } catch {}
        };
        try {
          await work(send);
        } catch (e) {
          send({ error: e.message });
        } finally {
          try {
            controller.close();
          } catch {}
        }
      },
    }),
    {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-store",
        "X-Accel-Buffering": "no",
      },
    },
  );
}
export async function app(req) {
  try {
    const url = new URL(req.url),
      path = url.pathname;
    if (
      req.headers.has("origin") &&
      req.headers.get("origin") !==
        (process.env.PUBLIC_ORIGIN ||
          process.env.RENDER_EXTERNAL_URL ||
          url.origin)
    )
      return new Response(null, { status: 403 });
    if (path === "/" || path === "/ui.js")
      return new Response(readFileSync(path === "/" ? "index.html" : "ui.js"), {
        headers: {
          "Content-Type":
            path === "/"
              ? "text/html; charset=utf-8"
              : "text/javascript; charset=utf-8",
          "Content-Security-Policy":
            "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
        },
      });
    if (path === "/api/info")
      return json({
        demo,
        geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
        cities: [...new Set(restaurants.map((r) => r.city))],
      });
    const token =
      req.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1] ?? "";
    if (path === "/mcp") {
      access(token, () => {});
      return await mcp(req, token);
    }
    if (req.method !== "POST") return new Response(null, { status: 405 });
    const body = await req.text();
    if (body.length > 16000) return new Response(null, { status: 413 });
    const b = JSON.parse(body || "{}");
    if (["/api/signup", "/api/login", "/api/eval/token"].includes(path))
      return await authenticate(path, b);
    const state = (fn) => access(token, fn);
    state(() => {});
    if (path === "/api/profile")
      return json(
        state((u) => {
          if (b.city) {
            u.profile = profile.parse(b);
            u.lines = [];
            delete u.ticket;
            delete u.pending;
            delete u.constraints;
          }
          return u.profile;
        }),
      );
    if (path === "/api/logout") {
      db.prepare("UPDATE users SET session=NULL WHERE session=?").run(
        hash(token),
      );
      return json({ ok: true });
    }
    if (path === "/api/events")
      return stream(async (send) => {
        let last;
        for (let n = 0; n < 70 && !req.signal.aborted; n++) {
          const o = state((u) => run(u, "track_order", b));
          if (o.status !== last)
            send({ status: o.status, order_id: o.order_id });
          last = o.status;
          if (["DELIVERED", "CANCELLED"].includes(last)) break;
          await new Promise((r) => setTimeout(r, 1000));
        }
      });
    if (path === "/api/chat") {
      const msg = z.string().trim().min(1).max(600).parse(b.message);
      if (active.has(token))
        return json({ error: "Please wait for Genie" }, { status: 409 });
      active.add(token);
      return stream(async (send) => {
        let client;
        try {
          client = await connect(token);
          const call = async (name, args = {}) => {
            send({ tool: name, args: name === "place_order" ? {} : args });
            const r = await client.callTool({ name, arguments: args });
            if (r.isError) throw Error(r.content[0].text);
            return r.structuredContent;
          };
          const reply = await genie(msg, state, call, send);
          for (const text of reply.match(/\S+\s*/g) ?? []) {
            send({ text });
            if (process.env.DB_PATH !== ":memory:")
              await new Promise((r) => setTimeout(r, 22));
          }
        } finally {
          active.delete(token);
          await client?.close();
          send({ cart: state((u) => run(u, "view_cart")) });
        }
      });
    }
    if (path.startsWith("/api/") && Object.hasOwn(tools, path.slice(5)))
      return json(state((u) => run(u, path.slice(5), b)));
    return new Response(null, { status: 404 });
  } catch (e) {
    if (e.message === "Unauthorized")
      return json(
        { error: e.message },
        { status: 401, headers: { "WWW-Authenticate": "Bearer" } },
      );
    return json(
      {
        error:
          e instanceof z.ZodError
            ? e.issues[0].path.join(".") + " " + e.issues[0].message
            : e.code
              ? "Request failed"
              : e.message,
      },
      { status: 400 },
    );
  }
}
