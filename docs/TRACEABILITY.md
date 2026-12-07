# Requirements traceability

Every requirement in the specification (`EHR_Management_System (1).pdf`) and the client SRS, mapped to where it lives in the code and how it is tested. Both documents use the same F-/N- ids.

**Status:** Done = built and tested. Partial = built, with the gap stated. Ready = built, but can only be proven in production.

**API** paths are under `server/src/`, **Screens** under `client/src/`, **Tests** under `server/tests/` (run with `npm test` in `server/`).

## Where the client SRS and the US build differ

| SRS says | This build |
|---|---|
| English + Urdu (N-015) | English, Urdu (right-to-left) and Spanish, switchable per user |
| GST reports (F-075) | Tax label setting: GST or sales tax; tax registration number (NTN/STRN) on invoices; USD or PKR |
| Pakistan healthcare data regulations | HIPAA safeguards, plus Pakistan checks in the compliance report when `compliance.frameworks` includes PK (docs/COMPLIANCE.md) |
| (US market) | ICD-10-CM, CPT, NPI, CVX, LOINC codes; FHIR R4 export; Stripe card payments |

## Functional requirements (F-001 to F-085)

| Id | Requirement | Priority | Status | API | Screens | Tests | Notes |
|---|---|---|---|---|---|---|---|
| F-001 | System shall provide login with email/username and password | High | Done | `routes/auth.ts` | `pages/auth/Login.tsx` | `auth.test.ts` |  |
| F-002 | System shall implement role-based dashboard redirection | High | Done | `rbac.ts`<br>`routes/auth.ts` | `lib/nav.ts`<br>`pages/Dashboard.tsx`<br>`pages/OpsDashboard.tsx` | `auth.test.ts` |  |
| F-003 | System shall support password reset via email | High | Done | `routes/auth.ts` | `pages/auth/ForgotPassword.tsx`<br>`pages/auth/ResetPassword.tsx` | `auth.test.ts` |  |
| F-004 | System shall enforce password complexity (8+ chars, special character, number) | Medium | Done | `config.ts`<br>`utils/password.ts` | `pages/auth/ResetPassword.tsx`<br>`pages/account/Account.tsx` | `auth.test.ts` |  |
| F-005 | System shall implement session timeout after 15 minutes of inactivity | High | Done | `config.ts`<br>`middleware/auth.ts`<br>`routes/auth.ts` | `lib/useIdleTimeout.ts` | `auth.test.ts` |  |
| F-006 | System shall support two-factor authentication (2FA) | Medium | Done | `routes/auth.ts`<br>`services/settings.ts`<br>`utils/totp.ts` | `pages/account/Account.tsx`<br>`pages/auth/Login.tsx` | `auth.test.ts` |  |
| F-007 | System shall log all login attempts for audit purposes | High | Done | `routes/auth.ts` | `pages/admin/AuditLogs.tsx` | `auth.test.ts` |  |
| F-008 | System shall allow account lockout after 3 failed login attempts | Medium | Done | `config.ts`<br>`routes/auth.ts` | `pages/auth/Login.tsx`<br>`pages/admin/Users.tsx` | `auth.test.ts` |  |
| F-009 | System shall provide "Remember Me" option | Low | Done | `routes/auth.ts` | `pages/auth/Login.tsx` | `auth.test.ts` |  |
| F-010 | System shall encrypt all passwords using bcrypt | High | Done | `utils/password.ts` | none (server side) | `auth.test.ts` | bcrypt, cost factor 12. |
| F-011 | System shall auto-generate unique 8-digit Medical Record Number (MRN) | High | Done | `routes/patients.ts` | `pages/patients/RegisterPatient.tsx` | `patients.test.ts` |  |
| F-012 | System shall store patient demographics (name, DOB, gender, blood group) | High | Done | `routes/patients.ts` | `pages/patients/RegisterPatient.tsx` | `patients.test.ts` |  |
| F-013 | System shall store contact information (phone, email, address) | High | Done | `routes/patients.ts` | `pages/patients/RegisterPatient.tsx` | `patients.test.ts` |  |
| F-014 | System shall store emergency contact details | High | Done | `routes/patients.ts` | `pages/patients/RegisterPatient.tsx` | `patients.test.ts` |  |
| F-015 | System shall record insurance information | Medium | Done | `routes/patients.ts` | `pages/patients/RegisterPatient.tsx` | `patients.test.ts` | Payer, plan, member and group ids; used for claims (F-070). |
| F-016 | System shall upload and store patient profile photo | Low | Done | `routes/patients.ts` | `components/WebcamCapture.tsx`<br>`pages/patients/PatientChart.tsx` | `patients.test.ts` |  |
| F-017 | System shall flag critical allergies prominently | High | Done | `routes/patients.ts` | `pages/patients/PatientChart.tsx` | `patients.test.ts` |  |
| F-018 | System shall maintain visit history chronologically | High | Done | `routes/patients.ts` | `pages/patients/PatientChart.tsx`<br>`pages/clinical/ClinicalTab.tsx` | `clinical.test.ts` (UC-14, portal visibility) |  |
| F-019 | System shall allow patient data export as PDF | Medium | Done | `routes/patients.ts`<br>`services/pdf.ts` | `pages/patients/PatientChart.tsx` | `patients.test.ts` |  |
| F-020 | System shall support patient search by MRN, name, or phone | High | Done | `routes/patients.ts` | `components/PatientPicker.tsx` | `patients.test.ts` |  |
| F-021 | System shall generate patient registration card | Medium | Done | `routes/patients.ts`<br>`services/pdf.ts` | `pages/patients/PatientChart.tsx` | `patients.test.ts` |  |
| F-022 | System shall track patient admission/discharge dates | High | Done | `routes/patients.ts` | `pages/patients/PatientChart.tsx` | `patients.test.ts` |  |
| F-023 | System shall support multiple patient categories (OPD, IPD, Emergency) | Medium | Done | `routes/patients.ts` | `pages/patients/RegisterPatient.tsx`<br>`pages/patients/PatientList.tsx` | `patients.test.ts` |  |
| F-024 | System shall maintain family medical history | Low | Done | `routes/patients.ts`<br>`models/index.ts` | `pages/patients/PatientChart.tsx` | `patients.test.ts` |  |
| F-025 | System shall allow patient portal self-registration | Medium | Done | `routes/portal.ts`<br>`services/settings.ts` | `pages/portal/PortalRegister.tsx` | `patients.test.ts` |  |
| F-026 | System shall display doctor's daily appointment schedule | High | Done | `routes/appointments.ts` | `pages/clinical/ClinicalDashboard.tsx`<br>`pages/scheduling/Appointments.tsx` | `scheduling.test.ts` |  |
| F-027 | System shall allow doctors to view complete patient medical history | High | Done | `routes/clinical.ts`<br>`routes/patients.ts` | `pages/clinical/ClinicalTab.tsx` | `clinical.test.ts` (UC-14, clinical lists) |  |
| F-028 | System shall support SOAP note documentation | High | Done | `routes/clinical.ts` | `pages/clinical/Encounter.tsx` | `clinical.test.ts` (UC-10) |  |
| F-029 | System shall allow digital prescription creation | High | Done | `routes/clinical.ts` | `pages/clinical/RxEditor.tsx` | `clinical.test.ts` (UC-11) |  |
| F-030 | System shall include drug database with dosage suggestions | Medium | Done | `data/medicines.ts`<br>`routes/clinical.ts`<br>`scripts/bootstrap.ts` | `pages/clinical/RxEditor.tsx` | `clinical.test.ts` |  |
| F-031 | System shall flag drug allergies during prescription creation | High | Done | `data/medicines.ts`<br>`routes/clinical.ts`<br>`services/clinical-safety.ts` | `pages/clinical/RxEditor.tsx` | `clinical.test.ts` |  |
| F-032 | System shall support prescription printing and PDF export | High | Done | `routes/clinical.ts`<br>`services/clinical-pdf.ts` | `pages/clinical/RxEditor.tsx` | `clinical.test.ts` (UC-11 PDF) |  |
| F-033 | System shall allow lab test orders with electronic requisition | High | Done | `routes/lab.ts` | `pages/lab/LabOrderForm.tsx` | `lab-pharmacy.test.ts` (UC-12) |  |
| F-034 | System shall display lab results with trend graphs | Medium | Done | `data/labtests.ts`<br>`routes/lab.ts` | `pages/clinical/ClinicalTab.tsx`<br>`pages/lab/LabWorklist.tsx` | `lab-pharmacy.test.ts` (UC-13 trend series) |  |
| F-035 | System shall support medical image upload (X-ray, MRI, etc.) | Medium | Done | `routes/clinical.ts` | `pages/clinical/Encounter.tsx` | `clinical.test.ts` | X-ray, MRI, CT, ultrasound, ECG and others; files stored encrypted. |
| F-036 | System shall allow doctor notes and follow-up scheduling | High | Done | `routes/clinical.ts` | `pages/clinical/Encounter.tsx` | `clinical.test.ts` |  |
| F-037 | System shall calculate BMI automatically from height/weight | Low | Done | `routes/clinical.ts`<br>`services/clinical-safety.ts` | `pages/clinical/Encounter.tsx` | `clinical.test.ts` (UC-09 BMI) |  |
| F-038 | System shall support referral to other specialists | Medium | Done | `routes/clinical.ts`<br>`services/clinical-pdf.ts` | `pages/clinical/Encounter.tsx` | `clinical.test.ts` |  |
| F-039 | System shall provide clinical decision support alerts | Low | Done | `routes/clinical.ts`<br>`services/clinical-safety.ts` | `pages/clinical/RxEditor.tsx` | `clinical.test.ts` (UC-11 safety checks) |  |
| F-040 | System shall allow e-signature on prescriptions | High | Done | `routes/clinical.ts` | `pages/clinical/RxEditor.tsx` | `clinical.test.ts` |  |
| F-041 | System shall display doctor availability calendar | High | Done | `routes/appointments.ts` | `components/BookingModal.tsx`<br>`pages/scheduling/Availability.tsx` | `scheduling.test.ts` |  |
| F-042 | System shall allow online appointment booking | High | Done | `routes/appointments.ts` | `components/BookingModal.tsx` | `scheduling.test.ts` |  |
| F-043 | System shall send SMS/email appointment reminders | Medium | Done | `services/reminders.ts`<br>`services/settings.ts` | `pages/admin/Compliance.tsx` (deliveries) | `scheduling.test.ts` | SMS via Twilio and email via SMTP when configured; failed sends are retried. |
| F-044 | System shall support walk-in patient registration | High | Done | `routes/appointments.ts` | `pages/scheduling/Queue.tsx` | `scheduling.test.ts` |  |
| F-045 | System shall manage queue status display | Medium | Done | `routes/appointments.ts` | `pages/scheduling/Queue.tsx` | `scheduling.test.ts` |  |
| F-046 | System shall allow appointment rescheduling and cancellation | High | Done | `routes/appointments.ts` | `components/BookingModal.tsx` | `scheduling.test.ts` |  |
| F-047 | System shall block double-booking of the same time slot | High | Done | `routes/appointments.ts` | `components/BookingModal.tsx` | `scheduling.test.ts` |  |
| F-048 | System shall generate daily appointment reports | Medium | Done | `routes/appointments.ts` | `pages/scheduling/Appointments.tsx` | `scheduling.test.ts` |  |
| F-049 | System shall support recurring appointments | Low | Done | `routes/appointments.ts` | `components/BookingModal.tsx` | `scheduling.test.ts` |  |
| F-050 | System shall calculate estimated patient wait times | Low | Done | `routes/appointments.ts`<br>`services/settings.ts` | `pages/scheduling/Queue.tsx` | `scheduling.test.ts` |  |
| F-051 | System shall record vital signs (BP, temperature, pulse, SpO2, weight) | High | Done | `routes/clinical.ts`<br>`services/clinical-safety.ts` | `pages/clinical/Encounter.tsx`<br>`components/VitalsChart.tsx` | `clinical.test.ts` (UC-09) |  |
| F-052 | System shall flag abnormal vital signs with color coding | High | Done | `routes/clinical.ts`<br>`services/clinical-safety.ts` | `pages/clinical/Encounter.tsx` | `clinical.test.ts` (UC-09 abnormal flags) |  |
| F-053 | System shall maintain immunization records | Medium | Done | `data/icd10.ts`<br>`routes/clinical.ts` | `pages/clinical/ClinicalTab.tsx` | `clinical.test.ts` |  |
| F-054 | System shall document past surgeries and procedures | High | Done | `routes/clinical.ts` | `pages/clinical/ClinicalTab.tsx` | `clinical.test.ts` |  |
| F-055 | System shall record current medications (active medication list) | High | Done | `routes/clinical.ts` | `pages/clinical/ClinicalTab.tsx` | `clinical.test.ts` (F-030 current medications) |  |
| F-056 | System shall support problem list with ICD-10 codes | Medium | Done | `data/icd10.ts`<br>`routes/clinical.ts` | `pages/clinical/ClinicalTab.tsx` | `clinical.test.ts` | Coded with ICD-10-CM. |
| F-057 | System shall generate discharge summaries | High | Done | `routes/clinical.ts`<br>`services/clinical-pdf.ts` | `pages/clinical/Encounter.tsx` | `clinical.test.ts` |  |
| F-058 | System shall maintain growth charts for pediatric patients | Low | Done | `routes/clinical.ts` | `components/VitalsChart.tsx`<br>`pages/clinical/ClinicalTab.tsx` | `clinical.test.ts` |  |
| F-059 | System shall allow voice-to-text notes entry | Low | Done | `routes/clinical.ts` | `components/Dictation.tsx` | manual check (needs a microphone) | Uses the browser's speech recognition (Chrome, Edge, Safari). |
| F-060 | System shall support customizable clinical documentation templates | Medium | Done | `routes/clinical.ts` | `pages/clinical/Encounter.tsx` | `clinical.test.ts` (templates) |  |
| F-061 | System shall maintain medicine inventory with low-stock alerts | High | Done | `routes/pharmacy.ts` | `pages/pharmacy/Inventory.tsx` | `lab-pharmacy.test.ts` (UC-15) |  |
| F-062 | System shall track medicine expiry dates | High | Done | `routes/pharmacy.ts`<br>`scripts/bootstrap.ts`<br>`services/settings.ts` | `pages/pharmacy/Inventory.tsx` | `lab-pharmacy.test.ts` (UC-15 expiry) |  |
| F-063 | System shall support barcode scanning for medicines | Medium | Done | `routes/pharmacy.ts` | `components/BarcodeInput.tsx`<br>`pages/pharmacy/Inventory.tsx` | `lab-pharmacy.test.ts` (UC-15 barcode) | Works with USB scanners (keyboard input) and camera scanning. |
| F-064 | System shall check drug-drug interactions before dispensing | High | Done | `routes/pharmacy.ts`<br>`scripts/bootstrap.ts`<br>`services/clinical-safety.ts` | `pages/pharmacy/Dispensing.tsx` | `lab-pharmacy.test.ts` |  |
| F-065 | System shall generate bills with itemized breakdown | High | Done | `routes/billing.ts`<br>`services/billing-pdf.ts` | `pages/billing/InvoiceDetail.tsx` | `billing.test.ts` (UC-17) |  |
| F-066 | System shall calculate taxes and discounts automatically | Medium | Done | `routes/billing.ts`<br>`services/settings.ts` | `pages/billing/billing-lib.tsx` | `billing.test.ts` | Tax label is a setting: "Sales tax" (US) or "GST" (Pakistan), with a tax registration number on invoices. |
| F-067 | System shall support multiple payment methods | High | Done | `routes/billing.ts` | `pages/billing/InvoiceDetail.tsx` | `billing.test.ts` | Cash, card (Stripe when STRIPE_SECRET_KEY is set, otherwise a simulator), check, bank transfer and insurance. |
| F-068 | System shall generate receipt with unique invoice number | High | Done | `routes/billing.ts`<br>`services/billing-pdf.ts`<br>`services/settings.ts` | `pages/billing/InvoiceDetail.tsx` | `billing.test.ts` (UC-18 receipts) |  |
| F-069 | System shall maintain patient billing history | High | Done | `routes/billing.ts` | `pages/billing/BillingTab.tsx`<br>`pages/billing/Invoices.tsx` | `billing.test.ts` |  |
| F-070 | System shall support insurance claim processing | Medium | Done | `routes/billing.ts`<br>`services/billing-pdf.ts` | `pages/billing/InvoiceDetail.tsx`<br>`pages/billing/Invoices.tsx` | `billing.test.ts` | Claims carry ICD-10-CM, CPT and NPI codes. |
| F-071 | System shall generate daily/weekly financial reports | Medium | Done | `routes/finance.ts` | `pages/finance/Finance.tsx` | `billing.test.ts` |  |
| F-072 | System shall track due payments and send payment reminders | Medium | Done | `routes/billing.ts`<br>`services/settings.ts` | `pages/billing/InvoiceDetail.tsx`<br>`pages/billing/Invoices.tsx` | `billing.test.ts` |  |
| F-073 | System shall support return/refund processing | Low | Done | `routes/billing.ts` | `pages/billing/InvoiceDetail.tsx` | `billing.test.ts` |  |
| F-074 | System shall calculate profit margins per medicine | Low | Done | `routes/pharmacy.ts` | `pages/pharmacy/Inventory.tsx` | `lab-pharmacy.test.ts` |  |
| F-075 | System shall generate GST/tax compliance reports | Medium | Done | `routes/finance.ts`<br>`services/settings.ts` | `pages/finance/Finance.tsx` | `billing.test.ts` | GST or sales tax report, depending on the tax label setting. |
| F-076 | System shall encrypt all data at rest and in transit | High | Done | `routes/patients.ts`<br>`services/storage.ts`<br>`utils/crypto.ts` | none (server side) | `patients.test.ts` (F-016 encrypted photo)<br>`compliance.test.ts` (F-079 encrypted backup) | At rest: field-level AES-256-GCM for sensitive fields, encrypted files and backups. In transit: TLS 1.3 only at Nginx. Database volume encryption is a hosting step (docs/DEPLOYMENT.md). |
| F-077 | System shall maintain comprehensive audit logs for all system actions | High | Done | `app.ts`<br>`routes/admin.ts`<br>`services/audit.ts` | `pages/admin/AuditLogs.tsx` | `admin.test.ts` |  |
| F-078 | System shall implement data anonymization for analytical reports | High | Done | `routes/reports.ts`<br>`services/anonymize.ts` | `pages/reports/Reports.tsx` | `compliance.test.ts` | De-identified extracts: no direct identifiers, ZIP3, age bands, per-export pseudonyms, small cells (<11) suppressed. |
| F-079 | System shall support automatic database backups | High | Done | `routes/compliance.ts`<br>`scripts/restore.ts`<br>`services/backup.ts`<br>`services/settings.ts` | `pages/admin/Compliance.tsx` | `compliance.test.ts` | Daily encrypted pg_dump, kept 30 days; restore script included. |
| F-080 | System shall allow data export in FHIR format | Medium | Done | `routes/compliance.ts`<br>`services/fhir.ts` | `pages/patients/PatientChart.tsx`<br>`pages/portal/PortalHome.tsx` | `compliance.test.ts` | HL7 FHIR R4 bundle (Patient, Condition, Observation, MedicationRequest and more). |
| F-081 | System shall implement IP-based access restrictions | Low | Done | `middleware/security.ts`<br>`routes/compliance.ts`<br>`services/settings.ts` | `pages/admin/Settings.tsx` | `auth.test.ts` |  |
| F-082 | System shall provide privacy consent management | High | Done | `routes/compliance.ts`<br>`routes/portal.ts`<br>`services/consent.ts`<br>`services/reminders.ts` | `components/ConsentPanel.tsx` | `compliance.test.ts` |  |
| F-083 | System shall support configurable data retention policies | Medium | Done | `routes/compliance.ts`<br>`services/retention.ts` | `pages/admin/Compliance.tsx` | `compliance.test.ts` | Retention policy job; audit logs are never kept for less than 6 years. |
| F-084 | System shall generate regulatory compliance reports | Medium | Done | `routes/compliance.ts`<br>`services/settings.ts` | `pages/admin/Compliance.tsx` | `compliance.test.ts` | HIPAA checks, plus Pakistan checks when the PK framework is on (docs/COMPLIANCE.md). |
| F-085 | System shall detect and alert on suspicious access patterns | Low | Done | `app.ts`<br>`routes/compliance.ts`<br>`services/security-alerts.ts`<br>`services/security-monitor.ts` | `pages/admin/Compliance.tsx` | `compliance.test.ts` | Rules: mass record access, after-hours access, repeated failed logins, bulk export, repeated denials. |

