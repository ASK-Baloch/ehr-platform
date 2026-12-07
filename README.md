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

## Build status
- Phase 1 (foundation, sign-in, 2FA, lockout, password reset, RBAC, staff/departments/wards, settings, audit log): done
- Phases 2–6: see the build plan
