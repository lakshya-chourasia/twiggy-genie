import { serve } from "@hono/node-server";
import { app } from "./app.js";
serve({
  fetch: app,
  port: Number(process.env.PORT || 3000),
  hostname: "0.0.0.0",
});
