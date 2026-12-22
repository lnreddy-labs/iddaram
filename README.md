# Iddaram (ఇద్దరం)

A cozy, real-time two-player online couple games hub built with **Node.js, Express 5, and Socket.IO 4**.

Share **one room link** with your partner and hop seamlessly between 18 games — complete with a live session scoreboard, **live WebRTC voice chat**, emoji reactions, mini chat, Spin the Wheel picker, Game Night playlists, Cozy Night dark mode, installable **PWA** support (iOS & Android Home Screen), and optional free-tier PostgreSQL history sync.

Your standalone [`duo-bingo`](../bingo) repository stays completely untouched.

## Games Included (18)

- **Duo Bingo** — 5×5 and 9×9 grids, auto-cross on both boards, hidden partner grid, Double BINGO tie detection, and side-by-side end reveal.
- **Tic-Tac-Toe** — Classic 3×3 plus strategic **Ultimate 9-Board** mode.
- **Connect Four** — Classic 7×6 drop physics plus **PopOut Twist**.
- **Dots & Boxes** — 3×3 to 6×6 grids with extra-turn chain reactions.
- **Battleship** — 8×8 quick or 10×10 classic naval duel with manual/random fleet setup and hit/sunk feedback.
- **Word Duel (Wordle 1v1)** — Simultaneous race mode with spoiler-free partner progress, plus **Custom Secret Word** mode.
- **Rock Paper Scissors** — Classic & **Lizard · Spock**, Best of 3 / 5 / 7 simultaneous reveal.
- **SOS** — 5×5 to 7×7 grid with diagonal/orthogonal combo detection and bonus turns.
- **Chess** — Full legal moves, castling, en passant, promotion picker, check/checkmate/stalemate, undo & resign.
- **Checkers (Draughts)** — 8×8 with multi-jump chains, king promotion & forced-capture toggle.
- **Othello / Reversi** — 8×8 tabletop with 3D flip animations, valid-move hints & auto-pass.
- **Mancala (Kalah)** — Wooden board with free-turn landings, opposite-pit captures & sowing animations.
- **Ludo (2-Player)** — Quick 2-token & Classic 4-token cross board with captures, safe stars & bonus rolls.
- **Snakes & Ladders** — Illustrated 10×10 serpentine board with wooden ladders, curvy snakes & dice roll FX.
- **Sketch & Guess** — Take turns drawing secret words on a live shared canvas while your partner races to guess (especially fun with live voice chat!).
- **Memory Match** — Cozy card-flipping pairs duel with combo streaks and customizable grid sizes.
- **Couple Trivia** — Fast-paced head-to-head trivia and couple prompts across curated categories.
- **Air Hockey** — 2D tabletop flick arcade duel with glowing rails, wall bank shots, optional pinball bumpers, and crisp 60fps physics replays.

## Run Locally

```bash
npm install
npm start
```

Open `http://localhost:3000`. Open a second browser tab (or invite link on another device on the same Wi-Fi) to play together!

## Run Tests

```bash
npm test
```

## Free-Tier Database Setup (Optional)

Iddaram works **out of the box with zero database setup**:
- Without `DATABASE_URL`: automatically persists match history locally to `data/history.json` (plus browser `localStorage` with JSON export/import).
- With `DATABASE_URL`: automatically connects to PostgreSQL, creates tables on startup, and syncs lifetime head-to-head stats & favorites across devices and restarts.

Recommended **free-forever** Postgres providers (unlike Render's free Postgres which expires after 30 days):
1. **[Neon](https://neon.tech)** (free tier, 0.5 GB storage, serverless Postgres)
2. **[Supabase](https://supabase.com)** (free tier, 500 MB Postgres)

Copy the connection string into `.env` locally or as the `DATABASE_URL` environment variable in Render.

## Cross-Network WebRTC Voice Chat (Free Metered TURN)

Iddaram includes built-in live voice chat using public STUN servers by default, which works directly on most Wi-Fi networks. If one partner is on strict mobile carrier NAT or restrictive Wi-Fi, adding a free **TURN relay** makes voice calls connect reliably across any network:

1. Create a free account at **[Metered.ca Open Relay / TURN](https://www.metered.ca/tools/openrelay/)** (includes a generous 50 GB/month free tier).
2. From the Metered dashboard, copy your **App Domain** (e.g. `your-app.metered.live`) and **Secret API Key**.
3. Add both environment variables in `.env` (locally) or in your Render service's **Environment** tab:
   - `METERED_DOMAIN=your-app.metered.live`
   - `METERED_API_KEY=your-secret-api-key`
4. *(Alternative)* To use your own STUN/TURN provider, set `ICE_SERVERS_JSON` to a JSON array of `RTCIceServer` objects (overrides `METERED_*`).

The server fetches short-lived credentials through `/api/ice` so your API key is never exposed to the browser.

## Deploy on Render (Free Tier)

1. Push `iddaram` to a GitHub repository.
2. On [render.com](https://render.com), click **New → Blueprint** and select the repo (`render.yaml` configures build, start, and `/api/health`).
3. *(Optional)* Add `DATABASE_URL` (Neon/Supabase) and `METERED_DOMAIN` + `METERED_API_KEY` in Render's **Environment** tab.
4. Share your `https://...onrender.com` link and play anywhere! On the free tier, Iddaram automatically shows a friendly wake-up banner if Render takes a few seconds to spin up from idle.

### Verifying GitHub Auto-Deploy Webhook in Render

Render automatically deploys every push to your main branch when its GitHub webhook is active:
1. In the **Render Dashboard**, open your `iddaram` service → **Settings → Build & Deploy** and verify **Auto-Deploy** is set to **Yes** (or **On Commit**) on your target branch (`main`).
2. In your **GitHub Repository**, open **Settings → Webhooks** (or **Settings → Integrations → GitHub Apps → Render**) and confirm recent push deliveries return HTTP `200`.
3. If commits aren't triggering deploys (for example after renaming a repo or changing branch), click **Manual Deploy → Deploy latest commit** once in Render or reconnect the repository under **Settings → Build & Deploy**.
