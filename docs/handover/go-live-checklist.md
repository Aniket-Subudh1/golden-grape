# Go-live checklist: Phase 1 launch

For APPLUX and Golden Grape, before the site opens on the official domain. Phase 1 has takeaway orders, delivery of shop goods, table reservations, events and catering requests, all **paid on site or by bank transfer**. wallee, the live CashMag connection and invoicing configuration come later. The technical steps are explained in [`deployment.md`](deployment.md).

## A. Infrastructure (APPLUX)

- [ ] Server with Node 24.22.1+, nginx, pm2, time zone `Europe/Luxembourg` (deployment §2)
- [ ] `/opt/golden-grape/.env` filled in, mode 600, with:
  - [ ] `APP_URL` = the official https origin
  - [ ] the current `PAYLOAD_SECRET`, received from Aniket (deployment §3.1)
  - [ ] a new `CRON_SECRET`
- [ ] Atlas: the new server's IP allow-listed; a database user limited to `readWrite` on `goldengrape` (deployment §4.1)
- [ ] Data scripts: every `--check` reports nothing; `rebuild-stock --check` shows 0 differences (deployment §4.2)
- [ ] Media copied to Golden Grape's own private bucket (EU region, versioning on); `S3_*` set; photos load on a product page (deployment §5)
- [ ] SMTP for the sending domain of `MAIL_FROM`, with SPF, DKIM and DMARC published in DNS; a test e-mail reaches Gmail and Outlook without landing in spam
- [ ] DNS for the domain (and `www`) pointing to the server; TLS certificate (certbot); one canonical host, matching `APP_URL`
- [ ] nginx from `scripts/server/nginx-goldengrape.conf` with the new `server_name`. If Cloudflare is in front: real-IP settings (deployment §7)
- [ ] Cron jobs installed (`/etc/cron.d/golden-grape-jobs`, `gg-job`) and one job run by hand (deployment §8)
- [ ] Backups: a nightly database dump or Atlas backup, kept off the server, and one test restore (deployment §9)
- [ ] Uptime monitor on `https://<domain>/api/health`
- [ ] The current staging address (`goldengrape.devsomeware.com`) redirects with a 301 to the official domain, or is switched off, so search engines see one site
- [ ] Google Search Console: domain verified, `https://<domain>/sitemap.xml` submitted

## B. Back office (Golden Grape, in `/admin`)

- [ ] **Infos de la boutique › Boutique et contact › Comptes bancaires**: at least one account (holder, IBAN, BIC), one marked as default. **Every delivery order is paid by bank transfer**, so the customer sees these details on the confirmation page and in the e-mail. Without an account, a transfer order shows no IBAN.
- [ ] **Stock.** Every tracked product starts at 0 and shows "Épuisé" on the site until a stock count is posted (Boutique et stock › Inventaires, or a count file under Import / export). Products that are not tracked, such as counter dishes, are not affected.
- [ ] Infos de la boutique › Boutique et contact: name, address, phone, e-mail, Google Maps link, social links
- [ ] Infos de la boutique › Horaires: opening hours and extra closing days (Christmas, New Year)
- [ ] Créneaux: the pickup, delivery and table rules (interval, capacity, notice, first and last table slot)
- [ ] Livraison par distance: distance ranges, fee, minimum order, free-delivery threshold
- [ ] Pages légales: the final texts (mentions légales, CGV, confidentialité, cookies) are **published**
- [ ] Infos de la boutique › Modules et alertes: switch on only the modules in use. Switch on *Caisse* only if the till's daily sales file will be imported. Set the low-stock alert e-mail.
- [ ] Équipe: one account per staff member with the right role; test accounts removed or disabled
- [ ] Test data left by earlier checks cancelled or deleted: orders, reservations, bookings, test products and customers
- [ ] Products without a photo (e.g. the Bifana dishes) given one
- [ ] Invoices (when they are first issued): legal mentions and VAT rates confirmed by the accountant (Infos de la boutique › Factures). Until then every invoice prints "DRAFT".

## C. Final tests on the official domain (APPLUX)

- [ ] `/api/health` answers `{"ok":true,"mongo":"up"}`
- [ ] FR, EN, DE and PT home pages, shop, a product, Comptoir, events, catering, contact, on a phone and a computer
- [ ] Takeaway order **paid at the shop**: the confirmation page and e-mail arrive, the order is in the admin, then cancelled
- [ ] Delivery order **by transfer**: the bank details are on the confirmation page and in the e-mail; recording the payment confirms the order
- [ ] Table reservation with a pre-order: pending, then accepted in the admin; the customer's e-mails arrive
- [ ] Contact form and catering request: they reach `MAIL_STAFF_TO`
- [ ] Customer account: sign-up, sign-in, password reset e-mail
- [ ] Staff app on a phone (`/staff`): sign-in, orders, scanning
- [ ] No page shows the staging address in a link or e-mail

## D. After launch (Phase 2, not needed to open)

- wallee online payments (M4.1)
- live CashMag connection (M4.2)
- invoicing configuration with the accountant
- hardening (M4.3): CAPTCHA on forms, Content-Security-Policy, 404 status on unknown public pages, backup and restore scripts
