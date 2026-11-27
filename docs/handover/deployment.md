# Deployment guide: Phase 1 launch

Written for APPLUX's technical team. It covers everything needed to run Golden Grape on the official domain: dependencies, environment variables, the database, media storage, build and run, the reverse proxy, scheduled jobs, backups and the checks after a deployment. The launch checklist (DNS, e-mail, back-office settings) is in [`go-live-checklist.md`](go-live-checklist.md).

No credential is stored in this repository. The values Aniket holds for the current server (`PAYLOAD_SECRET`, the current S3 bucket) are sent separately, outside GitHub.

## 1. What runs, and what does not

**One Node.js process** (Next.js 16 + Payload CMS 3 in the same app) serves the public website (FR/EN/DE/PT), the shop, the admin at `/admin` and the staff phone app at `/staff`. Besides it you need:

- MongoDB, running as a **replica set** (the app uses transactions)
- a private S3-compatible bucket for uploaded photos
- an SMTP account for e-mails
- a reverse proxy with TLS
- the host's cron for five scheduled HTTP jobs

There is no Redis, no queue and no second worker process.

### Runs without wallee and CashMag

This release has **no online payment and no live till connection**, and needs neither to work. Nothing in the code calls wallee or CashMag, and no environment variable for them exists.

| Area | What happens in Phase 1 | Where in the code |
|---|---|---|
| Payment | One payment provider, `manual`: the money is paid outside the website. Customers choose **pay at the shop** or **bank transfer** for takeaway, **bank transfer** for delivery, and **pay at the table** for a reservation. Staff record the money received on the order in the admin. A transfer order waits until its payment is recorded, then it is confirmed and its stock leaves. | `modules/payments/provider.ts`, `modules/payments/providers/manual.ts`, `PAYMENT_CHOICES` in `modules/sales/order-states.ts` |
| Till (CashMag) | No connection. With the *Caisse* module on, the till's daily sales file is imported in the admin (Import / export › Ventes de la caisse). Orders queued for the till are marked sent with the note `no-pos`, so nothing piles up. | `modules/pos/connector.ts`, `modules/pos/adapters/csv.ts` |
| Invoices | Invoices, credit notes and delivery notes are produced (PDF, gapless numbers). Until the accountant's legal mentions are entered (Infos de la boutique › Factures › Mentions légales des factures), every invoice page is printed "DRAFT". | `modules/documents/pdf/business.tsx` |

For Phase 2, wallee is added as a second provider in `PROVIDERS` (`modules/payments/provider.ts`) and CashMag as an adapter returned by `connector()` (`modules/pos/connector.ts`). Both are behind interfaces already in place, so the rest of the code does not change.

**Checked on 27 Nov 2026:** a production build was run on an empty replica set with no S3, no SMTP and no third-party key. Results:

- `npm run check`: 365 unit tests pass
- `npm run test:int`: 165 integration tests pass (stock, money, numbering, access)
- browser journeys (`npm run test:e2e`): 31 pass on desktop, Pixel 7 and iPhone 14. They cover takeaway paid in the shop, delivery by bank transfer, a table with a pre-order, a mobile sale, a B2B quotation to invoice, attendance and the four languages. The other 8 are skipped by design: those journeys run on one device only.

## 2. Requirements

| Item | Version / size | Notes |
|---|---|---|
| Node.js | **24.22.1 or newer** (or 22.23.4+) | `package.json` `engines`. The current server runs 24.22.2 through nvm |
| npm | the one bundled with Node 24 | `npm ci` installs exactly `package-lock.json` |
| MongoDB | 7 or 8, **replica set** | Atlas (any tier) is a replica set already. Self-hosted: `mongod --replSet rs0` + `rs.initiate()` |
| Memory | 2 GB free to **build**, about 0.5–1 GB to run | The build is run with `NODE_OPTIONS=--max-old-space-size=2048` on the current 4 GB server |
| OS packages | `git`, `curl`, `nginx`, `certbot`, `flock` (util-linux), `pm2` (`npm i -g pm2`), MongoDB Database Tools (`mongodump`) | `sharp` uses prebuilt binaries for Linux x64/arm64 (glibc and musl); nothing to compile |
| Time zone | `Europe/Luxembourg` on the server | The cron lines are written in local time |