## Non-functional requirements (N-001 to N-017)

| Id | Requirement | Status | Evidence | Notes |
|---|---|---|---|---|

## Use cases (UC-01 to UC-22)

| Id | Use case | Status | API | Screens | Tests |
|---|---|---|---|---|---|
| UC-01 | Process Login | Done | `routes/auth.ts` | `pages/auth/Login.tsx` | `auth.test.ts` |
| UC-02 | Reset Password | Done | `routes/auth.ts` | `pages/auth/ForgotPassword.tsx`<br>`pages/auth/ResetPassword.tsx` | `auth.test.ts` |
| UC-03 | Manage User Account & Role | Done | `rbac.ts`<br>`routes/admin.ts` | `pages/admin/Users.tsx`<br>`pages/admin/Roles.tsx` | `admin.test.ts` |
| UC-04 | Register Patient | Done | `routes/patients.ts` | `pages/patients/RegisterPatient.tsx` | `patients.test.ts` |
| UC-05 | Search / View Patient | Done | `routes/patients.ts` | `pages/patients/PatientList.tsx`<br>`pages/patients/PatientChart.tsx` | `patients.test.ts` (F-020) |
| UC-06 | Manage Patient Safety & Supporting Details | Done | `routes/patients.ts` | `pages/patients/PatientChart.tsx` | `patients.test.ts` |
| UC-07 | Book Appointment | Done | `routes/appointments.ts` | `components/BookingModal.tsx`<br>`pages/scheduling/Appointments.tsx` | `scheduling.test.ts` (booking) |
| UC-08 | Manage Appointment / Walk-In Queue | Done | `routes/appointments.ts` | `pages/scheduling/Queue.tsx`<br>`pages/scheduling/QueueDisplay.tsx` | `scheduling.test.ts` (walk-ins) |
| UC-09 | Record Vital Signs | Done | `routes/clinical.ts` | `pages/clinical/Encounter.tsx` | `clinical.test.ts` |
| UC-10 | Create SOAP Note | Done | `routes/clinical.ts` | `pages/clinical/Encounter.tsx` | `clinical.test.ts` |
| UC-11 | Create & E-Sign Prescription | Done | `routes/clinical.ts` | `pages/clinical/Encounter.tsx`<br>`pages/clinical/RxEditor.tsx` | `clinical.test.ts` |
| UC-12 | Create Lab Order | Done | `data/labtests.ts`<br>`routes/lab.ts`<br>`services/settings.ts` | `pages/lab/LabOrderForm.tsx` | `lab-pharmacy.test.ts` |
| UC-13 | Enter / View Lab Results | Done | `routes/lab.ts` | `pages/lab/LabWorklist.tsx` | `lab-pharmacy.test.ts` |
| UC-14 | Complete Clinical Visit | Done | `routes/clinical.ts`<br>`services/clinical-pdf.ts` | `pages/clinical/Encounter.tsx` | `clinical.test.ts` |
| UC-15 | Manage Medicine Inventory | Done | `routes/pharmacy.ts`<br>`services/settings.ts` | `pages/pharmacy/Inventory.tsx` | `lab-pharmacy.test.ts` |
| UC-16 | Dispense Prescription | Done | `routes/pharmacy.ts` | `pages/pharmacy/Dispensing.tsx` | `lab-pharmacy.test.ts` |
| UC-17 | Generate Invoice | Done | `data/fees.ts`<br>`routes/billing.ts` | `pages/billing/Invoices.tsx` | `billing.test.ts` |
| UC-18 | Process Payment / Insurance / Refund | Done | `routes/billing.ts`<br>`services/payments.ts` | `pages/billing/InvoiceDetail.tsx` | `billing.test.ts` |
| UC-19 | Generate Reports & Export Data | Done | `routes/compliance.ts`<br>`routes/reports.ts`<br>`services/fhir.ts` | `pages/reports/Reports.tsx` | `compliance.test.ts` |
| UC-20 | Manage Privacy Consent | Done | `routes/compliance.ts`<br>`services/consent.ts` | `components/ConsentPanel.tsx` | `compliance.test.ts` |
| UC-21 | Review Audit & Suspicious Access | Done | `routes/admin.ts`<br>`routes/compliance.ts`<br>`services/security-alerts.ts`<br>`services/security-monitor.ts` | `pages/admin/Compliance.tsx` | `compliance.test.ts` |
| UC-22 | Send Notifications & Reminders | Done | `routes/compliance.ts`<br>`routes/notifications.ts`<br>`services/delivery.ts`<br>`services/reminders.ts` | `pages/messages/Messages.tsx`<br>`components/EmergencyAlerts.tsx` | `compliance.test.ts` |

