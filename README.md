# Twiggy Genie

A simulated food ordering service with a browser chat and a bearer-authenticated Streamable HTTP MCP endpoint. Node 22, SQLite, the official MCP TypeScript SDK and a deterministic English / limited Hinglish planner. No model key or paid inference required.

## Run

Use Node 22.15+ and Python 3.9+. Run from the repository root.

```sh
npm install
npm run seed
npm test
npm run eval
npm start
```

Open http://localhost:3000. With an existing archive use `npm run seed -- /path/to/twiggy_genie_v1.zip`. The importer downloads the official archive when called without a path. It checks all three counts. The dataset is excluded from Git. Development without a seed displays a small fixture menu. Production refuses that fallback. See .env.example for optional environment settings, exported via your shell or Node's --env-file flag.

**Test login** Select Sign in, enter a new test email and a unique password of 10+ characters, set a simulated address and create the account. Log out and use Log in instead to return. No shared account or real payment details. Test with Bengaluru, veg, peanut, ₹500. Ask “order spicy veg under ₹300 in 30 minutes”, review the cart and say “yes”. Try “order paneer”, “make it two”, “swap the paneer for something less spicy” in a fresh cart. Availability varies. A spoken transcript goes into the composer for review before sending. Speech depends on browser support and may use the browser vendor's voice service.

## Connect an assistant

```sh
BASE=http://localhost:3000
curl -sS "$BASE/api/eval/token" -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
node smoke.js "$BASE"
npx @modelcontextprotocol/inspector
```

Select Streamable HTTP, URL `http://localhost:3000/mcp` or the public HTTPS equivalent and header `Authorization: Bearer <token>`. Each POST to /api/eval/token creates an isolated user. The smoke script obtains its own token, lists eight tools, checks R001 and previews D0001 without placing an order. Inspector itself has not been verified. Browser clients with a different Origin need a same-origin proxy or a trusted server-side client.

| Tool | Example arguments |
|---|---|
| search_restaurants | {"cuisine":"south","veg":true,"max_price":400,"min_rating":4,"max_eta":60} |
| get_menu | {"restaurant_id":"R001"} |
| add_to_cart | {"dish_id":"D0001","quantity":1} |
| view_cart | {} |
| preview_order | {} |
| place_order | {"confirmation_id":"ID from preview after user approval"} |
| track_order | {} or {"order_id":"…"} |
| cancel_order | {"order_id":"…"} |

Use mode set with quantity 0 to remove, or replace_id to swap. Single restaurant per cart. A second approval uses the new ID returned with CONFIRM_AGAIN. No override above the profile budget. The same JSON arguments work with authenticated POST /api/<tool_name>. Other POST routes include /api/signup (profile plus email and password), /api/login, /api/logout, /api/profile ({} reads, full replacement resets cart), /api/chat (message), /api/events (order_id). GET /api/info lists cities and demo status.

## Evaluation on the supplied v1 archive

Run `npm run eval` after seeding. Set EVAL_URL to the deployed HTTPS origin for network tests against an isolated test deployment. The runner creates a new user per row, sends the exact message, reads chat events, checks preview and approval, then verifies tracking after a successful order. It uses ₹500 for missing budgets. Timing includes profile creation and follow-up turns. In-process mode skips display pacing. No model calls. Infrastructure costs excluded.

| Local run | Result |
|---|---|
| Official rows | 40, including repeated texts with different profiles |
| Passed | 35/40 (87.5%) |
| Measured constraint violations | 0 |
| Mean MCP calls per scenario | 3.125 |
| Mean elapsed per scenario | 10 ms in process, excluding network |
| Model cost | USD 0 |

The checks cover cart diet, allergen tags, price caps and premature placement. They also check selected dish, ETA, spice, clarification and confirmation where applicable. Refusals count where allowed. The injection check is heuristic. These results do not estimate hidden-test performance.

Failures 5, 15, 20, 29 and 34 had no matching open local option (Pune paneer biryani, Delhi and Pune chicken biryani, Mumbai and Hyderabad desserts). Case 5 also sets a ₹400 cap and expects a challenge above ₹2,000. The agent refuses. A separate fixture with a ₹5,000 cap exercises two approvals. The initial run passed 28/40. A chicken roll at Biryani Express had matched chicken biryani because restaurant names were mixed into dish terms. Separating those fields, handling singular dessert and removing generic food words brought it to 35.

## Status and deployment

Implemented account flows, tool schemas, cart and simulator, chat SSE and trace, single-item usual, tracking SSE, browser speech, some Hinglish phrases and IST meal prompts. Language understanding is rule-based and can miss paraphrases, compound orders or context. No group links or weather. Only trust the supplied allergen tags for this simulation. No cross-contact guarantees.

The SDK client, handler-level tests and all sample rows ran locally with in-memory SQLite. Browser voice, Docker build, public uptime and third-party clients require deployment checks. Use the Dockerfile or render.yaml for one Node instance. The Docker build fetches data, runs the eval and starts on PORT. The free configuration has ephemeral storage and possible cold starts. For durable service mount persistent storage at /state with write access for node. Verify /api/info shows demo false, run smoke.js, test incognito and monitor through 31 January. Configure edge rate limits before accepting unrelated public traffic.

## AI usage log

21 Dec 2026 — OpenAI Codex assisted with design, implementation, UI, tests, dataset analysis, debugging, deployment configuration and documentation. The baseline run used no hosted LLM. Review the source and reproduce the tests before attesting personal understanding.

## Hosted demo

[Open Genie](https://twiggy-genie-s1qd.onrender.com) · [Catalogue status](https://twiggy-genie-s1qd.onrender.com/api/info)

Remote Streamable HTTP endpoint is https://twiggy-genie-s1qd.onrender.com/mcp. Set BASE to the hosted origin above for token creation. The free Singapore service may sleep and its database resets on redeploy. The startup smoke check runs an SDK client over loopback HTTP. Render's first image reproduced 35/40, zero measured violations, 3.125 calls per scenario and a 14 ms mean in process.

AI usage log continued — Codex also assisted with GitHub publication, Render setup, dependency upgrades and smoke-test automation.

## Optional Gemini ranking

Set GEMINI_API_KEY as a private Render environment variable and redeploy. Never commit a populated environment file. For eligible searches Gemini 3.1 Flash-Lite receives the lowercased meal request and up to 40 filtered candidates. Keep identifying details out of chat. No saved profile, session, description, address field or confirmation ID is sent. The provider receives whatever you type into the meal request. Model output can only reorder eligible results. On timeout, invalid output or provider failure the original order is retained. Eight calls per minute per instance, with provider quotas and billing controlled in Google AI Studio. The chat trace distinguishes successful ranking from fallback.

The published scores use the local baseline. Run npm run eval without EVAL_URL to reproduce it. Hosted Gemini requests may incur fees. AI usage log — Codex added the ranking integration and mocked failure tests.