All application dependencies are pinned in `package-lock.json`. Two transitive packages are pinned through `overrides` in `package.json` to patched versions: `mongoose` 8.24.7 and `dompurify` 3.4.17 (§10).

## 3. Environment variables

The app reads its settings from the environment (parsed and validated in `lib/env.ts`). On a server, keep them in one file outside the code, mode `600`, e.g. `/opt/golden-grape/.env`. Empty values count as unset.

```dotenv
# --- required ---
DATABASE_URL=mongodb+srv://<user>:<password>@<cluster-host>/goldengrape?retryWrites=true&w=majority
PAYLOAD_SECRET=<64 hex characters; see 3.1>
APP_URL=https://<official domain>          # exact public origin, https, no trailing slash

# --- media (required in production, §5) ---
S3_ENDPOINT=                                # empty for AWS S3; the endpoint URL for R2, Hetzner, Scaleway, MinIO
S3_BUCKET=<private bucket>
S3_ACCESS_KEY=<key with read/write on that bucket only>
S3_SECRET_KEY=<secret>
S3_REGION=eu-central-1                      # the bucket's real region on AWS; "auto" for R2

# --- e-mail (required in production) ---
SMTP_HOST=<smtp host>
SMTP_PORT=587
SMTP_USER=<user>
SMTP_PASS=<password>
SMTP_SECURE=false                           # true for port 465, false for 587 (STARTTLS)
MAIL_FROM=Golden Grape <hello@goldengrape.lu>
MAIL_STAFF_TO=<shop inbox for contact and catering requests>

# --- scheduled jobs (required, §8) ---
CRON_SECRET=<openssl rand -hex 32>

# --- optional ---
ATTENDANCE_SECRET=                          # time-clock QR key; empty = derived from PAYLOAD_SECRET
GOOGLE_PLACES_API_KEY=                      # Google reviews on the home page; empty = section hidden
GOOGLE_PLACE_ID=                            # can also be set in the admin
```

| Variable | Required | What it does / what to know |
|---|---|---|
| `DATABASE_URL` | yes | Must start with `mongodb`. Name the database in the path (`/goldengrape`); without it the driver uses `test`. |
| `PAYLOAD_SECRET` | yes, ≥ 32 chars | Signs staff and customer sessions and the links sent by e-mail (order page, quotation to sign, PDF). See 3.1. |
| `APP_URL` | yes | Used in e-mails, links, `sitemap.xml`, `robots.txt` and canonical/hreflang tags. **Also needed at build time**: prerendered pages bake it in, so build with the real `APP_URL` exported. |
| `S3_*` | production | Without them, uploads are written to `./media` under the process's working directory, which the release layout of §6.1 replaces at every deployment. |
| `SMTP_*`, `MAIL_FROM`, `MAIL_STAFF_TO` | production | Without `SMTP_HOST`, e-mails are only written to the log: no order confirmation, no password reset. `MAIL_FROM`'s domain needs SPF and DKIM for the SMTP provider (checklist). `MAIL_STAFF_TO` receives contact and catering requests; when empty, the shop e-mail from the admin is used. |
| `CRON_SECRET` | yes, ≥ 24 chars | Bearer token of `/api/cron/<job>`. Unset → every job call is refused (401). |
| `ATTENDANCE_SECRET` | no, ≥ 24 chars | Changing it changes the QR code shown at the venue. |
| `GOOGLE_PLACES_API_KEY`, `GOOGLE_PLACE_ID` | no | Places API (New) key, restricted to the server's IP. |

`NODE_ENV=production`, `PORT` and `HOSTNAME` are set by the process manager (§6). There are no wallee, CashMag or Turnstile variables in this release.

### 3.1 Keep the current `PAYLOAD_SECRET`

Reuse the value of the current server (Aniket sends it privately). With a new value:

- every staff member and customer is signed out (passwords are not affected)
- links already sent by e-mail stop working: order confirmation pages, quotations waiting for a signature, PDF links
- if `ATTENDANCE_SECRET` is empty, the venue QR changes

## 4. Database

### 4.1 Use the existing production database (recommended)

The live site already runs on **APPLUX's own Atlas cluster**, database `goldengrape`. It holds everything entered so far:

