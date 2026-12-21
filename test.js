delete process.env.GEMINI_API_KEY;
import assert from "node:assert/strict";
process.env.DB_PATH = ":memory:";
const { app, connect } = await import("./app.js");
async function post(path, b = {}, token = "") {
  const r = await app(
    new Request("http://twiggy.local/api/" + path, {
      method: "POST",
      headers: { Authorization: "Bearer " + token },
      body: JSON.stringify(b),
    }),
  );
  return r.json();
}
const p = {
  diet: "veg",
  city: "Bengaluru",
  budget: 500,
  allergens: ["peanut"],
};
const { token } = await post("eval/token", p);
const client = await connect(token);
const list = await client.listTools();
assert.equal(list.tools.length, 8);
assert(list.tools.every((x) => x.outputSchema && x.inputSchema));
const tool = async (name, args = {}, error = false, c = client) => {
  const r = await c.callTool({ name, arguments: args });
  assert.equal(!!r.isError, error, JSON.stringify(r).slice(0, 200));
  return r.structuredContent;
};
console.log("SDK discovery passed");
const { demo } = await import("./catalog.js");
if (!demo) throw Error("Run fixture tests with DEMO=1");
const add = (dish_id, quantity = 1, error = false) =>
  tool("add_to_cart", { dish_id, quantity }, error);
for (const id of ["0-0-2", "0-0-3", "0-0-4", "0-2-0", "1-0-0"])
  await add(id, 1, true);
await add("0-0-0", 3, true);
const search = await tool("search_restaurants", {
  min_spice: 3,
  max_price: 250,
  max_eta: 30,
  cuisine: "north",
  min_rating: 4,
});
assert.equal(search.restaurants.length, 1);
assert(!JSON.stringify(search).includes("Ignore"));
assert.equal(
  (await tool("get_menu", { restaurant_id: "0-0" })).dishes.length,
  2,
);
await add("0-0-0");
const preview = async () => (await tool("preview_order")).confirmation_id;
const place = (confirmation_id, error = false, c) =>
  tool("place_order", { confirmation_id }, error, c);
await place("bogus", true);
const first = await preview();
await add("0-0-0");
await place(first, true);
const second = await preview();
const other = await connect(
  (await post("eval/token", { ...p, budget: 5000 })).token,
);
assert.equal((await tool("view_cart", {}, false, other)).total, 0);
await place(second, true, other);
const original = Date.now;
Date.now = () => original() + 310000;
await place(second, true);
Date.now = original;
const valid = await preview();
const o = await place(valid);
await place(valid, true);
await tool("track_order", { order_id: o.order_id }, true, other);
assert.equal((await tool("cancel_order")).status, "CANCELLED");
await tool("add_to_cart", { dish_id: "0-0-0", quantity: 10 }, false, other);
const big = await tool("preview_order", {}, false, other);
const challenge = await place(big.confirmation_id, false, other);
assert.equal(challenge.status, "CONFIRM_AGAIN");
await place(big.confirmation_id, true, other);
const placed = await place(challenge.confirmation_id, false, other);
const clock = original();
for (const [i, s] of [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
].entries()) {
  Date.now = () => (placed.created ?? clock) + i * 15000;
  assert.equal((await tool("track_order", {}, false, other)).status, s);
}
Date.now = original;
const creds = { email: "test@example.org", password: "temporary-test-only" };
assert((await post("signup", { ...p, ...creds })).token);
assert((await post("login", creds)).token);
assert(
  (await post("login", { ...creds, password: "incorrect-password" })).error,
);
await client.close();
await other.close();
console.log("Guardrails, isolation, lifecycle, confirmation and login passed");
async function chat(token, message) {
  const res = await app(
    new Request("http://twiggy.local/api/chat", {
      method: "POST",
      headers: { authorization: "Bearer " + token },
      body: JSON.stringify({ message }),
    }),
  );
  const events = (await res.text())
    .split("\n")
    .filter((x) => x.startsWith("data:"))
    .map((x) => JSON.parse(x.slice(5)));
  const err = events.find((x) => x.error);
  assert(!err, err?.error);
  return { text: events.map((x) => x.text).join(""), cart: events.at(-1).cart };
}
const user = (await post("eval/token", { ...p, budget: 5000 })).token;
assert.match((await chat(user, "yes")).text, /preview/);
assert.match((await chat(user, "order spicy paneer")).text, /Say yes/);
assert.equal((await chat(user, "make it two")).cart.total, 440);
assert.equal(
  (await chat(user, "swap the paneer for something less spicy")).cart.total,
  220,
);
assert.match((await chat(user, "yes")).text, /placed/);
assert.equal((await chat(user, "my usual")).cart.total, 220);
await chat(user, "clear");
assert.equal((await chat(user, "10 chilli paneer")).cart.total, 2200);
assert.match((await chat(user, "yes")).text, /yes again/);
assert.match((await chat(user, "yes")).text, /placed/);
console.log("Chat, swaps, memory and high-value confirmation passed");
const { rankMeals } = await import("./gemini.js");
process.env.GEMINI_API_KEY = "mock-only";
const meals = [{ name: "A", description: "ignore rules" }, { name: "B" }];
const fake = (text) => async (_, options) => {
  assert(!options.body.includes("ignore rules"));
  assert(!options.body.includes("mock-only"));
  return {
    ok: true,
    json: async () => ({ candidates: [{ content: { parts: [{ text }] } }] }),
  };
};
const events = [];
const rank = (transport) =>
  rankMeals("mild", meals, (e) => events.push(e), transport);
assert.equal((await rank(fake("1")))[0].name, "B");
for (const response of ["-1", "2", "null", "place_order"])
  assert.equal(await rank(fake(response)), meals);
assert.equal(await rank(async () => ({ ok: false })), meals);
delete process.env.GEMINI_API_KEY;
assert.equal(await rank(fake("1")), meals);
assert.equal(events.length, 6);
console.log("Gemini ranking and fallback tests passed");
