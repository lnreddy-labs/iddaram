# Iddaram Deployment Guide (Google Cloud)

Iddaram targets **Google Cloud** exclusively:
- **Web App Hosting:** Google Cloud Run (`--no-build` source deploy, Node.js 22, single-instance `--max=1` for in-memory Socket.IO rooms)
- **Authentication:** Firebase Auth (Google Sign-In)
- **Database:** Cloud SQL PostgreSQL via Firebase SQL Connect (`sql/migrations/` + Row-Level Security tied to `auth.uid()`)

---

## 1. Pre-Deploy Checklist

1. Build the Firebase browser bundle:
   ```bash
   npm run build
   ```
2. Run syntax checks and tests:
   ```bash
   node --check server.js
   npm test
   ```
3. Prune devDependencies before `--no-build` upload (if needed):
   ```bash
   npm prune --omit=dev
   ```

---

## 2. Cloud SQL Schema Migrations (Firebase SQL Connect)

Schema migrations live in `sql/migrations/<YYYYMMDDHHMMSS>_<name>.sql`.

Apply new migrations with:
```bash
gcloud alpha firebase sql services update iddaram \
  --project="$(gcloud config get project --quiet)" \
  --location="<REGION>" \
  --sql-source-dir=sql/ \
  --quiet
```

Check schema lints after updating:
```bash
gcloud alpha firebase sql services describe iddaram \
  --project="$(gcloud config get project --quiet)" \
  --location="<REGION>" \
  --format="json(lints)" \
  --quiet
```

---

## 3. Deploying to Google Cloud Run (Starter Tier)

```bash
CLOUDSDK_CORE_INTERACTIVE_UX_STYLE=OFF gcloud alpha run deploy iddaram \
  --project="$(gcloud config get project --quiet)" \
  --source . --no-build --base-image=nodejs22 --run-upload \
  --region="<REGION>" --allow-unauthenticated \
  --max=1 --no-cpu-boost \
  --labels=managed-by=antigravity --quiet
```

### Automatic Cache Busting
`server.js` automatically stamps every release with `K_REVISION` (on Cloud Run) into `index.html`, `sw.js`, and dynamic game module URLs.

---

## 4. Firebase Auth Authorized Domains

After deploying to a new Cloud Run URL or mapping a free `<subdomain>.cloud.run` domain, verify the domain is listed in Firebase Auth:

```bash
gcloud alpha firebase auth domains list \
  --project="$(gcloud config get project --quiet)" \
  --format="value(domain)" --limit=100 --quiet
```

If a URL is missing, authorize it with `gcloud alpha firebase auth providers enable` (including all service URLs, custom `.cloud.run` domains, and `http://localhost`).
