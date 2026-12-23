# Iddaram Deployment Guide

This guide documents how **Iddaram** is deployed in parallel to **Render** and **Google Cloud Run**, how to toggle voice TURN relays safely, and how to verify releases.

> **Public Repository Security Rule**
> Never commit GCP project IDs, project numbers, email addresses, billing IDs, Render service IDs, or TURN API keys into git. Always discover IDs dynamically via CLI or store them in GitHub Secrets / platform environment variables.

---

## 1. Parallel Hosting Architecture

Iddaram runs on two independent hosting targets simultaneously without interfering with each other:

| Target | Runtime / Config | Trigger | Voice ICE Mode |
| --- | --- | --- | --- |
| **Render** | Native Node.js via `render.yaml` (`runtime: node`) | Auto-deploys on push to `main` (or manual via Render CLI) | STUN + built-in Socket.IO audio relay (Metered TURN not enabled) |
| **Google Cloud Run** | Container via `Dockerfile` + `.dockerignore` | Manual `gcloud run deploy` or GitHub Actions (`.github/workflows/deploy-cloud-run.yml`) | Metered TURN + STUN + automatic Socket.IO relay fallback |

### Important Constraints
- **Do not break Render:** Keep `render.yaml` (`runtime: node`) and `package.json` (`npm start`) compatible with Render's native Node runtime.
- **Keep Cloud Run single-instance:** Game rooms live in server memory, so Cloud Run **must** always deploy with `--max-instances=1`, `--timeout=3600`, and `--session-affinity` so Socket.IO WebSockets and rooms stay pinned to one container.
- **Automatic Cache Busting:** `server.js` automatically stamps every release with a build version (`RENDER_GIT_COMMIT` on Render, `K_REVISION` on Cloud Run, or a content hash locally) into `index.html`, `sw.js`, and dynamic game module URLs. No manual version bump is required.

---

## 2. Pre-Deploy Checklist

Before pushing or deploying any change:

1. Run syntax checks on any modified JS files:
   ```bash
   node --check server.js
   ```
2. Run the full automated test suite:
   ```bash
   npm test
   ```
3. Audit `git diff` to ensure zero secrets, emails, project IDs, or keys are included.
4. Commit and push to `main`:
   ```bash
   git push origin main
   ```

---

## 3. Deploying to Render

Render automatically deploys when commits are pushed to `main`.

To trigger an immediate deploy and wait for completion via Render CLI:

1. Look up the service ID from your authenticated Render CLI:
   ```bash
   render services -o json
   ```
2. Trigger and wait for the deploy:
   ```bash
   render deploys create <RENDER_SERVICE_ID> --wait -o json --confirm
   ```
3. Verify health:
   ```bash
   curl https://<YOUR_RENDER_URL>/api/health
   ```
   Expected response includes `"ok": true`, the new commit prefix in `"version"`, `"games": 18`, and `"turnMode": "stun-only"`.

---

## 4. Deploying to Google Cloud Run

### Option A: Direct Deploy via `gcloud` CLI

1. Confirm your active GCP project and region (default service name: `iddaram`, region: `us-central1`).
2. Deploy from the repo root (preserves any existing environment variables already configured on the service):
   ```bash
   gcloud run deploy iddaram \
     --project=<GCP_PROJECT_ID> \
     --region=us-central1 \
     --source=. \
     --allow-unauthenticated \
     --port=8080 \
     --max-instances=1 \
     --timeout=3600 \
     --session-affinity \
     --quiet
   ```
   > **Note:** Do not use `--set-env-vars` during routine deploys, as it replaces all existing environment variables. Omit env flags to keep current settings, or use `--update-env-vars` to modify specific keys.

### Option B: Automatic Deploys via GitHub Actions

The workflow at `.github/workflows/deploy-cloud-run.yml` runs `npm ci` + `npm test` on every push to `main` and deploys to Cloud Run automatically when Workload Identity Federation secrets are configured.

**Required GitHub Repository Secrets** (Settings → Secrets and variables → Actions → Secrets):
- `GCP_PROJECT_ID` — target Google Cloud project ID
- `GCP_WORKLOAD_IDENTITY_PROVIDER` — WIF provider resource name (no static JSON keys)
- `GCP_SERVICE_ACCOUNT` — service account email with Cloud Run / Cloud Build deploy permissions

**Optional GitHub Repository Secrets (for Metered TURN on Cloud Run):**
- `METERED_DOMAIN` — Metered app domain (e.g., `<app>.metered.live`)
- `METERED_API_KEY` — Metered **TURN Server** API key (from the TURN Server tab, not the Developers App Secret Key)

**Optional GitHub Repository Variables** (Settings → Secrets and variables → Actions → Variables):
- `GCP_REGION` — defaults to `us-central1`
- `CLOUD_RUN_SERVICE` — defaults to `iddaram`
- `METERED_ENABLED` — defaults to `true` (set to `false` to disable Metered TURN without deleting secrets)

If the GCP secrets are not set, the test job still runs and the deploy job skips cleanly without failing the build.

---

## 5. Voice Chat & Metered TURN Failover / Toggle

`server.js` exposes `GET /api/ice` with built-in resilience:
- **5-minute credential cache** to minimize external API calls.
- **2.5s request timeout + 5-minute circuit breaker:** if Metered is unreachable, slow, or hits its monthly quota, `/api/ice` automatically switches to backoff (`"turnMode": "metered-backoff"`), returns Google/Cloudflare STUN servers immediately, and clients automatically fall back to the built-in Socket.IO AudioWorklet voice relay.

### Instant On / Off Toggle on Cloud Run

Turn Metered TURN **off** (switches immediately to `stun-only` + Socket.IO relay without removing credentials):
```bash
gcloud run services update iddaram \
  --project=<GCP_PROJECT_ID> \
  --region=us-central1 \
  --update-env-vars=METERED_ENABLED=false \
  --quiet
```

Turn Metered TURN **back on**:
```bash
gcloud run services update iddaram \
  --project=<GCP_PROJECT_ID> \
  --region=us-central1 \
  --update-env-vars=METERED_ENABLED=true \
  --quiet
```

(If using GitHub Actions auto-deploy, also update the `METERED_ENABLED` repository variable so future deploys keep the same state.)

---

## 6. Post-Deploy Verification

Verify both live endpoints after every deploy:

1. **Health check:** `GET /api/health`
   - Confirm `"ok": true`
   - Confirm `"version"` updated to the new commit hash (Render) or new revision ID (Cloud Run)
   - Confirm `"turnMode"` is `"metered"` (Cloud Run) or `"stun-only"` (Render / when disabled)
2. **ICE / TURN check (Cloud Run):** `GET /api/ice`
   - When `METERED_ENABLED=true`, `iceServers` should include STUN entries plus `turn:` / `turns:` relay entries.
   - When `METERED_ENABLED=false`, `iceServers` returns only the 3 fallback STUN entries.
