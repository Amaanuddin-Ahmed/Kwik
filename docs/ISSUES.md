# Issue and repair log

The [baseline](https://github.com/Amaanuddin-Ahmed/Kwik/commit/00e7becfda69279374732d16a00395d38e899520) preserved the original local code. This list covers observed problems, source-review findings, and failures during the repair. The [matrix](TRACEABILITY.md) records individual outcomes and further checks. A code change alone does not establish a pass.

## Findings and changes

| Reproduction or review finding | Cause and effect | Change | Check |
|---|---|---|---|
| Start from clean dependencies | Tests imported an absent dist-test artifact | Build test helpers before unit and offline runs | test:all |
| Install the mobile client independently | No pinned mobile lock and bundler problems resolving shared dependencies | Added mobile lock, Metro configuration and missing native dependencies | Mobile typecheck and both Expo exports |
| Sign up with a failed mail request | Send errors were swallowed and verify route could skip the handler | Explicit send feedback, resend limit, independent action handler and refresh | Auth, live delivery pending |
| Reload before proof | User state alone was insufficient evidence for pass and workspace access | Provider reload, token refresh, bootstrap checks, API and Firestore guards | Auth, Identity and Rules |
| Navigate directly to success or use a different action type | Route state and reset flow could misrepresent the provider result | Check code and purpose, require real action completion and clear sensitive URLs | Auth |
| Change login while an old address is still verified | Pending operation could accept the wrong address | Match the verified target to the pending operation before finalising or repairing | Auth and Identity |
| Switch on a shared device | Credentials, account labels and listeners could survive navigation | Clear form and session state, offer session-only use, masked opt-in hints, ignore obsolete callbacks | Auth, K13–K15 device variants outstanding |
| Try live configuration | Server always injected emulator defaults | Development defaults scoped to local modes, staging validation and explicit client variables | verify:env and Unit |
| Follow an event link while signed out | Auth and profile setup could discard the event | Preserve invitation through signup, verification, profile creation and registration | Journey |
| Edit college or select another record | Reused ID could overwrite an affiliation, late refresh could overwrite the next form | Separate immutable institution IDs, transactional selection and revision checks, await form refresh, preserve old terms | Identity and Journey |
| Review an old academic request | Claim could target an unrelated affiliation or client-defined namespace | Derive scheme server-side, match institution, roll and pending claim, guard final decisions | Identity, legacy pending records need migration review |
| Search Dance and type rapidly | Substring matched guidance and slow results could replace newer ones | Match word starts and ignore superseded responses | Unit and Journey |
| Review membership, appoint an officer or transfer ownership | Missing web workflows, decisions could repeat and authority could change after proposal | Private per-applicant notes, one final decision, active term and successor checks, two-party handover and institutional proof request | Identity and club screens |
| Publish a workshop with distinct gates | Basic event form lacked policy detail and preview | Editable template, sessions, gates, capacity, field purposes, retention, invite link and publication | Journey |
| Claim a roster reference | Duplicate groups, contact addresses and session mismatch could give ambiguous results | Preview and basis confirmation, quarantine both duplicates, bind to verified login and event context | Gate and Journey |
| Claim the last seat or repeat a reservation | Capacity and admission paths did not share a reliable reservation rule | Transactional waitlist, lead offer, countdown, claim or decline, one seat charged once | Gate and Journey |
| Switch event or gate in a busy workspace | Details and controls could stay attached to earlier selections | Clear dependent state, scope lanes and ignore out-of-date loads | Journey, full interruption matrix pending |
| Duplicate or uncertain scan | Retries could lose the original operation or scope | Preserve scan ID, check original result, validate session, gate, shift, policy and entry window | Gate |
| Complete a review after another scan | Resolved projection overwrote gate ID with an empty value, so the lane filter hid it | Merge terminal outcome without touching original gate, keep pending rows separate from most recent response | Gate B01 and browser B03 |
| Submit many scans to one room | Repeated concurrent transaction conflicts increased latency | Serialize same-session work locally while retaining Firestore transaction checks | Section 15, multiple API processes and real workloads outstanding |
| End a session or event | Missing overall closeout and stale public state | Close new entry transactionally, update public sessions, constrain earlier offline capture times, display provisional counts and missing devices | Gate and Journey |
| Open pass and scanner on native client | Placeholder pass text and scanner result did not do a real check-in | Auth and onboarding, rotating SVG, approval, camera callbacks, gate selection, original operation lookup, brightness and protected storage checks | Expo export only, hardware outstanding |
| Upload after connectivity loss | Context, retries, repeat manual reviews and stale grant checks needed stronger boundaries | Account-scoped drain, clock checks, readiness probe, assignment heartbeat, replay protection and settlement window checks | Queue and Gate |
| Prepare and hide an offline pass | End time could outlast entry and status implied remote cancellation | Use display cutoff and explain in-memory code and manual remote withdrawal | A10 still partial |
| Set up Google reporting | OAuth completion and selected event binding were incomplete | State and PKCE, approved return origin, role and event checks, encrypted credential storage, scoped account and tab binding | Worker mocks only, real consent pending |
| Change destination permissions or layout | Incomplete permission data or a changed destination could be unsafe | Restricted sharing checks, exact tab, account and header checks, pause on uncertainty and reconcile by reference | Worker, live Google outstanding |
| Read register or export as reviewer | Private fields and report scope needed explicit coverage | Enforce scoped test register access, suppression, selected fields, blank cells and aggregate-only reporting | Gate, Rules, Worker and Journey |
| Use a narrow phone | Crowded controls and inconsistent pass and navigation styling | Emerald ticket mark with folded mint k, responsive navigation, revised type and spacing, date tiles, accessible labels and reflow | Auth and Journey, board review pending |
| Build web assets | Initial entry bundle exceeded 900 kB and a first split introduced a circular chunk | Separate React, Firebase and QR decoder chunks, keep Firebase modules together | build:web |
| Read previous coverage totals | Grouped test names were being treated as full acceptance passes | Separate executed automated checks from per-requirement assessments | TEST-REPORT and audit CSV |

## Remaining release work

- Verify real email delivery, return links on physical phones, timed expiry and abuse throttling. Add independently verified alternate contact and linked-provider recovery. Native login is session-only.
- Finish durable offline student passes and pending withdrawals, interrupted handovers, background settlement, physical SQLCipher recovery, camera denial and accessibility drills. A synced phone can still have unseen work after going offline.
- Finish affiliation dispute resolution, per-field conflict review, unknown colleges, club claim moderation and recovery, self-registration, event postponement, certificate explanations and per-destination erasure tracking.
- Validate live OAuth, disconnect, renewal and private register readback. Complete scheduled retries, controlled rebuild and in-flight removal reconciliation. Review staging indexes, legacy pending claim migration, retention, backups, cost and operational controls before any real cohort.
- Recheck all UI states against original boards and independent release checklist when available. Arrange a physical gate rehearsal and independent first-time volunteer review. No release, production deployment or main-branch merge is implied.
