# Deployment

The production stack is in `docker-compose.yml`:

| Service | What it does |
|---|---|
| `db` | PostgreSQL 16 |
| `redis` | Shares live updates (Socket.io) between API replicas (N-016) |
| `api1`, `api2` | Two identical API replicas (N-010, N-011) |
| `web` | Nginx: serves the React app, terminates TLS 1.3 (N-005), balances and fails over between replicas |

## 1. Prepare the host

- A Linux host with Docker Engine 24+ and the Compose plugin.
- Disk encryption for the volumes that hold patient data (`pgdata`, `uploads`, `backups`). Use LUKS on your own servers, or encrypted disks on your cloud provider (AWS EBS encryption, Azure Disk Encryption, GCP default encryption). The app already encrypts sensitive fields, uploaded files and backups itself (F-076). Disk encryption covers the rest of the database.
- Firewall: open only ports 80 and 443.
- If you host on a cloud provider in the US, sign a Business Associate Agreement (BAA) with it before storing real patient data.

## 2. Configure

```bash
cp .env.example .env
# Generate each key and paste it into .env:
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Fill in `POSTGRES_PASSWORD`, `JWT_SECRET`, `DATA_ENCRYPTION_KEY`, `BACKUP_ENCRYPTION_KEY` and `APP_URL`. Optional: `SMTP_URL` (email), `TWILIO_*` (SMS), `STRIPE_SECRET_KEY` (card payments; without it a payment simulator is used).

Keep a copy of `DATA_ENCRYPTION_KEY` and `BACKUP_ENCRYPTION_KEY` in a password manager or a key vault, away from the server. **Without them, encrypted fields and backups cannot be read.** Never commit `.env`.

## 3. TLS certificate

Put the certificate and key in `deploy/certs/` as `fullchain.pem` and `privkey.pem`.

- **Production:** use a real certificate, for example from Let's Encrypt. Nginx runs as user id 101, so make the key readable by that user only:
  ```bash
  sudo chown 101:101 deploy/certs/privkey.pem && sudo chmod 600 deploy/certs/privkey.pem
  ```
- **Testing:** `sh deploy/gen-selfsigned-cert.sh your-hostname` makes a self-signed pair.

## 4. Start

```bash
docker compose up -d --build
docker compose ps        # all services should become "healthy"
```

On start, the API creates and updates its own database tables and reference data (roles, permissions, medicines, lab tests). Nobody needs to run a migration by hand. Only one replica migrates at a time. To turn this off, set `DB_AUTO_MIGRATE=false`.

### Create the first Super Admin

Demo users are never loaded in production. Create the first administrator once:

```bash
docker compose exec -e ADMIN_PASSWORD='<a strong password>' api1 \
  node dist/scripts/create-admin.js --username jdoe --email jdoe@hospital.org --name "Jane Doe"
```

Sign in, turn on two-factor sign-in under **My account**, then create the other staff accounts under **Users**.

### First settings (Admin → Settings)

| Setting | US | Pakistan |
|---|---|---|
| `billing.currency` | USD | PKR |
| `billing.tax_label` | Sales tax | GST |
| `billing.tax_registration_number` | (state permit, optional) | NTN / STRN |
| `compliance.frameworks` | `["HIPAA"]` | `["HIPAA","PK"]` or `["PK"]` |
| `security.ip_allowlist` | Office network ranges (F-081), optional | same |

Each user picks English, Urdu or Spanish from the language menu in the top bar.

### File storage (photos, scans, medical images)

By default, uploads are kept in the `uploads` volume. To use cloud storage instead, set `STORAGE_DRIVER=s3` with `S3_BUCKET` and `S3_REGION`, plus credentials (`AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`, or a role). Other S3-compatible services such as Cloudflare R2, Wasabi or MinIO also need `S3_ENDPOINT`. Files are encrypted by the app before upload, so the bucket never holds readable patient data. Keep the bucket private, turn on versioning, and for US data sign a BAA with the provider. Switching drivers does not move existing files: copy the `uploads` volume into the bucket (same paths, under `S3_PREFIX`) first.

### Printers

Payment receipts print on regular paper (Receipt) or on 80 mm thermal receipt printers (Thermal), from the invoice screen. Set the thermal printer's paper size to 80 mm and margins to none.

## 5. Backups and restore (F-079, N-012)

- A backup runs every day at `backup.hour` (default 2 AM, local time). Each one is a `pg_dump`, gzipped and encrypted with AES-256-GCM, kept in the `backups` volume for `retention.backup_days` (default 30 days).
- Admins can run one now and see the history under **Security & compliance → Backups**.
- **Copy backups off the server.** A backup on the same disk does not survive losing that disk. Sync the `backups` volume to other storage every day (for example S3 with Object Lock, or another site).

Restore into an **empty** database:

```bash
docker compose exec db createdb -U ehr ehr_restored
docker compose exec api1 node dist/scripts/restore.js /data/backups/<file>.sql.gz.enc \
  --into postgres://ehr:<password>@db:5432/ehr_restored
```

Or decrypt to a SQL file with `--out restore.sql`. The restore needs the same `BACKUP_ENCRYPTION_KEY` that wrote the backup. Test a restore at least once a quarter.

## 6. Failover and scaling (N-010, N-011, N-016)

- Nginx sends each user to one replica and moves them to the other if it stops answering or returns a server error, so users keep working when a replica fails. In testing, with one replica stopped, 20 of 20 requests still succeeded.
- Each replica has a health check (`/api/health`, which also checks the database). Docker restarts a replica that fails.
- To add capacity, add `api3`, `api4` to `docker-compose.yml` and to the `upstream` block in `deploy/nginx/nginx.conf`. The API keeps no state in memory, so replicas can be added freely.
- For database high availability, use a managed PostgreSQL with a standby (AWS RDS Multi-AZ, Azure Flexible Server with HA, or Patroni on your own servers) and point `DATABASE_URL` at it.

## 7. Updating

```bash
git pull
docker compose up -d --build
```

Tables update automatically on start.

## 8. Monitoring

- `docker compose logs -f api1 api2 web`
- Uptime check on `https://<host>/api/health` (returns 503 if the database is down).
- Security alerts (F-085) appear under **Security & compliance → Alerts** and are sent to admins as notifications.

## 9. CI (N-009)

`.github/workflows/ci.yml` runs on every push and pull request:

- The server tests against PostgreSQL 16.
- The client build.
- `npm audit` and a Trivy scan of the code.
- Builds both images, runs `nginx -t` and scans the images with Trivy.

## 10. Performance checks (N-001 to N-004)

```bash
cd server
npm run perf:seed     # adds 10,000 synthetic patients to the dev database (never run on production)
npm run perf:load     # 100 virtual users for 30 seconds against http://localhost:4000
```

Last run: 10,883 requests, 0 errors, every endpoint p95 under 700 ms.
