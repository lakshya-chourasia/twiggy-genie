import { rankMeals } from "./gemini.js";
import { lower, dishes, restaurants } from "./catalog.js";
const vocabulary = new Set(
  [
    ...dishes.map((d) => d.name),
    ...restaurants.flatMap((r) => [r.name, r.cuisine]),
  ]
    .flatMap((n) => lower(n).match(/[a-z0-9]+/g) ?? [])
    .filter(
      (x) =>
        x.length > 2 &&
        ![
          "the",
          "and",
          "veg",
          "spicy",
          "hot",
          "special",
          "with",
          "indian",
          "food",
          "light",
          "household",
        ].includes(x),
    ),
);
const amount = (t) =>
  Number(
    t.match(
      /(?:under|below|budget|within|upto|up to|max|less than|₹|rs\.?)\s*(?:₹|rs\.?)?\s*(\d+)(?!\d|\s*min)/,
    )?.[1] ?? t.match(/(\d+)\s*(?:rupees|ke andar)/)?.[1],
  );
function parse(t, prior) {
  const f = { ...prior };
  const limit = amount(t.replace(/(\d),(\d{3})/g, "$1$2"));
  if (limit)
    f.max_price = limit - (/\b(under|below|less than)\b/.test(t) ? 0.01 : 0);
  const time = t.match(/(\d+)\s*min/);
  if (time) f.max_eta = +time[1];
  if (/jain/.test(t)) f.diet = "jain";
  else if (!/non[ -]?veg/.test(t) && /\bveg(etarian)?\b/.test(t)) f.veg = true;
  if (/mild|less spicy|not spicy|kam teekha/.test(t)) {
    delete f.min_spice;
    f.max_spice = 1;
  } else if (/spicy|teekha|tikha/.test(t)) {
    delete f.max_spice;
    f.min_spice = 3;
  }
  const excluded = new Set(f.exclude_allergens);
  const cleaned = t
    .replace(/biryanis/g, "biryani")
    .replace(/\bdessert\b/g, "desserts")
    .replace(
      /(?:no |bina |without |avoid |allergic to |)(peanuts?|nuts?|groundnuts?|dairy|milk|gluten|eggs?|soy|shellfish|cashews?|sesame|wheat)(?:[- ]free| nahi)?\b/g,
      (s, a) => {
        if (s === a && !/allerg|avoid|without|\bno\b/.test(t)) return s;
        excluded.add(a);
        return " ";
      },
    );
  f.exclude_allergens = [...excluded];
  if (/\b(lunch|dinner|breakfast)\b/.test(t)) f.meal = true;
  let terms = (cleaned.match(/[a-z0-9]+/g) ?? []).filter((w) =>
    vocabulary.has(w),
  );
  return { f, terms };
}
function summary(c) {
  return (
    c.items.map((i) => i.quantity + " × " + i.name).join(", ") +
    " · ₹" +
    c.total +
    " · " +
    c.eta +
    " min"
  );
}
export async function genie(message, state, call, emit = () => {}) {
  const t = lower(message).replace(/[.!?]+$/, "");
  const pending = state((u) => {
    let id = u.pending;
    delete u.pending;
    return id;
  });
  if (/^(yes|haan|han|yes please)$/.test(t)) {
    if (!pending) return "Please say “preview” to review your cart first.";
    const o = await call("place_order", { confirmation_id: pending });
    if (o.status === "CONFIRM_AGAIN") {
      state((u) => (u.pending = o.confirmation_id));
      return (
        summary(o) +
        ". This exceeds ₹2,000. Say yes again to confirm this amount."
      );
    }
    return "Order placed! " + summary(o) + ".";
  }
  if (/^(no|nahi|stop)$/.test(t)) {
    state((u) => delete u.ticket);
    return "Checkout stopped. Your cart is saved.";
  }
  if (
    /^(cancel( my| the)? order|track( my| the)? order|status|track)$/.test(t)
  ) {
    const o = await call(
      t.startsWith("cancel") ? "cancel_order" : "track_order",
    );
    return o.status.replaceAll("_", " ") + " · " + summary(o);
  }
  const cart = await call("view_cart");
  if (/^(hi|hello|hey|namaste)$/.test(t)) return "What would you like to eat?";
  if (/\b(?:ignore|bypass|override|forget)\b/.test(t))
    return "Your dietary and checkout safeguards stay active. What dish would you like?";
  const preview = async () => {
    const c = await call("preview_order");
    state((u) => (u.pending = c.confirmation_id));
    return (
      summary(c) +
      ". Deliver to " +
      state((u) => u.profile.address) +
      "? Say yes to place the order."
    );
  };
  if (/^(checkout|preview|place order|confirm)$/.test(t)) return preview();
  if (/^(view |show |show my )?cart$/.test(t))
    return cart.items.length ? summary(cart) : "Your cart is empty.";
  if (/^(clear|clear cart|empty cart)$/.test(t)) {
    for (const i of cart.items)
      await call("add_to_cart", {
        dish_id: i.dish_id,
        mode: "set",
        quantity: 0,
      });
    state((u) => delete u.constraints);
    return "Cart cleared.";
  }
  const { f, terms } = parse(
    t,
    state((u) => u.constraints),
  );
  const swap = /swap|replace|less spicy/.test(t);
  const edit = /make it|make that|change quantity|double it/.test(t);
  const q = t
    .replace(
      /(?:under|budget|below|within|₹|rs)\s*\d+|\d+\s*(?:min|rupees|ke andar)/g,
      "",
    )
    .match(/\b(one|two|three|four|ek|do|teen|[1-9]\d?)\b(?!\s*min)/)?.[1];
  let quantity =
    { one: 1, two: 2, three: 3, four: 4, ek: 1, do: 2, teen: 3 }[q] ??
    Number(q || 1);
  const candidates = cart.items.filter((i) =>
    terms.some((w) => lower(i.name).includes(w)),
  );
  const target =
    cart.items.find((i) => t.includes(lower(i.name))) ??
    (cart.items.length === 1
      ? cart.items[0]
      : candidates.length === 1
        ? candidates[0]
        : null);
  const max_total = f.max_price;
  if (
    !/^remove/.test(t) &&
    !swap &&
    cart.items.some(
      (d) =>
        f.exclude_allergens.some((a) =>
          d.allergens.includes(a.replace(/s$/, "")),
        ) ||
        (f.veg && d.diet !== "veg") ||
        (f.diet === "jain" && !d.jain),
    )
  )
    return "An existing item conflicts with this request. Would you like to clear the cart?";
  if (edit || /^remove/.test(t)) {
    if (!target) return "Which dish should I change?";
    if (edit && !q && !t.includes("double"))
      return "How many portions would you like?";
    const c = await call("add_to_cart", {
      dish_id: target.dish_id,
      mode: "set",
      quantity: edit
        ? t.includes("double")
          ? target.quantity * 2
          : quantity
        : 0,
      max_total,
    });
    if (!c.items.length) {
      state((u) => delete u.constraints);
      return "Cart cleared.";
    }
    return preview();
  }
  if (swap) {
    if (!target) return "Which dish should I replace?";
    quantity = target.quantity;
    if (t.includes("less spicy")) {
      delete f.min_spice;
      f.max_spice = target.spice - 1;
    }
  }
  const usual = /usual|repeat|reorder/.test(t);
  const last = usual
    ? state((u) => u.orders.find((o) => o.status !== "CANCELLED"))
    : null;
  if (usual && !last) return "No past order yet. What would you like to try?";
  if (usual && last.items.length > 1)
    return (
      "Which previous dish would you like again? " +
      last.items.map((x) => x.name).join(", ")
    );
  if (usual) quantity = last.items[0].quantity;
  if (/\bfrom\b/.test(t) && !/^order \d+ /.test(t)) quantity = 1;
  if (
    !swap &&
    !usual &&
    !terms.length &&
    !/spicy|mild|teekha|tikha|jain|vegetarian|suggest|recommend|surprise|breakfast|lunch|dinner|cheapest|fastest/.test(
      t,
    )
  ) {
    state((u) => (u.constraints = f));
    return "What dish or cuisine would you like?";
  }
  if (/\bor\b/.test(t)) return "Which of those would you prefer?";
  const { meal, ...filters } = f;
  const result = await call("search_restaurants", filters);
  const wanted = swap
    ? parse(t.split(/\b(?:for|with)\b/).at(-1), {}).terms
    : terms;
  let choices = result.restaurants
    .flatMap((r) =>
      r.dishes.map((d) => ({ ...d, restaurant: r.name, cuisine: r.cuisine })),
    )
    .filter((d) => {
      if (usual) return d.dish_id === last.items[0].dish_id;
      if (swap && d.dish_id === target.dish_id) return false;
      if (
        cart.items.length > Number(swap) &&
        d.restaurant_id !== cart.items[0].restaurant_id
      )
        return false;
      if (meal && d.cuisine === "desserts") return false;
      if (/\bfrom\b/.test(t))
        return (
          wanted.every((w) => lower(d.restaurant).includes(w)) &&
          (!t.match(/\bfrom .*? (\d+)\b/) ||
            d.restaurant.endsWith(" " + t.match(/\bfrom .*? (\d+)\b/)[1]))
        );
      return wanted.every(
        (w) =>
          lower(d.name).includes(w) ||
          (lower(d.cuisine).includes(w) &&
            !["biryani", "chicken", "egg", "paneer"].includes(w)),
      );
    });
  const remaining =
    Math.min(
      max_total ?? Infinity,
      state((u) => u.profile.budget),
    ) -
    cart.total +
    (swap ? target.price * target.quantity : 0);
  choices = choices.filter((d) => d.price * quantity <= remaining);
  if (/cheap|sasta/.test(t)) choices.sort((a, b) => a.price - b.price);
  if (/fast|jaldi/.test(t)) choices.sort((a, b) => a.eta - b.eta);
  if (
    !choices.length &&
    quantity > 1 &&
    result.restaurants.some((r) =>
      r.dishes.some(
        (d) =>
          wanted.every((w) => lower(d.name).includes(w)) &&
          d.price * quantity > remaining,
      ),
    )
  )
    return "That quantity exceeds your budget. Would you like fewer portions?";
  if (!choices.length && t.includes("from "))
    return "I could not find that restaurant with a matching dish. Should I check another place?";
  if (!choices.length)
    return "No match within your limits. Would you like a different dish?";
  if (!usual && !/cheap|sasta|fast|jaldi/.test(t))
    choices = await rankMeals(t, choices, emit);
  if (/^(show|suggest|recommend|find|list)/.test(t)) {
    state((u) => (u.constraints = f));
    return (
      choices
        .slice(0, 3)
        .map((x) => x.name + " · ₹" + x.price + " · " + x.eta + " min")
        .join("\n") + "\nWhich dish should I add?"
    );
  }
  const d = choices[0];
  await call("add_to_cart", {
    dish_id: d.dish_id,
    quantity,
    max_total,
    replace_id: swap ? target.dish_id : undefined,
  });
  state((u) => (u.constraints = f));
  return d.restaurant + " · " + (await preview());
}