- settings, website content, the catalogue imported from the till
- customers, orders and documents
- staff accounts (staff keep their passwords)

To use it from the new server:

1. In Atlas › Network Access, add the new server's IP. After the switch, remove the old server's IP (`95.179.167.140`).
2. Optionally create a new database user for the new server: `readWrite` on `goldengrape` only, nothing else. Then retire the current one.
3. Set `DATABASE_URL` to the cluster's SRV string with `/goldengrape`.

Indexes are created by the app on start (Payload's own indexes plus the TTL and compound ones in `payload.config.ts`). There is no schema migration step at boot.

### 4.2 One-off data scripts: check they have all run

Earlier releases came with one-off data scripts. Each is safe to run again, and `--check` only reports what it would change. Run them **from a source checkout** (§6.1) after `npm ci`, with the production environment:

```bash
cd /opt/golden-grape/source
for s in migrate-2026-11 migrate-2026-11-11 migrate-2026-11-12 migrate-2026-11-13 migrate-2026-11-14 migrate-2026-11-17; do
  node --import tsx --env-file=/opt/golden-grape/.env scripts/$s.mts --check
done
node --import tsx --env-file=/opt/golden-grape/.env scripts/rebuild-stock.mts --check   # stock cache = ledger: "0 difference(s)"
```

Every `--check` should report nothing to change. If one reports something, take a backup (§9), run that script without `--check`, then check again.

> **Never run `npm run seed` on the production database.** The seed is for an empty database: it rewrites the seeded pages, settings and menus and overwrites the edits made in the admin.

### 4.3 A new, empty database (test or staging environments)

```bash
npm run seed -- --email <admin e-mail> --password '<password>' --name '<Full name>'
```

This creates the first admin, default settings, time slots and delivery ranges, the website content, the client's photos and a small demo catalogue. Then import the real catalogue in the admin (Import / export). Products start with no stock: they show "Épuisé" until a stock count or a receipt is posted.

## 5. Media (S3)

Photos uploaded in the admin (products, banners, the home gallery, events) are stored in an S3-compatible bucket. The bucket stays **private**: the app serves every file at `/api/media/file/<name>` and checks access, so no public bucket policy or CDN URL is needed. The brand photos in `public/brand/` ship with the code. Generated PDFs (quotations, invoices) are stored in MongoDB, not in the bucket.

**To move to Golden Grape's own bucket** (EU region recommended):

1. Create a private bucket and an access key limited to it. Turn on versioning.
2. Copy every object from the current bucket with the same keys, e.g. `aws s3 sync s3://<current-bucket> s3://<new-bucket>`. The database stores only the file names, so nothing else changes. Aniket sends the current bucket's details privately.
3. Set the new `S3_*` values and restart. Open a product page and the admin's media library to confirm the photos load.

Resized images made by Next.js are cached in `.next/cache`. In the layout of §6.1 that folder is shared between releases, so images are not re-optimised at each deployment.

## 6. Build and run

The app is built as a Next.js **standalone** server (`output: 'standalone'`): `.next/standalone/server.js` plus the `node_modules` it needs. The build needs no database and no secret; only `APP_URL` matters.

### 6.1 PM2 + nginx (what runs in production today)

The scripts used on the current server are in `scripts/server/`. They assume `/opt/golden-grape` and root; adapt the paths to your conventions.

| File | Installed as | Role |
|---|---|---|
| `deploy.sh` | `/usr/local/bin/gg-deploy` | Fetch `main`, `npm ci`, build, package the standalone release, hand it to `gg-receive-release` |
| `receive-release.sh` | `/usr/local/bin/gg-receive-release` | Unpack into `releases/<sha>`, switch the `current` symlink, `pm2 reload` (no downtime), check health, **roll back** if unhealthy, keep 3 releases |
| `ecosystem.config.cjs` | `/opt/golden-grape/ecosystem.config.cjs` | PM2 app `golden-grape`, cluster mode, `--env-file=/opt/golden-grape/.env`, `127.0.0.1:3000` |
| `nginx-goldengrape.conf` | `/etc/nginx/conf.d/goldengrape.conf` | TLS, security headers, static files, proxy (§7) |
| `gg-job.sh`, `golden-grape-jobs.cron` | `/usr/local/bin/gg-job`, `/etc/cron.d/golden-grape-jobs` | Scheduled jobs (§8) |

First installation:

```bash
# 1. layout and secrets
mkdir -p /opt/golden-grape/{releases,shared/next-cache}
install -m 600 /dev/null /opt/golden-grape/.env      # then fill it in (§3)
git clone <this repository> /opt/golden-grape/source  # private repo: a read-only deploy key or token
# `next build` (APP_URL) and the npm scripts read .env from the checkout; releases never contain it
ln -s /opt/golden-grape/.env /opt/golden-grape/source/.env

# 2. scripts and config (edit the domain in the nginx file; deploy.sh: set REPO to this repository)
cd /opt/golden-grape/source
install -m 755 scripts/server/deploy.sh /usr/local/bin/gg-deploy
install -m 755 scripts/server/receive-release.sh /usr/local/bin/gg-receive-release
install -m 755 scripts/server/gg-job.sh /usr/local/bin/gg-job
cp scripts/server/ecosystem.config.cjs /opt/golden-grape/
cp scripts/server/nginx-goldengrape.conf /etc/nginx/conf.d/goldengrape.conf
install -m 644 scripts/server/golden-grape-jobs.cron /etc/cron.d/golden-grape-jobs
timedatectl set-timezone Europe/Luxembourg

# 3. build and release (APP_URL in .env must already be the public URL: the build bakes it in)
gg-deploy
pm2 save && pm2 startup           # start on boot
```

`gg-deploy` builds on the server. To build elsewhere, e.g. in CI, run the same steps and ship the tarball:

```bash
npm ci
APP_URL=https://<official domain> NODE_OPTIONS=--max-old-space-size=2048 npm run build
cp -r .next/static .next/standalone/.next/static
rm -rf .next/standalone/public && cp -r public .next/standalone/public
tar -C .next/standalone --exclude='./.env*' -czf release.tgz .
# on the server:
SSH_ORIGINAL_COMMAND=<git sha> gg-receive-release < release.tgz
```

Automatic deployment: `gg-deploy --auto`, run every minute by cron, deploys a new commit on `main` once its CI run has passed. It reads the CI result from GitHub's public API, so on a private repository it needs a token, or leave it off and deploy by hand. Manual rollback:

```bash
ln -sfn /opt/golden-grape/releases/<sha> /opt/golden-grape/current && pm2 reload /opt/golden-grape/ecosystem.config.cjs
```

A deployment never changes the database. Data scripts (§4.2) are run by hand.

### 6.2 Docker (alternative)

`Dockerfile` builds the same standalone server on `node:24-alpine` and runs it as a non-root user on port 3000, with a health check on `/api/health`. The current server does not use Docker, and the image was not built for this release: the PM2 route above is the tested one.

```bash
docker build --build-arg APP_URL=https://<official domain> -t golden-grape .
docker run -d --name golden-grape --env-file /opt/golden-grape/.env -p 127.0.0.1:3000:3000 golden-grape
```

- Docker's `--env-file` does not remove quotes: write `MAIL_FROM=Golden Grape <hello@goldengrape.lu>` with no quotes.
- With S3 configured, the container keeps no state. Without S3, mount a writable volume at `/app/media`.
- Run the data scripts of §4.2 from a source checkout, not from the image (the image has only the built server).
- `compose.yaml` is the **local development** stack (MongoDB, Mailpit, MinIO with default passwords). Do not use it in production.

## 7. Reverse proxy

`scripts/server/nginx-goldengrape.conf` is the configuration in use. Change `server_name` and the certificate paths to the official domain (`certbot --nginx -d <domain> -d www.<domain>`). What matters in it:

- **`proxy_set_header X-Forwarded-For $remote_addr;`**: the rate limits (sign-in, forms, checkout) count per visitor from the first `X-Forwarded-For` address. The proxy must **overwrite** this header, never append to it, or a visitor could choose their own address. Never expose port 3000 directly.
- **Behind Cloudflare or another CDN**, `$remote_addr` is the CDN's address and every visitor would share one limit. Restore the real address first (`set_real_ip_from <CDN ranges>; real_ip_header CF-Connecting-IP;`) and keep the line above.
- `proxy_buffering off` (pages stream), `proxy_read_timeout 120s`, `client_max_body_size 20m` (photo and spreadsheet uploads).
- `/_next/static/` is served from disk with a one-year cache.
- Security headers: HSTS, `X-Content-Type-Options`, `X-Frame-Options SAMEORIGIN`, `Referrer-Policy`.
- Redirect `www` to the bare domain (or the reverse) so there is one origin, the one in `APP_URL`.
- The server must be able to reach its own public URL over HTTPS. The staff app's guard (`proxy.ts`) asks `/api/staff/can` on the same origin when a role has been given new areas since sign-in.

## 8. Scheduled jobs

Jobs are HTTP routes called by the host's cron with `Authorization: Bearer $CRON_SECRET`. `gg-job <name>` does this on the local port and reads the secret from `/opt/golden-grape/.env`.

| Job | Schedule (`golden-grape-jobs.cron`) | What it does |
|---|---|---|
| `quotations-expire` | daily 02:30 | Sent quotations past their validity become "Expiré" |
| `loyalty-expire` | daily 02:45 | Loyalty points past their validity expire |
| `reviews-refresh` | daily 06:15 | Google rating and reviews (does nothing without a key) |
| `low-stock-digest` | daily 07:00 | One e-mail listing the sizes at or below their alert level (nothing sent when none) |
| `outbox-process` | every minute | Messages queued for the till; in Phase 1 they are marked `no-pos` |

Run one by hand: `gg-job low-stock-digest`. Logs: `/var/log/gg-jobs.log` and `/var/log/gg-outbox.log`. Without `gg-job`:

```bash
curl -fsS -H "Authorization: Bearer $CRON_SECRET" http://127.0.0.1:3000/api/cron/<job>
```

## 9. Backups

- **Database:** Atlas Cloud Backup if the cluster tier offers it, and/or a nightly dump kept off the server:
  ```bash
  mongodump --uri "$DATABASE_URL" --gzip --archive=/root/backups/goldengrape-$(date +%F).archive.gz
  ```
  Restore into a **new** database name to check a backup, then run `rebuild-stock --check` against it:
  ```bash
  mongorestore --uri "<cluster uri>" --gzip --archive=<file> --nsFrom='goldengrape.*' --nsTo='goldengrape_restore.*'
  ```
  The dump includes the generated PDFs. Take a dump before running any data script.
- **Media:** S3 bucket versioning (§5).
- **Secrets:** a copy of `/opt/golden-grape/.env` in your password manager.

## 10. Security notes and known limits

- Access: catalogue, settings, staff and customer data are readable only by staff with the right role, or by the signed-in customer for their own records (enforced in each Payload collection, covered by integration tests). GraphQL is off. Staff screens refused to a role answer 404.
- Rate limits are stored in MongoDB (`rateLimits`, TTL), so they hold across restarts and need no Redis (§7 for the proxy requirement).
- `npm audit --omit=dev` (27 Nov 2026): `mongoose` and `dompurify` patched through `overrides`. One remaining advisory chain, `happy-dom` (high), comes in through `@lexical/headless` in Payload's rich-text editor. The app never loads that code: it is only used to parse HTML, and nothing here parses visitor HTML. It goes away with a later Payload upgrade.
- Not in this release (planned for hardening, M4.3):
  - CAPTCHA on public forms: honeypots and rate limits only
  - a Content-Security-Policy header
  - an unknown public URL (e.g. `/fr/shop/<unknown>`) shows the not-found page with HTTP 200 and `noindex`, not 404
- `deploy` in `package.json` (`ssh root@goldengrape.devsomeware.com gg-deploy`) targets the current staging server only.

## 11. Checks after each deployment

```bash
curl -fsS https://<domain>/api/health                                 # {"ok":true,"mongo":"up"}
curl -s -o /dev/null -w '%{http_code}\n' https://<domain>/api/cron/outbox-process   # 401 without the secret
gg-job outbox-process                                                 # {"ok":true,...}
pm2 logs golden-grape --lines 50 --nostream                           # no errors at start
```

Then in a browser:

1. Open `/fr`, `/fr/shop`, a product, `/fr/snack` and `/fr/checkout?mode=table`.
2. Sign in at `/admin` and at `/staff` on a phone.
3. Place one takeaway order paid at the shop and check that its confirmation e-mail arrives. Cancel it in the admin.
