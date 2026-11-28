# ReelLink

**Play ReelLink:** [https://reellink.onrender.com](https://reellink.onrender.com)

ReelLink is a browser-based movie and actor connection game. Each puzzle asks you to connect a starting movie, TV series, or actor to a goal by following real cast and film credits. Every valid connection is one step.

## What you can do

- Play randomly generated puzzles using movies, TV series, and actors.
- Search and browse playable cast and filmography connections.
- Use hints without spending a step, and compare your route with the shortest route known from the available credits.
- Earn Bronze, Silver, Gold, or grayscale collection cards based on your route.
- Collect both the starting and goal cards when you finish a puzzle.
- Play without an account using browser storage, or sign in with Google to sync your collection and stats.

## Deployment

The live app is deployed on Render at [reellink.onrender.com](https://reellink.onrender.com). A single Node.js/Express web service serves the production React frontend from `dist` and handles the `/api` requests to TMDB. The TMDB API key stays on the server. Google account sync uses PostgreSQL when configured.

Render builds the app with `npm run build` and starts the server with `npm start`. The environment variables and Google OAuth callback settings required for account sync are listed below.

## Run locally

1. Install Node.js 22 or later.
2. Copy `.env.example` to `.env` and set `TMDB_API_KEY` to your TMDB API key. The key is used only by the server. Google sign-in also requires the optional OAuth and database variables below.
3. Run `npm install`, then `npm run dev`.
4. Open the Vite URL printed in the terminal (normally `http://localhost:5173`).

### Google account sync

Google sign-in stores player statistics and the collected-card list in PostgreSQL under the Google account. Anonymous play continues to use browser `localStorage`; on sign-in, local and account data are merged without double-counting identical snapshots, and subsequent changes are synced to the server. In-progress guesses are not stored.

For local development, set `DATABASE_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and a random `AUTH_SESSION_SECRET` of at least 32 characters in `.env`. The default Google callback is `http://localhost:3001/auth/google/callback` and the frontend origin is `http://localhost:5173`.

For Render, create a PostgreSQL database and set `DATABASE_URL` on the ReelLink web service to the database's internal connection URL. Set the Google credentials and a strong session secret as service environment variables, plus:

- `GOOGLE_CALLBACK_URL=https://reellink.onrender.com/auth/google/callback`
- `FRONTEND_URL=https://reellink.onrender.com`

In the Google OAuth client, allow `https://reellink.onrender.com` as an authorized JavaScript origin and add the callback URL above as an authorized redirect URI. Keep the client secret and session secret only in the server's environment variables; never expose or commit them.

`npm test` runs the graph, game-rule, and local-statistics tests. `npm run build` type-checks both app and server and creates the production frontend and server builds. Run the server build with `npm start`.

## Structure

- `src/game`: entity graph, BFS shortest path, legal transition rules, and local statistics.
- `src/api`: frontend-facing DTOs and API client.
- `server/data`: TMDB HTTP client, response normalization, and in-memory TTL cache.
- `server/services`: puzzle generation, kept separate from API route handling.
- `server/index.ts`: modular-monolith HTTP API.

Puzzle metadata already includes source, creator, validation, and publication fields so daily, curated, or community puzzle types can be added without coupling them to account features.

## TMDB coverage and shortest paths

The server calls TMDB's multi-search, trending movies, movie and TV details/credits, person details, and person combined-credits endpoints. Actor filmographies include cast credits for both movies and TV series, deduplicated and ranked by popularity. TV cast connections merge the series aggregate with each season's aggregate credits, deduplicating actors and roles, then rank by episode count and billing order; shows in TMDB's Talk genre are excluded. The TV cast list searches and paginates 12 actors at a time, and all listed actors are playable. TMDB has no page parameter for aggregate credits, so opening a series loads its series and season aggregate responses; the server caches them for one hour. This aggregates season credits rather than fetching every episode separately, and TMDB data can still omit appearances. For faster actor-filmography loading, TV links are verified against the series-level aggregate; season-only credits may be omitted from that actor's filmography, but are still available and playable when opening the TV series. Hints use only validated actor-filmography links, so they will not suggest unsupported connections. Random puzzle generation uses only the ten highest-billed actors per TV series and validates actor filmography links against that same cast, preventing guest appearances from creating puzzle paths. TMDB is an upstream catalog, not a complete actor/media graph. Cast lists can be incomplete; person filmography credits can be duplicated or incomplete. Popularity is used only to order/limit browse results, not as evidence that credits are exhaustive.

To keep random puzzle creation bounded, the generator samples up to four weekly trending movies, up to 20 cast entries per movie or TV series, and up to 20 popularity-sorted acting credits for three sampled actors. When needed, it expands up to four additional layers, sampling at most two media casts and two actor filmographies per layer. This supports sampled paths up to nine transitions while bounding additional TMDB requests; shorter requested tiers can stop expanding as soon as a matching puzzle is available. Random generation targets Bronze, Silver, and Gold about 55%, 35%, and 10% of the time, falling back to an available tier if the sampled graph cannot satisfy the requested one. Bronze covers 2–3 transitions, Silver 4–6, and Gold 7–9. BFS finds the shortest route in the fetched graph. It cannot certify a globally shortest route across every TMDB credit; the interface labels it as the shortest known route and warns that credit data may be incomplete. Search and connection browsing are constrained to credits returned by the API.

The optional destination hint uses the destination actor's most-popular returned movie or TV credit, or the first actor in a destination movie or series' returned cast order. TMDB cast order is a top-billing signal, not a guarantee of the lead actor. Hints do not add a move.

Movie, TV series, and actor details are hidden during play. After completing a puzzle, choose “View destination details” on the completion screen to open a modal with the destination's overview, or actor biography and popular mixed movie/TV acting credits. Collection-card, hint, and completion modals lock background scrolling; longer modal content scrolls within the modal.

Successful TMDB responses are cached in memory for one hour, duplicate in-flight requests are coalesced, outbound concurrency is limited to three requests, and requests time out after 10 seconds. HTTP 429 responses are returned with their `Retry-After` header when TMDB provides one. The cache is process-local and is not shared across instances.

Intermediate path guesses are not collected. Finishing a puzzle adds both its starting and goal entities to the collection with the same earned quality. A card keeps the puzzle's difficulty color when completed within its reward limit: Bronze requires the shortest known path, Silver allows four extra steps, and Gold allows six. Completing beyond that limit earns a grayscale card, which can later upgrade to a colored tier; a card never downgrades. The Steps panel shows the exact limit and tier for the active puzzle. Repeated completions increment the count for both endpoint cards. Existing cards without a recorded tier are treated as Bronze. Selecting a collection card loads its TMDB overview, or biography and popular mixed movie/TV acting credits. This product uses the TMDB API but is not endorsed or certified by TMDB.
