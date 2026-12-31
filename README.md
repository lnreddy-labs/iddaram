# Iddaram (ఇద్దరం)

A cozy, real-time two-player online games hub for **friends, couples, and family** — built with **Node.js, Express 5, and Socket.IO 4**.

Share **one room link** with someone you want to play with and hop seamlessly between 24 games — complete with a live session scoreboard, **live WebRTC voice chat**, emoji reactions, mini chat, Spin the Wheel picker, Game Night playlists, Cozy Night dark mode, installable **PWA** support (iOS & Android Home Screen), and optional free-tier PostgreSQL history sync.

Your standalone [`duo-bingo`](../bingo) repository stays completely untouched.

## Games Included (24)

- **Mind Sync** — Wavelength-style glowing dial duel with simultaneous Same Brain % mode and clue-giving mode, plus Story-ready PNG share cards.
- **Blind Rank 1–5** — Viral blind ranking showdown across curated prompt packs with Taste Match % reveals and biggest plot-twist highlights.
- **Perfect Cut** — Head-to-head precision duel (freehand Circle, Slice 50/50, blind 4.00s Hold, 90° Angle, and Midpoint) scored by live geometry.
- **Half & Half** — Split-canvas mystery stitch (Exquisite Corpse) where players draw top & bottom separately from seam stubs, then reveal a stitched gallery.

- **Duo Bingo** — 5×5 and 9×9 grids, auto-cross on both boards, hidden opponent grid, Double BINGO tie detection, and side-by-side end reveal.
- **Tic-Tac-Toe** — Classic 3×3 plus strategic **Ultimate 9-Board** mode.
- **Connect Four** — Classic 7×6 drop physics plus **PopOut Twist**.
- **Dots & Boxes** — 3×3 to 6×6 grids with extra-turn chain reactions.
- **Battleship** — 8×8 quick or 10×10 classic naval duel with manual/random fleet setup and hit/sunk feedback.
- **Word Duel (Wordle 1v1)** — Simultaneous race mode with spoiler-free opponent progress, plus **Custom Secret Word** mode.
- **Rock Paper Scissors** — Classic & **Lizard · Spock**, Best of 3 / 5 / 7 simultaneous reveal.
- **SOS** — 5×5 to 7×7 grid with diagonal/orthogonal combo detection and bonus turns.
- **Chess** — Full legal moves, castling, en passant, promotion picker, check/checkmate/stalemate, undo & resign.
- **Checkers (Draughts)** — 8×8 with multi-jump chains, king promotion & forced-capture toggle.
- **Othello / Reversi** — 8×8 tabletop with 3D flip animations, valid-move hints & auto-pass.
- **Mancala (Kalah)** — Wooden board with free-turn landings, opposite-pit captures & sowing animations.
- **Ludo (2-Player)** — Quick 2-token & Classic 4-token cross board with captures, safe stars & bonus rolls.
- **Snakes & Ladders** — Illustrated 10×10 serpentine board with wooden ladders, curvy snakes & dice roll FX.
- **Sketch & Guess** — Take turns drawing secret words on a live shared canvas while the other player races to guess (especially fun with live voice chat!).
- **Memory Match** — Cozy card-flipping pairs duel with combo streaks and customizable grid sizes.
- **Couple Trivia** — Fast-paced head-to-head trivia and fun prompts across curated categories.
- **Air Hockey** — 2D tabletop flick arcade duel with glowing rails, wall bank shots, optional pinball bumpers, and crisp 60fps physics replays.
- **Carrom** — Wooden tabletop flick game with striker baseline slider, Quick/Classic coin racks, Cover Queen (+3) bonus rule, and crisp physics replays.
- **Cup Pong 3D** — Three.js 3D tabletop pong with swipe-to-arc throws, live 3D trajectory preview, rim/table bounce physics, and optional Bounce = 2 cups rule.

## Run Locally

```bash
npm install
npm run build
npm start
```

Open `http://localhost:3000`. Open a second browser tab (or invite link on another device on the same Wi-Fi) to play together!

## Run Tests

```bash
npm test
```

## Google Sign-In & Cloud SQL Persistence

Iddaram uses **Firebase Auth (Google Sign-In)** and **Cloud SQL PostgreSQL via Firebase SQL Connect**:
- Play immediately without signing in (preferences and local match history save to your device).
- Sign in with **Google** from the top bar or History modal to automatically sync your display name, avatar, theme palette, favorite games, and head-to-head match history across devices via Cloud SQL (`sql/migrations/`) with PostgreSQL Row-Level Security (`auth.uid()`).

## Deploying to Google Cloud

Iddaram deploys directly to **Google Cloud Run** from source (`--no-build` with Node.js 22). See [DEPLOYMENT.md](./DEPLOYMENT.md) for Cloud Run deploy commands, Firebase Auth domain setup, and Cloud SQL migration steps.

### Capacity & Security Notes

- **Single-instance state (`--max=1`)**: Active rooms, WebRTC signaling, and voice relay state live in server memory, so Cloud Run should stay pinned to `--max=1` unless backed by shared state / sticky routing.
- **Hardening**: Signed-in socket features (voice, chat, bots, playlists) verify Firebase Auth ID tokens server-side (`auth:verify` / `idToken`), room and telemetry endpoints are rate-limited, telemetry is strictly allowlisted without PII or query strings, and security headers allow same-origin `/__/auth` (`X-Frame-Options: SAMEORIGIN`).
