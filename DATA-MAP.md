# kwik — Data Map & Privacy Inventory

> **Legal disclaimer:** The retention windows and notices below are configurable pilot proposals, **not** legal advice. Before any live campus pilot in India, verify current Digital Personal Data Protection Act commencement notifications, rules, age-handling requirements, and institutional governance with qualified reviewers.

## Field inventory

| Field | Supplied by | Who can view | Cached / stored | Leaves kwik? | Default retention | Correction route |
|---|---|---|---|---|---|---|
| Login email | Student (Auth) | Student only (Auth/API) | Firebase Auth | **Never** (never copied to Sheets or club email!) | Account lifetime | Account recovery / email change |
| Display name (`name`) | Student | Student, authorised lead (within retention), Sheet if approved | `profiles`, frozen `snapshots`, Sheet | Only if requested & approved | 30 days post-event (pilot default) | Edit profile (future) or Correction case (past receipt) |
| Contact email (`email`) | Student (optional) | Student, lead if approved | `profiles`, frozen `snapshots`, Sheet | Only if requested & approved | 30 days post-event | Correction / Field removal case |
| Phone (`phone`) | Student (optional, off by default) | Student, lead if approved | `profiles`, frozen `snapshots`, Sheet | Only if requested & approved | 30 days post-event | Field removal case |
| Roll number (`roll_number`) | Student affiliation (text) | Student, lead if approved | `profiles/affiliations`, `snapshots`, Sheet | Only if requested & approved | 30 days post-event | Correction case |
| Branch, year, college | Student affiliation | Student, lead if approved | `profiles/affiliations`, `snapshots`, Sheet | Only if requested & approved | 30 days post-event | Correction case |
| Short bio (`bio`, ≤150 graphemes) | Student (optional) | Student, lead if approved | `profiles`, `snapshots`, Sheet | Only if requested & approved | 30 days post-event | Correction / Field removal case |
| QR presentation handle | Server (256-bit random) | Student device only (SHA-256 stored server-side) | Encrypted SQLCipher briefly while offline | Never to Sheets or logs | 60s (+15s grace); offline wiped on ack | Invalidate active codes |
| Volunteer scanner projection | Server | That volunteer only | `scannerProjections/{uid}/items` | No | Shift closeout | None (contains zero PII) |
| Aggregate report | Server | Faculty reviewer | Computed per request | No individual rows | Event archive | Small groups `<5` suppressed |

## Sample plain-language disclosure notice (version `2026-12-v1`)

> Meridian Coding Club needs your name to record attendance for Git to Cloud. You can optionally share your email. The club saves approved details in its restricted Google Sheet. Planned retention ends 28 Jan 2027. You can request a correction from your receipt.

## Deletion, suppression & CSV transformation notes

- **Deletion suppression (`suppressions/{attendanceId}`):** When a deletion case is approved, the snapshot is redacted (`values: {}`, `redacted: true`), a suppression marker is saved, and any delayed/replayed creation job skips repopulating the spreadsheet.
- **Disconnected destination honesty:** If Google Sheets is disconnected when removal is approved, the case enters `app_removed_club_pending` — kwik never falsely claims external downloads, screenshots, or historical Google revisions were recalled.
- **CSV formula safety (`packages/contracts/src/csv.ts`):** When downloading CSV reports, any cell beginning with `=`, `+`, `-`, `@`, `\t`, `\r`, or `\n` (including after leading whitespace/control chars) is prefixed with `'` to prevent spreadsheet formula execution. Direct Google Sheets API writes use `valueInputOption=RAW`, preserving exact original text without apostrophes.

## Cleanup schedule

Run `POST /v1/commands/runCleanupJob` periodically:
- Expired presentation hashes: removed 1 hour after grace expiry.
- Declined manual request records: removed 24 hours after decline.
- Event snapshots: access stops immediately at `retentionUntilMs` even before physical deletion runs.
