import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import assert from "node:assert/strict";
const base = process.argv[2] || "http://localhost:3000";
const { token } = await (
  await fetch(base + "/api/eval/token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      city: "Bengaluru",
      diet: "veg",
      budget: 500,
      allergens: ["peanut"],
    }),
  })
).json();
assert(token);
const c = new Client({ name: "Twiggy smoke test", version: "1.0.0" });
await c.connect(
  new StreamableHTTPClientTransport(new URL("/mcp", base), {
    requestInit: { headers: { Authorization: "Bearer " + token } },
  }),
);
try {
  const result = await c.listTools();
  assert.equal(result.tools.length, 8);
  const invoke = async (name, args = {}) => {
    const r = await c.callTool({ name, arguments: args });
    assert(!r.isError, r.content[0].text);
    return r.structuredContent;
  };
  const menu = await invoke("get_menu", { restaurant_id: "R001" });
  assert(menu.dishes.some((d) => d.dish_id === "D0001"));
  await invoke("add_to_cart", { dish_id: "D0001" });
  const preview = await invoke("preview_order");
  assert.equal(preview.total, 343);
  console.log(
    "Live client reached the official catalogue and previewed ₹343. No order placed.",
  );
} finally {
  await c.close();
}
