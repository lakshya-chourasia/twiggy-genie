const $ = (id) => document.getElementById(id);
let token = sessionStorage.token,
  login = false,
  busy = false,
  speak = false,
  tracking;
async function api(path, b = {}, stream) {
  const r = await fetch("/api/" + path, {
    method: "POST",
    headers: {
      authorization: "Bearer " + token,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(b),
  });
  if (!r.ok) {
    if (r.status === 401 && token) {
      delete sessionStorage.token;
      location.reload();
    }
    throw Error((await r.json()).error);
  }
  if (!stream) return r.json();
  let buffer = "";
  for await (const chunk of r.body.pipeThrough(new TextDecoderStream())) {
    buffer += chunk;
    const parts = buffer.split("\n\n");
    buffer = parts.pop();
    for (const line of parts) stream(JSON.parse(line.slice(6)));
  }
}
function bubble(text, cls = "") {
  const el = document.createElement(cls === "trace" ? "small" : "article");
  el.textContent = text;
  el.className = cls;
  $("feed").append(el);
  scrollFeed();
  return el;
}
function scrollFeed() {
  $("feed").scrollTop = $("feed").scrollHeight;
}
function render(c) {
  $("lines").replaceChildren();
  for (const i of c.items) {
    const row = document.createElement("p");
    row.textContent = i.name + " · ₹" + i.price * i.quantity;
    row.append(document.createElement("br"));
    for (const n of [-1, 0, 1]) {
      const btn = document.createElement(n ? "button" : "span");
      btn.textContent = n === 0 ? "  " + i.quantity + "  " : n < 0 ? "−" : "+";
      if (n)
        btn.onclick = () =>
          send(
            i.quantity + n
              ? "make it " + (i.quantity + n) + " " + i.name
              : "remove " + i.name,
          );
      row.append(btn);
    }
    $("lines").append(row);
  }
  if (!c.items.length) $("lines").textContent = "Nothing added yet.";
  $("review").disabled = !c.items.length;
  $("total").textContent = "₹" + c.total;
  $("eta").textContent = c.eta
    ? c.eta + " min estimated delivery"
    : "Delivery estimate at checkout";
}
async function watch() {
  try {
    const o = await api("track_order");
    if (tracking === o.order_id) return;
    tracking = o.order_id;
    await api("events", { order_id: tracking }, (e) => {
      if (e.order_id !== tracking) return;
      $("tracking").textContent = e.status.replaceAll("_", " ");
      bubble("Order · " + $("tracking").textContent, "trace");
    });
  } catch (e) {
    $("tracking").textContent = e.message;
  }
}
async function send(message) {
  if (!token) return openSettings();
  if (busy || !message.trim()) return;
  busy = true;
  $("message").value = "";
  $("hero").hidden = true;
  bubble(message, "me");
  let reply,
    placed = false;
  try {
    await api("chat", { message }, (e) => {
      if (e.planner) bubble(e.planner, "trace");
      if (e.tool) {
        bubble(
          "↳ " +
            e.tool +
            " " +
            Object.entries(e.args)
              .map(([k, v]) => k + "=" + v)
              .join(" "),
          "trace",
        );
        if (e.tool === "place_order") placed = true;
      }
      if (e.text) {
        reply ??= bubble("");
        reply.textContent += e.text;
        scrollFeed();
      }
      if (e.error) bubble(e.error);
      if (e.cart) render(e.cart);
    });
    if (placed && reply?.textContent.includes("Order placed")) watch();
    if (speak && reply && window.speechSynthesis)
      speechSynthesis.speak(new SpeechSynthesisUtterance(reply.textContent));
  } catch (e) {
    bubble(e.message);
  } finally {
    busy = false;
    speak = false;
  }
}
function openSettings() {
  $("credentials").hidden = !!token;
  $("switch").hidden = !!token;
  $("prefs").hidden = login;
  $("save").textContent = token
    ? "Save & clear cart"
    : login
      ? "Log in"
      : "Create account";
  $("title").textContent = token
    ? "Delivery preferences"
    : login
      ? "Welcome back"
      : "Start ordering";
  $("switch").textContent = login ? "Sign up instead" : "Log in instead";
  $("error").textContent = "";
  $("modal").showModal();
}
$("account").onclick = openSettings;
$("switch").onclick = () => {
  login = !login;
  openSettings();
};
$("close").onclick = () => $("modal").close();
$("logout").onclick = async () => {
  await api("logout");
  delete sessionStorage.token;
  location.reload();
};
$("settings").onsubmit = async (e) => {
  e.preventDefault();
  const b = Object.fromEntries(new FormData(e.target));
  b.budget = Number(b.budget);
  b.allergens = b.allergens
    .split(",")
    .map((a) => a.trim())
    .filter(Boolean);
  try {
    const r = await api(token ? "profile" : login ? "login" : "signup", b);
    sessionStorage.token = r.token || token;
    location.reload();
  } catch (e) {
    $("error").textContent = e.message;
  }
};
$("ask").onsubmit = (e) => {
  e.preventDefault();
  send($("message").value);
};
$("review").onclick = () => send("preview");
$("track").onclick = () => send("track");
$("clear").onclick = () => send("clear cart");
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
$("voice").hidden = !Recognition;
$("voice").onclick = () => {
  if (!token) return openSettings();
  const rec = new Recognition();
  rec.lang = "en-IN";
  rec.onresult = (e) => {
    speak = true;
    $("message").value = e.results[0][0].transcript;
  };
  rec.onerror = () => bubble("Voice unavailable. Type your request instead.");
  rec.start();
};
const hour = Number(
  new Date().toLocaleString("en-GB", {
    hour: "2-digit",
    timeZone: "Asia/Kolkata",
  }),
);
$("time").textContent =
  hour < 11
    ? "Idli for breakfast"
    : hour < 17
      ? "Biryani for lunch"
      : "Mild dinner";
for (const btn of $("choices").children)
  btn.onclick = () => send(btn.textContent);
const info = await (await fetch("/api/info")).json();
$("source").textContent = info.demo
  ? "Demo menu · sample fixtures"
  : "Twiggy Genie · " + info.cities.length + " cities · Live MCP tools";
if (info.geminiConfigured)
  $("source").textContent +=
    " · Gemini ranks meal requests. Keep personal details out of chat.";
$("who").textContent = "Guest";
for (const city of info.cities)
  $("settings").elements.city.add(new Option(city, city));
if (token) {
  const p = await api("profile");
  for (const [k, v] of Object.entries(p))
    if ($("settings").elements[k]) $("settings").elements[k].value = v;
  $("account").textContent = "Preferences";
  $("logout").hidden = false;
  $("who").textContent = p.city;
  $("profile").textContent =
    p.diet +
    " · ₹" +
    p.budget +
    " limit · " +
    p.address +
    (p.allergens.length ? " · Avoid " + p.allergens.join(", ") : "");
  render(await api("view_cart"));
} else
  bubble(
    "Sign in or create a profile to get a meal that fits your budget and dietary preferences.",
  );
