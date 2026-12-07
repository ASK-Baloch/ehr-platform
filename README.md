# EHR — Electronic Health Records for US hospitals and clinics

Built to the "Healthcare EHR Management System" specification (F-001–F-085, N-001–N-017, UC-01–UC-22).
Stack (spec 1.7): Node.js + Express + PostgreSQL + Sequelize + JWT + Socket.io; React + Redux Toolkit + Axios + TailwindCSS.

## Run locally

```bash
# PostgreSQL 16 running locally, with a database and user (see server/.env.example)
cd server && cp .env.example .env   # fill JWT_SECRET and DATA_ENCRYPTION_KEY
npm install && npm run db:seed      # creates tables, roles, demo staff (password Demo@2026!)
npm run dev                         # API on :4000

cd ../client && npm install && npm run dev   # web on :5173
```

For plain-HTTP local development set `COOKIE_SECURE=false` in `server/.env`.

Demo users: superadmin, admin, dr.smith, dr.lee, nurse.kim, frontdesk, pharmacist, labtech.

## Tests

```bash
cd server && npm test   # needs the ehr_test database
```

## Deploy

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md): Docker Compose with PostgreSQL, Redis, two API replicas and Nginx (TLS 1.3). Tables update automatically when the API starts. Create the first admin with `create-admin`, restore backups with `db:restore`.

## Documents

- [docs/TRACEABILITY.md](docs/TRACEABILITY.md): every requirement (F-001 to F-085, N-001 to N-017, UC-01 to UC-22) mapped to code, screens and tests.
- [docs/COMPLIANCE.md](docs/COMPLIANCE.md): HIPAA and Pakistan mapping.
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md): production setup, backups, failover, scaling.

## Languages and regions

English, Urdu (right-to-left) and Spanish. Currency (USD or PKR), tax label (sales tax or GST) and compliance frameworks (HIPAA, Pakistan) are settings.

## Build status

| Phase | Scope | Status |
|---|---|---|
| 1 | Sign-in, 2FA, lockout, password reset, roles, staff, departments, settings, audit log | Done |
| 2 | Patients and scheduling | Done |
| 3 | Clinical records | Done |
| 4 | Lab and pharmacy | Done |
| 5 | Billing and finance | Done |
| 6 | Reports, compliance, messaging, deployment and hardening | Done |
