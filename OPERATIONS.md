# kwik — Operations, Pilot Runbook & Incident Response

## 1. Club secretary pilot runbook

### A week before
- Pick one low-risk workshop (50–100 attendees), 2 active gates, 1 help-desk helper, and 1 backup lead.
- Request the minimum fields (`name` + optional `email` for certificates). Remove `phone`, `roll_number`, and `bio` unless genuinely justified.
- Decide the reporting Google account (prefer a continuing club-controlled account, not a graduating student's personal account).
- Rehearse with synthetic data: test invite expiry, duplicate scan, revoked Sheets reconnect, and local-only fallback.

### The day before
- Walk the venue and test mobile reception at every door and at the help desk.
- Complete an airplane-mode drill on the lowest-spec Android phone in the team. If SQLCipher encrypted storage fails to verify, **disable offline capture** and use the staffed desk.
- Test opening `/e/<EVENT_CODE>` on a phone without the app installed.

### Thirty minutes before opening
- Have volunteers sign in individually, approve shifts, verify the event strip, and confirm every phone appears on the Control Room.
- Confirm volunteers can explain the difference between **Saved on this phone** and **Checked in**.

### During arrival & closing
- Move setup/disputes away from the camera lane.
- If the Sheet status turns red while attendance keeps confirming, keep scanning — the lead handles reconnection later.
- At closing: wait for every phone to acknowledge closeout. Mark absent/lost phones explicitly via **Lost phone** (never assume zero pending from an old heartbeat!).
- Label reports **provisional** until missing devices, open cases, and export failures are reconciled.

## 2. Estimated cloud usage (planning guide — verify live pricing before production)

| Scale | Approx. Firestore writes/event | Notes |
|---|---|---|
| 100 attendees | ~800–1,200 | Presentations, attempts, projections, attendance, snapshots, exportJobs |
| 1,000 attendees | ~8,000–12,000 | Keep queries indexed & paginated; avoid hot counters above single-room scale |
| 10,000 attendees | ~80,000–120,000 | Load-test seat pools & worker concurrency before running stadium events |

Configure Cloud Billing budget alerts — note that an alert alone does **not** automatically cap spend.

## 3. Incident response & rollback

- **Broken scanner release during event:** Owner/admin calls `setEmergencyPause` (`scanningPaused: true`) — stops new scans immediately while keeping existing receipts, history, and reconciliation intact. Switch lanes to the staffed desk.
- **Publicly shared spreadsheet:** Worker detects `anyone` permission and automatically sets `status: paused` (`PUBLIC_SHARING_BLOCKED`). Restrict sharing, review already-transferred rows under the institution's incident process, and verify before resuming. Prior exposure is **not** retroactively undone.
- **Lost volunteer phone:** Revoke via **Lost phone** button (`revokeShift` with `lostDevice: true`). Keep the missing shift visible on the provisional report; offer student missing-attendance claims.
- **Suspected club impersonation:** Set club `verificationStatus: 'suspended'`, pause private transfers, verify identity through an independent campus channel.
- **Schema/migration rollback:** Offline queue migrations are additive (v1 → v2) wrapped in transactions. Never force an app update that wipes a pending encrypted queue.

## 4. Public release checklist (open founder items)

- [ ] Trademark, store listing, and domain ownership review for `kwik`
- [ ] Legal review of DPDP Act commencement dates, age handling (18+ vs verifiable parental consent), and institutional agreements
- [ ] Real Google Cloud OAuth verification & disposable test Sheet smoke test
- [ ] Physical Android & iOS development build testing (camera glare, brightness restore, SQLCipher, TalkBack/VoiceOver, airplane mode)
- [ ] Staging & production Firebase project creation, budget alerts, backup/restore drill (confirming suppression markers survive restore!)