## Screens and interfaces (section 2.5)

| Spec item | Where | Tests |
|---|---|---|
| Login and registration pages | `pages/auth/Login.tsx`, `pages/portal/PortalRegister.tsx` | `auth.test.ts`, `patients.test.ts` (F-025) |
| Role-specific dashboards for all 8 roles | `pages/Dashboard.tsx` (admins: today's appointments, beds, money, stock, alerts), `pages/clinical/ClinicalDashboard.tsx` (doctor, nurse, front desk), `pages/OpsDashboard.tsx` (pharmacist, lab), `pages/portal/PortalHome.tsx` (patient) | `auth.test.ts` (F-002) |
| Patient registration form | `pages/patients/RegisterPatient.tsx` | `patients.test.ts` |
| Appointment calendar view | `components/WeekCalendar.tsx` (week), day list and doctor availability calendar | `scheduling.test.ts` |
| Prescription editor with drug database | `pages/clinical/RxEditor.tsx` | `clinical.test.ts` (UC-11) |
| Billing invoice generator | `pages/billing/Invoices.tsx`, `pages/billing/InvoiceDetail.tsx` | `billing.test.ts` |
| Admin configuration panel | `pages/admin/Settings.tsx`, `Users.tsx`, `Roles.tsx`, `Departments.tsx` | `admin.test.ts` |
| Report viewer with charts | `pages/reports/Reports.tsx`, `pages/finance/Finance.tsx` | `compliance.test.ts` (UC-19) |
| Barcode scanner | `components/BarcodeInput.tsx` (USB scanner or camera) | `lab-pharmacy.test.ts` (barcode lookup) |
| Thermal printer | 80 mm receipt: `services/billing-pdf.ts` `thermalReceiptPdf`, Thermal button on the invoice | `billing.test.ts` (F-067) |
| Webcam | `components/WebcamCapture.tsx` (patient photo) | `patients.test.ts` (F-016) |
| SMS gateway | `services/sms.ts` (Twilio) | `scheduling.test.ts` (F-043), `compliance.test.ts` (retries) |
| Email | `services/mailer.ts` (SMTP) | `auth.test.ts` (F-003) |
| Payment gateway | Stripe in `routes/billing.ts` (simulator when no key) | `billing.test.ts` (F-067) |
| Cloud storage | `services/storage.ts`: local disk or any S3-compatible bucket (`STORAGE_DRIVER=s3`) | `storage.test.ts` (S3 test runs in CI) |

## Known gaps to close before go-live

- **Translations (N-015):** page text beyond navigation and sign-in needs Urdu and Spanish translation by a native speaker.
- **Uptime (N-010) and page load on real hosting (N-002):** measure after deployment.
- **Microservices (N-017):** the code is split by domain and ready to separate, but runs as one service today.
- **Legal review:** the compliance mapping is technical, not legal advice. A HIPAA privacy officer and Pakistani counsel should review it.
