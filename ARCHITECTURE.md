# Architecture

```mermaid
flowchart TD
  UI["Browser"] -->|POST chat| G["Genie planner"]
  G -->|SDK client| M["Streamable HTTP /mcp"]
  A["External assistant"] -->|Bearer token| M
  M --> C["Commerce policy and execution"]
  R["POST /api/tool_name"] --> C
  C --> D["SQLite user state"]
  C --> K["Projected catalogue"]
  D --> S["Time-based simulator"]
  S -->|SSE| UI
```

## Read the code in this order

1. seed.py and catalog.js load 120 restaurants and 3,000 dishes. IDs stay unchanged. The projection drops every description, including embedded instructions. No model interprets free-form restaurant data. DOM output uses textContent.
2. commerce.js defines the tool schemas and the policy. Search intersects user and request restrictions. Mutations and checkout reconstruct the cart from authoritative dish IDs. Vegetarian excludes egg. Jain additionally requires the Jain flag. Eggetarian accepts egg and vegetarian dishes. Allergen synonyms are normalized conservatively. No discounts, taxes or fees are simulated.
3. app.js authenticates at both HTTP boundaries. The SDK uses a fresh stateless server for each request. Genie injects the same Fetch handler into the SDK client to avoid loopback networking. JSON responses are used for Streamable HTTP requests. Chat and tracking use separate SSE streams.
4. genie.js turns words into typed filters. Ambiguous references and missing dishes produce one question. It ranks available dishes by restaurant rating then ETA by default. Only an explicit affirmative on the pending preview path can trigger placement. ui.js shows each call, streams text and updates the cart.
5. test.js isolates policy scenarios with fixtures. eval.js replays the contest archive. smoke.js checks a real network endpoint.

## Data and consistency

SQLite users(id, email unique nullable, salt, secret, session unique, expiry, state). Passwords use salted scrypt. Only a SHA-256 digest of the random session is stored. Login rotates the 24-hour session. The browser holds the token in sessionStorage. Eval users have no login credentials. Profiles accept city, address, optional lat/lng, diet, allergens and budget.

Each state JSON contains a profile, cart lines (dish ID and count), optional ticket and pending chat ID, conversational constraints and an array of immutable purchase snapshots with cancellation state. Each operation loads only the bearer owner's row. A synchronous read, validation and single SQLite update run without yielding in one Node process. Failed validation discards the draft. This design requires a single writer process. For replicas use transactional rows with version checks, separate order lines and an expiring session table.

ETA uses a local latitude-adjusted distance approximation at 20 km/h plus prep minutes. Without coordinates, use city centre. Street text is not geocoded. Cart ETA is the slowest dish. The simulator derives status from elapsed time, advancing every 15 seconds from PLACED through ACCEPTED, PREPARING and OUT_FOR_DELIVERY to DELIVERED. Cancellation ends before PREPARING. No worker is needed after a restart if storage persists.

## Why confirmation lives in code

A prompt cannot enforce expiration, ownership or one-time consumption across clients. Preview stores a random ID, exact cart snapshot and five-minute deadline under the authenticated user. A cart edit or profile replacement invalidates the ticket. Placement checks the current cart, expiry and ID, consumes the ticket and clears the cart in the same write. Above ₹2,000 the first approval replaces the ID and returns CONFIRM_AGAIN. External assistants must collect the human response. A bearer proves account access, not human presence.

## Walkthrough exercise

Show the preview for D0001, change quantity under a sufficient budget, try the stale ID and then preview again. Compare an ambiguous “make it two” on an empty cart to a single-line cart. Reproduce the restaurant-name matching error described in README by reading the first-run example and inspecting the dish filter. Discuss why safe refusals can still fail task scoring.

### Optional ranking
After MCP search and local constraints, genie.js passes eligible candidates to gemini.js. Its response is a bounded array index. The server retains the original dish IDs, quantities, prices and checkout policy. Explicit cheapest, fastest and usual requests use deterministic ordering. No model is called during confirmation.
