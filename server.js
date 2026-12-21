import { serve } from "@hono/node-server";
import { app } from "./app.js";
import { execFile } from "node:child_process";

serve({
  fetch: app,
  port: Number(process.env.PORT || 3000),
  hostname: "0.0.0.0",
}, ({port}) => {
  if (process.env.NODE_ENV !== "production") return;
  // The smoke client never places an order. Do not print headers or credentials.
  execFile(process.execPath, ["smoke.js", "http://127.0.0.1:" + port], {timeout:30000}, (err,stdout) => {
    if (err) console.error("Network MCP smoke test failed");
    else console.log(stdout.trim());
  });
});
