import { z } from "zod";
import { randomUUID } from "node:crypto";
import { restaurants, dishes, lower, eta } from "./catalog.js";
const str = z.string().trim().min(1).max(200),
  num = z.number().finite(),
  flag = z.boolean(),
  tags = z.array(str).max(30);
const diet = z.enum(["veg", "eggetarian", "jain", "nonveg"]);
export const profile = z.object({
  city: str,
  address: str.default("City centre"),
  diet,
  allergens: tags,
  budget: num.positive(),
  lat: num.min(-90).max(90).optional(),
  lng: num.min(-180).max(180).optional(),
});
const filters = {
  query: str,
  cuisine: str,
  veg: flag,
  diet,
  max_price: num,
  min_rating: num,
  min_dish_rating: num,
  max_eta: num,
  min_spice: num,
  max_spice: num,
  exclude_allergens: tags,
};
const optional = Object.fromEntries(
  Object.entries(filters).map(([k, v]) => [k, v.optional()]),
);
const dish = z.object({
  dish_id: str,
  restaurant_id: str,
  name: str,
  price: num,
  rating: num,
  prep: num,
  diet: str,
  jain: flag,
  spice: num,
  allergens: tags,
  eta: num,
});
const restaurant = z.object({
  restaurant_id: str,
  name: str,
  city: str,
  cuisine: str,
  rating: num,
  open: flag,
  lat: num,
  lng: num,
  dishes: z.array(dish),
});
const cart = {
  items: z.array(dish.extend({ quantity: num })),
  total: num,
  eta: num,
};
const order = { ...cart, order_id: str, status: str, created: num };
const ticket = {
  ...cart,
  confirmation_id: str,
  expires_at: num,
  high_value: flag,
};
const lookup = { order_id: str.optional() };
export const tools = {
  search_restaurants: [
    "Open restaurants in your city with matching safe dishes. ETA in minutes, prices INR.",
    optional,
    { restaurants: z.array(restaurant) },
  ],
  get_menu: [
    "Safe dishes at one restaurant",
    { restaurant_id: str, ...optional },
    { dishes: z.array(dish) },
  ],
  add_to_cart: [
    "Add quantity or set it (zero removes). replace_id swaps one item atomically.",
    {
      dish_id: str,
      quantity: z.number().int().min(0).max(50).default(1),
      mode: z.enum(["add", "set"]).default("add"),
      replace_id: str.optional(),
      max_total: num.optional(),
    },
    cart,
  ],
  view_cart: ["Show cart", {}, cart],
  preview_order: [
    "Review cart and ask for confirmation. Valid for five minutes.",
    {},
    ticket,
  ],
  place_order: [
    "Only after user approval. If high value returns a new ID, ask again before retrying.",
    { confirmation_id: str },
    {
      ...cart,
      order_id: str.optional(),
      status: str,
      confirmation_id: str.optional(),
    },
  ],
  track_order: ["Track latest or specified order", lookup, order],
  cancel_order: ["Cancel before preparation", lookup, order],
};
const groups = [
  "peanut groundnut moongfali",
  "milk dairy lactose paneer butter cheese ghee",
  "wheat gluten",
  "soy soya soybean",
  "treenut almond cashew walnut pistachio",
  "shellfish shrimp prawn",
];
function normalize(x) {
  let a = lower(x).replace(/[ _-]/g, "").replace(/s$/, "");
  return groups.find((g) => g.split(" ").includes(a))?.split(" ")[0] ?? a;
}
function allowed(d, diet) {
  return (
    diet === "nonveg" ||
    (diet === "eggetarian" && d.diet === "egg") ||
    (d.diet === "veg" && (diet !== "jain" || d.jain))
  );
}
function safe(d, p, f = {}) {
  const avoid = [...p.allergens, ...(f.exclude_allergens ?? [])].map(normalize);
  return (
    allowed(d, p.diet) &&
    allowed(d, f.diet ?? "nonveg") &&
    (!f.veg || d.diet === "veg") &&
    !d.allergens
      .map(normalize)
      .some(
        (a) =>
          avoid.includes(a) ||
          (avoid.includes("nut") && ["peanut", "treenut"].includes(a)) ||
          (a === "nut" && avoid.some((v) => ["peanut", "treenut"].includes(v))),
      )
  );
}
function requireThat(ok, msg) {
  if (!ok) throw Error(msg);
}
export function status(o) {
  return o.status === "CANCELLED"
    ? o.status
    : ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"][
        Math.min(4, Math.floor((Date.now() - o.created) / 15000))
      ];
}
const byRestaurant = new Map(
  restaurants.map((r) => [
    r.restaurant_id,
    dishes.filter((d) => d.restaurant_id === r.restaurant_id),
  ]),
);
export function run(u, name, args = {}) {
  requireThat(Object.hasOwn(tools, name), "Unknown tool");
  const [, input, output] = tools[name],
    f = z.object(input).strict().parse(args),
    p = u.profile;
  function menu(r) {
    if (
      !r.open ||
      lower(r.city) !== lower(p.city) ||
      r.rating < (f.min_rating ?? 0) ||
      !r.cuisine.includes(lower(f.cuisine ?? ""))
    )
      return [];
    return byRestaurant
      .get(r.restaurant_id)
      .filter(
        (d) =>
          d.rating >= (f.min_dish_rating ?? 0) &&
          safe(d, p, f) &&
          d.price <= Math.min(p.budget, f.max_price ?? Infinity) &&
          d.spice >= (f.min_spice ?? 0) &&
          d.spice <= (f.max_spice ?? Infinity) &&
          lower([d.name, r.name, r.cuisine].join(" ")).includes(
            lower(f.query ?? ""),
          ),
      )
      .map((d) => ({ ...d, eta: eta(r, d, p) }))
      .filter((d) => d.eta <= (f.max_eta ?? Infinity))
      .sort((a, b) => a.eta - b.eta || a.price - b.price);
  }
  function snapshot(lines = u.lines) {
    let items = lines.map((l) => {
      const d = dishes.find((x) => x.dish_id === l.id);
      const r = restaurants.find((x) => x.restaurant_id === d?.restaurant_id);
      requireThat(
        r?.open && lower(r.city) === lower(p.city),
        "Restaurant closed or unavailable",
      );
      requireThat(safe(d, p), "Diet or allergen conflict");
      requireThat(l.qty > 0 && l.qty <= 50, "Invalid quantity");
      return { ...d, eta: eta(r, d, p), quantity: l.qty };
    });
    requireThat(
      new Set(items.map((x) => x.restaurant_id)).size <= 1,
      "Choose one restaurant per cart",
    );
    const total =
      Math.round(items.reduce((n, x) => n + x.price * x.quantity, 0) * 100) /
      100;
    requireThat(
      total <= Math.min(p.budget, f.max_total ?? Infinity),
      "Over budget. Try a smaller quantity.",
    );
    return { items, total, eta: Math.max(0, ...items.map((x) => x.eta)) };
  }
  function issue(c, second = false) {
    u.ticket = {
      confirmation_id: randomUUID(),
      expires_at: Date.now() + 300000,
      second,
      signature: JSON.stringify(c),
    };
    return { ...c, ...u.ticket, high_value: c.total > 2000 };
  }
  function execute() {
    switch (name) {
      case "search_restaurants":
        return {
          restaurants: restaurants
            .map((r) => ({ ...r, dishes: menu(r) }))
            .filter((r) => r.dishes.length)
            .sort((a, b) => b.rating - a.rating),
        };
      case "get_menu": {
        let r = restaurants.find((r) => r.restaurant_id === f.restaurant_id);
        requireThat(r, "Unknown restaurant");
        return { dishes: menu(r) };
      }
      case "add_to_cart": {
        let lines = structuredClone(u.lines);
        if (f.replace_id) {
          requireThat(
            lines.some((x) => x.id === f.replace_id),
            "Missing item",
          );
          lines = lines.filter((x) => x.id !== f.replace_id);
        }
        let line = lines.find((x) => x.id === f.dish_id);
        if (!line) {
          line = { id: f.dish_id, qty: 0 };
          lines.push(line);
        }
        line.qty = (f.mode === "set" ? 0 : line.qty) + f.quantity;
        lines = lines.filter((x) => x.qty);
        let result = snapshot(lines);
        u.lines = lines;
        delete u.ticket;
        delete u.pending;
        return result;
      }
      case "view_cart":
        return snapshot();
      case "preview_order":
        requireThat(u.lines.length, "Cart is empty");
        return issue(snapshot());
      case "place_order": {
        let c = snapshot(),
          t = u.ticket;
        requireThat(
          t &&
            f.confirmation_id === t.confirmation_id &&
            Date.now() < t.expires_at &&
            t.signature === JSON.stringify(c) &&
            c.items.length,
          "Preview again. Confirmation missing, changed or expired.",
        );
        if (c.total > 2000 && !t.second)
          return { ...issue(c, true), status: "CONFIRM_AGAIN" };
        const o = {
          ...c,
          created: Date.now(),
          order_id: randomUUID(),
          status: "PLACED",
          address: p.address,
        };
        u.orders.unshift(o);
        u.lines = [];
        delete u.pending;
        delete u.ticket;
        delete u.constraints;
        return o;
      }
      default: {
        let o = u.orders.find((x) => !f.order_id || x.order_id === f.order_id);
        requireThat(o, "Order not found");
        if (name === "cancel_order") {
          requireThat(
            ["PLACED", "ACCEPTED"].includes(status(o)),
            "Cancellation window closed",
          );
          o.status = "CANCELLED";
        }
        return { ...o, status: status(o) };
      }
    }
  }
  return z.object(output).parse(execute());
}
