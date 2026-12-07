# Compliance mapping: HIPAA and Pakistan

This maps the safeguards in the app to the rules they help meet. **It is a technical mapping, not legal advice.** Have a HIPAA privacy/security officer (US) and Pakistani counsel (Pakistan) review it before go-live. Most rules also need policies, training, contracts and physical safeguards that software alone cannot provide.

The live version of this check is **Security & compliance → Compliance report** (F-084). It reads the current settings and data and can be downloaded as JSON, CSV or PDF. Set `compliance.frameworks` to `["HIPAA"]`, `["PK"]` or both.

## HIPAA Security Rule (45 CFR 164 Subpart C)

| Rule | What the app does | Where |
|---|---|---|
| 164.312(a)(1) Access control, unique user IDs | Every staff member and patient has their own account; 8 roles with granular permissions; patients see only their own record | F-002, UC-03, `server/src/rbac.ts` |
| 164.312(a)(2)(iii) Automatic logoff | Sessions end after 15 minutes idle | F-005 |
| 164.312(a)(2)(iv) Encryption at rest | AES-256-GCM for SSNs, 2FA secrets, uploaded files and backups; disk encryption for the database volume (see DEPLOYMENT.md) | F-076 |
| 164.312(b) Audit controls | Every sign-in, record view, change, export and refused action is logged with user, time and IP; logs kept 7 years by default, never under 6 | F-077, F-083 |
| 164.312(c) Integrity | Signed notes and prescriptions are locked; corrections are addenda; backups carry a SHA-256 checksum | F-028, F-040, F-079 |
| 164.312(d) Authentication | bcrypt passwords (cost 12), lockout after 3 failures, TOTP two-factor sign-in, optional IP allowlist | F-006, F-008, F-010, F-081 |
| 164.312(e)(1) Transmission security | HTTPS with TLS 1.3 only, HSTS | N-005 |
| 164.308(a)(1)(ii)(D) Information system activity review | Suspicious-access alerts (mass access, after hours, failed logins, bulk export, repeated denials), reviewed and closed with notes | F-085, UC-21 |
| 164.308(a)(7)(ii)(A) Data backup plan | Daily encrypted backups, 30-day retention, tested restore script | F-079, N-012 |
| 164.308(a)(7)(ii)(B) Disaster recovery | Restore procedure; two API replicas with automatic failover | DEPLOYMENT.md |
| 164.514(b) De-identification | Research extracts drop direct identifiers, use ZIP3 and age bands (90+), replace ids with per-export pseudonyms and hide groups under 11 | F-078 |

## HIPAA Privacy Rule

| Rule | What the app does | Where |
|---|---|---|
| 164.520 Notice of Privacy Practices | Acknowledgement recorded at registration and in the portal | F-082, UC-20 |
| 164.522 Restrictions and confidential communications | Patients and staff record consent per category (SMS, email, family disclosure, information exchange, research, marketing); reminders and exports respect withdrawals | F-082 |
| 164.524 Right of access | Patients download their record as FHIR R4 from the portal | F-080 |
| 164.528 Accounting of disclosures | Per-patient access report, for admins and for the patient | UC-21 |
| 164.502(b) Minimum necessary | Role permissions limit each role to the data its job needs; reports use counts or de-identified data | F-002, F-078 |
| 164.530(j) Retention | Audit logs kept at least 6 years | F-083 |

## Pakistan

Pakistan does not yet have an enacted general data protection law. The Personal Data Protection Bill was still pending as of late 2026. The app is built to its draft principles so it is ready if the bill passes, alongside the laws that already apply.

| Rule | What the app does | Where |
|---|---|---|
| Prevention of Electronic Crimes Act 2016, s.3–5 (unauthorized access to systems and data) | Role-based access, audit trail, lockout, suspicious-access alerts | F-002, F-077, F-085 |
| Constitution Art. 14 and PMDC Code of Ethics (patient confidentiality) | Access limited by role; every record view logged; patients can see who opened their record | F-077, UC-21 |
| Healthcare commission standards (for example Punjab Healthcare Commission MSDS, Islamabad Healthcare Regulatory Authority Act 2018): complete, retained medical records | Structured visit records, signed notes, daily backups, retention policy | F-018, F-028, F-079, F-083 |
| Personal Data Protection Bill (draft): consent before processing | Consent recorded per category with time and who recorded it | F-082 |
| Personal Data Protection Bill (draft): data subject access | Patient portal download and access report | F-080, UC-21 |
| Personal Data Protection Bill (draft): security and breach detection | Encryption, TLS 1.3, suspicious-access alerts | F-076, F-085 |
| Sales Tax Act 1990 and provincial sales tax on services (GST) | Tax label set to GST, NTN/STRN printed on invoices, GST report | F-066, F-075 |

## Not covered by software

- Signed Business Associate Agreements with the hosting, SMS, email and payment providers (US).
- A written risk analysis (164.308(a)(1)(ii)(A)), policies, workforce training and sanctions.
- Physical security of servers and workstations.
- Breach notification procedures: HHS and patients within 60 days in the US. Notification rules under the Pakistan bill when it is enacted.
- Professional translation of the Urdu and Spanish screens (N-015).
