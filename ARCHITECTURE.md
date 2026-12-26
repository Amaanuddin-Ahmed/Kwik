# kwik — Architecture & Trust Boundaries

## 1. Core design rule: server owns consent, attendance, and delivery

- **Clients (`apps/web`, `apps/mobile`) never write sensitive Firestore documents directly.** Every mutation runs through authenticated `services/api` commands using Firestore transactions.
- **Firestore rules (`firestore.rules`)** default to deny, allow zero client writes (`allow write: if false`), and scope client reads strictly to personal projections (`inboxProjections/{uid}/items`, `scannerProjections/{uid}/items`, own `profile`, own `assignments`, own `attendance` receipts, own `grants`, own `cases`).
- **Three separate decisions stay separate in code and UI:**
  1. **Physical entry** (at the gate; host policy controls whether provisional amber allows entering).
  2. **Attendance record** (authoritative server transaction keyed uniquely by `${sessionId}_${subjectUid}`).
  3. **External delivery** (durable server outbox `exportJobs` → `rowMap` → Google Sheets or Local Test Sink).

## 2. Two independent queues

1. **Volunteer phone queue (`apps/mobile/src/offline/`)**: Encrypted SQLCipher database partitioned by `account_uid`. Protects offline prepared permits the server has not acknowledged yet. Cleared of raw QR handles immediately after storing durable server references.
2. **Server export queue (`exportJobs` + `services/worker`)**: Protects agreed attendance rows that Google Sheets has not acknowledged yet. Never blocks attendance confirmation.
3. **Human approval requests (`requests` + `inboxProjections`)**: Belong to neither retry queue; they carry their own deadline (default 120s online, up to 12h for queued offline manual review).

## 3. Sequence diagrams

### Live manual approval handshake

```mermaid
sequenceDiagram
  participant Student as Student Phone (S05/S07)
  participant Volunteer as Volunteer Scanner (O06)
  participant API as kwik API (services/api)
  participant DB as Firestore (Transactions)
  participant Worker as Export Worker (services/worker)

  Student->>API: issuePresentation (general)
  API->>DB: store sha256(handle), 60s expiry (+15s grace)
  API-->>Student: kwik:v1:g:<random>
  Volunteer->>API: submitScan(operationId, qr, assignmentId)
  API->>DB: TX verify shift active, gate ok, unique pointer
  DB-->>API: create request + inboxProjection + scannerProjection (no PII)
  API-->>Volunteer: WAIT_FOR_APPROVAL + matchingPhrase
  Student->>API: decideRequest(approve, selectedFields, previewRev)
  API->>DB: TX recheck shift, policy, seat, profile -> commit attendance + snapshot + exportJob
  API-->>Student: CHECKED_IN + receiptSuffix
  DB-->>Volunteer: scannerProjection resolved (no email/phone/roll)
  Worker->>DB: read exportJob + desired snapshot + reserve rowMap
  Worker-->>Student: (attendance already confirmed even if Sheet lags)
```

### Offline capture & settlement

```mermaid
sequenceDiagram
  participant Student as Student (pre-event)
  participant Vol as Volunteer (offline SQLCipher)
  participant API as kwik API
  participant DB as Firestore

  Student->>API: prepareSession(prepareOffline=true)
  API->>DB: store offlinePermit (display window + settlement deadline)
  Vol->>Vol: capture -> commit encrypted SQLite row -> show "Saved on this phone"
  Note over Vol: Reconnects later, single drain coordinator leases batch
  Vol->>API: uploadCapture(batch <= 50)
  API->>DB: per-item check: shift revoked? clock uncertain? past settlement? duplicate?
  API-->>Vol: independent outcome per item (confirmed / duplicate / wait / quarantine)
  Vol->>Vol: store durable server_ref -> wipe raw qr_payload
```

### Uncertain Google Sheets delivery

```mermaid
sequenceDiagram
  participant Worker as Export Worker
  participant RM as rowMap (Firestore)
  participant Sheet as Google Sheets (RAW)

  Worker->>RM: reserve deterministic rowIndex (never blind append)
  Worker->>Sheet: inspectDestination (check account + public sharing)
  Worker->>Sheet: readRange row 1 (validate headers)
  Worker->>Sheet: readRange rowIndex (check existing ref & rev)
  alt Row already matches expected ref & revision (prior timeout!)
    Worker->>RM: mark delivered (NO duplicate write!)
  else Row blank
    Worker->>Sheet: writeRowRaw (explicit "" for unapproved/cleared cells)
    Worker->>Sheet: readRange rowIndex (verify after write, normalise trailing empties)
  else Foreign content or moved row
    Worker-->>Worker: quarantine ROW_MOVED / ROW_CONFLICT (never overwrite neighbour!)
  end
```
