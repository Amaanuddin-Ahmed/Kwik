# kwik traceability

The two supplied text parts cover 13 boards of eight states, 50 original cases and 30 K cases. The [CSV](audit-checklist.csv) is derived from that written specification. The independent kit CSV and nine reference boards were unavailable. Earlier baseline counts do not establish coverage.

- The 104 screen assessments include 22 working locally, 81 partial, 1 missing.
- The 80 acceptance assessments include 62 partial, 12 passed locally, 1 missing, 5 blocked.

Working locally records the primary interaction in the named surface. Passed locally means the stated behavior was exercised at the level shown in the evidence column. Partial includes untested UI variants, mocks in place of live providers and missing elements. Blocked requires external access or a physical participant. Missing indicates an absent workflow. Unrun is kept distinct from failure. No board is visually signed off.

## Evidence and reproduction

Start with the [README](../README.md) and [test report](../TEST-REPORT.md). Open the named route with the appropriate synthetic role, or run the listed suite and locate the case or exercise. Each row describes the observed scope or the next regression check. [Issue log](ISSUES.md) maps findings to causes and changes. An evidence key for an incomplete row identifies the closest check or the outstanding drill.

| Key | Implementation and evidence |
|---|---|
| Auth | Sections 06 and 09. Web authentication, EmailAction and identity handlers. tests/browser/auth.mjs |
| Journey | Sections 06, 07, 10 and 12. tests/browser/journey.mjs on the web client with synthetic accounts |
| Gate | Sections 08–11 and 15. API organise, student, checkin and cases-exports handlers. tests/integration/acceptance.test.ts |
| Identity | Identity and clubs handlers, tests/integration/mgit-k-cases.test.ts |
| Unit | Shared contracts, design and policy checks in tests/unit |
| Queue | Section 11. Native queue code against Node SQLite in tests/offline |
| Worker | Section 12. Local sink or mocked HTTP in tests/worker/sheets-worker.test.ts |
| Rules | Section 09. firestore.rules and tests/rules/firestore.rules.test.ts |
| Visual | Sections 05–07. Partial screen inspection and route inventory in apps/web/src/views. Comparison pending |
| Device | Sections 11 and 15–18. Native sources under apps/mobile. Physical checks pending |

## Screen and case index

| ID | Requirement | Entry or service | Status | Evidence | Observations and remaining work |
|---|---|---|---|---|---|
| 01.1 | Home | /home | Working locally | Journey | Browser sign-in and return to student home. Date, active pass and upcoming events shown. |
| 01.2 | My pass | /pass | Working locally | Journey | Chrome rendered the rotating SVG and the journey decoded it without identity text. |
| 01.3 | Share details | /pass → Review | Working locally | Journey | Student approved only the requested name in the live emulator journey. |
| 01.4 | Checked in | /history | Partial | Visual | Receipt available after check-in. Dedicated receipt link and return focus need testing. |
| 01.5 | Create event | /organise → Events & join | Working locally | Journey | Created a workshop with two gates, previewed and published it. |
| 01.6 | Live dashboard | /organise → Control room | Partial | Visual | Report, role suppression and refresh available. Continuous updates under load unverified. |
| 01.7 | Scanner | /organise → Scanner | Partial | Visual | Decoded pass submitted through the form. Camera and physical feedback pending. |
| 01.8 | Sync centre | mobile scanner → Shifts and sync | Partial | Device | Account queue and retry implemented. Needs native recovery and status drills. |
| 02.1 | Welcome | /welcome | Partial | Visual | Auth and account creation paths present. First launch tour incomplete. |
| 02.2 | Create your pass | /profile/edit | Working locally | Journey | Signup and save returned to the pass and invitation in Chrome. |
| 02.3 | Edit profile | /profile/edit | Partial | Visual | Identity and contact edits need full conflict recovery checks. |
| 02.4 | Privacy | /pass | Partial | Visual | Sharing defaults and field review available. No separate privacy route. |
| 02.5 | History | /history | Partial | Visual | Receipts and cases displayed together. Pending and empty variants need review. |
| 02.6 | Attendance details | /history → receipt | Partial | Visual | Snapshot and case actions inline. Full receipt deep link outstanding. |
| 02.7 | Join as volunteer | /organise → Scanner | Working locally | Journey | One-use code submitted by a second signed-in user in Chrome. |
| 02.8 | Your shift | /organise → Scanner | Partial | Visual | Shift available after lead approval. Native practice flow unverified. |
| 03.1 | My events | /organise → Events & join | Partial | Visual | Workspace selection exercised. Full list filters outstanding. |
| 03.2 | Manage event | /organise → Control room | Partial | Visual | Selected event details available. Complete edit and schedule workflows pending. |
| 03.3 | Connect a sheet | /organise → Sheets & sync | Partial | Visual | Local binding worked. Google OAuth and consent untested. |
| 03.4 | Sheet settings | /organise/sheets | Partial | Visual | Local reconciliation verified. Live permission and reconnect states unverified. |
| 03.5 | Volunteers | /organise → Staff & roster | Working locally | Journey | Lead created a scoped invitation and approved a volunteer. |
| 03.6 | Join request | /organise → Staff & roster | Partial | Visual | Approve exercised. Decline and expiry variants need further review. |
| 03.7 | Attendance report | /organise → Control room | Partial | Visual | Lead and aggregate reports tested via API. Browser downloads need verification. |
| 03.8 | Duplicate | /organise → Scanner | Partial | Visual | Duplicate protection in API. Physical scanner presentation unverified. |
| 04.1 | Saved offline | mobile scanner | Partial | Device | Durable save gate and provisional status implemented. Device restart needed. |
| 04.2 | Waiting | /organise → Scanner | Working locally | Journey | A second scan stayed pending while the earlier decision resolved in its own lane row. |
| 04.3 | Declined | /organise → Scanner | Partial | Visual | Second student declined from a browser. Native lane reset and feedback unverified. |
| 04.4 | Expired | /pass | Partial | Visual | Rotation and expired state. Sleep and offline return need device tests. |
| 04.5 | Full | /events/{code} | Partial | Visual | Full result tested at decision. No standalone capacity route. |
| 04.6 | Walk-in | /organise → Staff & roster | Partial | Visual | Assisted arrival action. Guest resolution and policy UX unverified. |
| 04.7 | Sync paused | /organise/sheets | Partial | Visual | Worker pause exercised with simulated revoked access only. |
| 04.8 | Scan not saved | mobile scanner | Partial | Device | Storage failure stops capture in queue tests. Device UI untested. |
| 05.1 | Notifications | /inbox | Partial | Visual | Unread filters and read action. Push and target navigation incomplete. |
| 05.2 | Account settings | /settings | Partial | Visual | Theme, text size and account actions. Native equivalence incomplete. |
| 05.3 | Security | /security | Partial | Visual | Reauthentication and change tested. All device list actions need regression. |
| 05.4 | Data privacy | /settings + /pass | Partial | Visual | Data export and field choices split across surfaces. |
| 05.5 | Request correction | /history → correction | Partial | Visual | Single-row correction tested through API. UI incomplete for all field types. |
| 05.6 | Request status | /history → cases | Partial | Visual | Case summary shown. External resolution tracker incomplete. |
| 05.7 | Help | /support | Partial | Visual | Help and route guidance. Campus escalation unverified. |
| 05.8 | Delete account | /account/delete | Partial | Visual | Suppression and dependency denial tested. Full erasure job outstanding. |
| 06.1 | Splash | app startup | Partial | Auth | Bootstrap and verification gating exercised. Native interruption untested. |
| 06.2 | Welcome back | /login | Working locally | Auth | Login exercised in Chrome, layout checked at six widths. |
| 06.3 | Create account | /signup | Working locally | Auth | Created fresh synthetic users through Firebase Auth Emulator. |
| 06.4 | Verify email | /verify + /auth/action | Partial | Auth | Cross-context link, refresh and no resend tested. Real mailbox pending. |
| 06.5 | Forgot password | /password/request | Partial | Auth | Emulator reset request worked. Delivery and throttling need live tests. |
| 06.6 | Reset password | /auth/action | Working locally | Auth | Purpose and provider checks, reset and replay rejection in Chrome. |
| 06.7 | Password updated | /password/done | Working locally | Auth | Completed reset and signed back in with the replacement password. |
| 06.8 | Account recovery | /recover | Partial | Auth | Assistance available. Previously linked identity recovery unavailable. |
| 07.1 | Discover | /discover | Partial | Visual | Event listing, search, filters and offer response. Empty variants need checking. |
| 07.2 | Event details | /events/{code} | Working locally | Journey | Public preview and return through signup exercised. |
| 07.3 | Registration | /events/{code} | Partial | Visual | Linked roster reference through verified login. Full self-registration form outstanding. |
| 07.4 | Advance approval | /pass → prepare | Partial | Visual | Grant and expiry service tested. All consent variants need UI tests. |
| 07.5 | Prepare offline | /pass → prepare offline | Partial | Visual | Single-use permit issued. Web holds the code only while the page stays open. |
| 07.6 | Offline pass | /pass | Partial | Visual | Display deadline enforced. No persistent protected student permit on native. |
| 07.7 | Waitlist | /events/{code} | Working locally | Journey | Joined, withdrew and rejoined from Chrome. |
| 07.8 | Seat offer | /discover | Partial | Visual | Offer and decline exercised in Chrome. Claim and expiry exercised in API. Alerts pending. |
| 08.1 | Profile overview | /profile | Partial | Visual | Overview with masked roll. Full visual comparison pending. |
| 08.2 | College and programme | /profile → Academic | Partial | Visual | MGIT programmes and majors available. Other colleges limited to fixtures and pending choice. |
| 08.3 | Class and section | /profile → Academic | Working locally | Journey | Set a semester, advanced the term and checked stored history in Chrome. |
| 08.4 | Roll number | /profile → Academic | Partial | Visual | Text roll and private review. Cross-college regression in integration suite. |
| 08.5 | Professional links | /profile → Links | Partial | Visual | Provider-specific validators. More link types supported on server than form. |
| 08.6 | About and skills | /profile → About | Partial | Visual | Bio, interests and skills. Grapheme limit tested independently. |
| 08.7 | Switch college | /profile → Colleges | Working locally | Journey | Changed college and switched back by record ID in Chrome. Original text roll was restored. |
| 08.8 | Sharing preview | /pass → Review | Partial | Visual | Per-request choices available. Full standalone preview outstanding. |
| 09.1 | Club directory | /clubs | Working locally | Journey | Dance, Microcosm and IIC disambiguation in Chrome and unit tests. |
| 09.2 | Club page | /clubs → Open | Partial | Visual | Evidence and joinability shown. Per-club content unverified. |
| 09.3 | My clubs | /clubs → My clubs | Partial | Visual | Follow, applications, roles and pending ownership. Full account lifecycle pending. |
| 09.4 | Apply to join | /clubs → Apply | Partial | Visual | Application and sharing inputs. Clarification path incomplete. |
| 09.5 | Review applications | /organise → Staff & roster | Partial | Visual | Separate review queue and private notes. API blocks repeat decisions. |
| 09.6 | Suggest a club | /clubs → Suggest | Partial | Visual | Similar results tested. Moderator UI incomplete. |
| 09.7 | Claim or verify a club | /clubs → Request ownership review | Partial | Visual | Proof route and reference sent privately. Institutional decision pipeline pending. |
| 09.8 | Leadership handover | /organise → Staff + /clubs → My clubs | Partial | Visual | Ownership handover tested both ways via API. Recovery and credential renewal pending. |
| 10.1 | Account chooser | /login | Partial | Auth | Masked opt-in remembered labels. Native remembered sign-in unavailable. |
| 10.2 | Switch with pending scans | mobile settings | Partial | Device | Queue ownership protected in tests. Encrypted device-switch drill unavailable. |
| 10.3 | Returning sign-in | /login | Partial | Auth | Returning sign-in and session choice. Native sessions currently ephemeral. |
| 10.4 | Verify it’s you | /security | Working locally | Auth | Incorrect password denied before email change in Chrome. |
| 10.5 | Change email | /security | Partial | Auth | New login confirmation tested via emulator. Real mailbox pending. |
| 10.6 | Check the new inbox | /security + /auth/action | Partial | Auth | Second context completed the new address link. Live delivery pending. |
| 10.7 | Email change result | /auth/action + /security | Working locally | Auth | Verified email change preserved UID and profile locally. |
| 10.8 | Security link expired | /auth/action | Partial | Auth | Wrong-purpose and spent links rejected. Timed expiry untested. |
| 11.1 | Sign-in assistance | /recover | Partial | Visual | Generic recovery help. Institutional assisted review pending. |
| 11.2 | Roll claim conflict | /profile → Academic | Partial | Visual | Conflict denial scoped to applicant. Dispute escalation incomplete. |
| 11.3 | Academic review | /verifier | Partial | Visual | Scoped API review tested with conflicting roll numbers. Reviewer UI needs testing. |
| 11.4 | Profile conflict | /profile | Partial | Visual | Revision conflict with discard or keep form. No per-field merge. |
| 11.5 | Semester change | /profile → Academic | Working locally | Journey | Advanced a semester with confirmation and checked prior term history in Chrome. |
| 11.6 | Missing attendance | /history | Partial | Visual | Event and desk reference form. Assisted verification workflow needs testing. |
| 11.7 | Correction review | /organise → Cases | Partial | Visual | Lead review and single-row correction tested at service level. |
| 11.8 | Data removal tracker | /history → cases | Missing | Visual | No comprehensive tracker for each external copy and backup. |
| 12.1 | Event format | /organise → Events & join | Partial | Visual | Template selection and policy defaults. All formats need browser coverage. |
| 12.2 | Sessions and gates | /organise → Events & join | Partial | Visual | Multiple sessions and gates. Advanced rules only available through service. |
| 12.3 | Field and purpose builder | /organise → Fields and reasons | Partial | Visual | Purpose, required and optional choices. Complex combinations need review. |
| 12.4 | Roster import | /organise → Staff & roster | Working locally | Journey | Preview and consent required before commit. Duplicates checked by service. |
| 12.5 | Publishing preview | /organise → Preview invitation | Partial | Visual | Publication exercised. Blocker-specific summary incomplete. |
| 12.6 | Share invitation | /organise → Control room | Partial | Visual | Invitation and clipboard fallback. Distinct share QR outstanding. |
| 12.7 | Invite and revoke helpers | /organise → Staff & roster | Partial | Visual | Scoped invite and approval. Revocation tested via API. Rotation UX pending. |
| 12.8 | Postpone or cancel | /organise → Staff & roster | Partial | Visual | Cancel session with confirmation. Postponement and affected-count preview pending. |
| 13.1 | Device readiness | mobile scanner | Partial | Device | Encryption probe, role, clock and policy gates. Hardware untested. |
| 13.2 | Pending desk | /organise → Scanner | Partial | Visual | Scoped outcomes by assignment. Full queue triage incomplete. |
| 13.3 | Wrong session | /organise → Scanner | Partial | Visual | Server rejects wrong session. Device follow-up untested. |
| 13.4 | Exit and re-entry | mobile scanner | Partial | Device | Mode toggle and visit logic. Physical gate exercise outstanding. |
| 13.5 | Device reconciliation | /organise → Control room | Partial | Visual | Last reported count and missing closeout flags. Hardware heartbeat drill outstanding. |
| 13.6 | Sheet repair | /organise/sheets | Partial | Visual | Local reconciliation. Mapping and live controlled rebuild verification outstanding. |
| 13.7 | Close event | /organise → Control room | Working locally | Journey | Closeout blocked new registration in Chrome. API allowed an eligible historical offline capture. |
| 13.8 | Certificate eligibility | /organise → Control room | Partial | Visual | Provisional eligibility count. Individual rationale and appeal UX pending. |
| K01 | Equivalent login addresses | Identity and clubs | Partial | Identity | Canonicalisation and provider conflict exercised. Full simultaneous signup UX pending. |
| K02 | Concurrent MGIT claims | Identity and clubs | Passed locally | Identity | Two simultaneous reviews produce one owner and one private conflict. |
| K03 | Campus roll namespace | Identity and clubs | Passed locally | Identity | Section and department cannot split ownership. Same text at another institution allowed. |
| K04 | Text roll integrity | Identity and clubs / Shared domain | Partial | Identity + Unit | Leading zeros and invisible character rejection checked. Full Sheet round trip outstanding. |
| K05 | Interrupted signup | Web authentication / Identity and clubs | Partial | Auth + Identity | Refresh resumed same user without resending. Native process kill outstanding. |
| K06 | Verification across devices | Web authentication | Partial | Auth | Separate emulator browser completed the link. Physical phones and Gmail outstanding. |
| K07 | Reset link misuse | Web authentication | Partial | Auth | Wrong purpose and consumed link rejected. Timed expiry pending. |
| K08 | Recent proof and password change | Web authentication / Identity and clubs | Partial | Auth + Identity | Reset invalidated old password and same profile returned. Revoked session denied. Combined known-password path pending. |
| K09 | Login address change | Web authentication / Identity and clubs | Partial | Auth + Identity | Fresh proof and stable UID verified locally. Full historical contact and roles regression outstanding. |
| K10 | Interrupted identity reconciliation | Identity and clubs | Partial | Identity | Repair tested with provider state in emulator. Scheduled repair and third account gap unverified. |
| K11 | Conflicting alias | Identity and clubs | Partial | Identity | Synthetic occupied claim rejected. Independent alias verification pending. |
| K12 | Recovery after graduation | Identity and clubs | Missing | Identity | No linked secondary provider enrollment and recovery implementation. |
| K13 | Switch away from a pending review | Web authentication | Partial | Auth | Switch and back navigation tested. Push, active modal and background race pending. |
| K14 | Sealed queue on switch | Offline queue | Partial | Queue | SQLite account partition and drain tested. Real encrypted device cycle pending. |
| K15 | Borrowed phone cleanup | Web authentication | Partial | Auth | Password reset on navigation and account switch tested. Keyboard and mobile recents unverified. |
| K16 | Switch selected college | Identity and clubs / Web client | Partial | Identity + Journey | Two records on same profile kept independent values. Full role matrix after selection pending. |
| K17 | Reimport directory | Identity and clubs / Shared domain | Passed locally | Identity + Unit | 66 keys, aliases and preservation of verified edits checked. |
| K18 | Disambiguate similar names | Web client / Shared domain | Passed locally | Journey + Unit | Three searches covered in browser and domain checks. |
| K19 | Membership versus management | Identity and clubs | Partial | Identity | Accepted member denied publication. Self-report UI and full promotion flow pending. |
| K20 | Officer term expiry | Identity and clubs | Partial | Identity | Expired appointment denied creation. Stale private subscriptions need separate checks. |
| K21 | Selective professional links | Identity and clubs / Sheets worker | Partial | Identity + Worker | GitHub-only synthetic row, other cells blank. Live delivery and other club check pending. |
| K22 | Unsafe links and removal | Shared domain / Identity and clubs | Partial | Unit + Identity | Lookalike rejected. Removing a formerly approved link needs full regression. |
| K23 | Term and snapshot history | Identity and clubs / Web client / Check-in API | Partial | Identity + Journey + Gate | Term history and same-row corrections tested separately. Combined receipt drill pending. |
| K24 | Policy revision | Identity and clubs / Check-in API | Partial | Identity + Gate | Policy republish stales earlier grants. New refusal and destination isolation need review. |
| K25 | Last accountable owner | Identity and clubs | Partial | Identity | Last-owner removal and self-demotion blocked. Two-way handover and wrong successor tested. Recovery desk incomplete. |
| K26 | Club suggestions | Identity and clubs | Partial | Identity | Similar suggestion returned. Full moderator comparison pending. |
| K27 | Restricted and visitor admission | Identity and clubs | Partial | Identity | Unverified preparation denied. Visitor end-to-end pending. |
| K28 | Full visual review | Web and mobile | Blocked | Visual | Nine PNG boards and supplied CSV unavailable. Partial Chrome width checks only. |
| K29 | Signed-out event invitation | Web client | Partial | Journey | Returned through signup to claim a reference. Cancellation during signup outstanding. |
| K30 | Deletion dependencies | Identity and clubs | Partial | Identity | Last owner blocked and disclosure suppressed. End-to-end cleanup and backups outstanding. |
| A01 | Two colleges, one roll number | Check-in API / Firestore rules | Partial | Gate + Rules | Same roll admitted as separate people. Lookup and cross-user receipt drill incomplete. |
| A02 | One student, two affiliations | Check-in API / Identity and clubs | Partial | Gate + Identity | Stale grant rejected and switch tested separately. Cross-device export test pending. |
| A03 | Certificate name correction | Check-in API | Partial | Gate | Historical value unchanged until case approval. Same row revised once. History resolution UI untested. |
| A04 | Hidden contact | Web client / Check-in API | Partial | Journey + Gate | No login email in name-only register. Scanner values checked. All CSV combinations pending. |
| A05 | International and local text | Shared domain | Partial | Unit | Telugu, text rolls, CSV, grapheme rules tested. Complete multi-surface comparison pending. |
| A06 | Refused required field | Check-in API | Partial | Gate | Missing required field rejected. Full lab alternative and refusal browser drill pending. |
| A07 | Unrequested preset fields | Shared domain / Check-in API | Partial | Unit + Gate | Extra field rejected, projection excludes unrequested values. Broad preset UI pending. |
| A08 | Old approval after a change | Check-in API | Partial | Gate | Policy version rejects stale scan. Actual second recipient isolation unverified. |
| A09 | Signed out during review | Web authentication / Check-in API | Partial | Auth + Gate | Different student denied decision. Delayed notification replay not exercised. |
| A10 | Withdrawal pending offline | Check-in API | Partial | Gate | Online withdrawal and local hiding present. Automatic durable withdrawal and intervening scan pending. |
| B01 | Two volunteers arrive together | Check-in API | Partial | Gate | Concurrent operators saw same request. Full peer UI and spreadsheet drill pending. |
| B02 | Opposite decisions on two phones | Check-in API | Passed locally | Gate | Parallel approve and decline converged on the same terminal decision at API level. |
| B03 | Late approval at a busy gate | Web client | Passed locally | Journey | Second attendee stayed pending while first resolved and scanner retained the correct current phrase. Second declined. Chrome with decoded QR payloads. |
| B04 | Ordinary rotation | Check-in API | Partial | Gate | Review persisted through original display rotation. Stale reuse variant pending. |
| B05 | Reused invitation | Check-in API / Web client | Partial | Gate + Journey | Reuse denied and one-use invitation approved. Rotation of unused invite unverified. |
| B06 | Shift revocation | Check-in API | Partial | Gate | Revoked shift denied scan. Replacement authority for pending requests outstanding. |
| B07 | Wrong gate or session | Check-in API | Partial | Gate | Wrong gate and offline wrong session denied. Alternate prepared pass reuse pending. |
| B08 | Repeated camera frames | Shared domain | Partial | Unit | Repeated frame debounce tested. Camera call count for five seconds untested. |
| B09 | Seat disappears during review | Check-in API | Partial | Gate | Last seat race yields one attendance and one export. Waitlist tested separately. |
| B10 | Duplicate registration | Check-in API | Partial | Gate | Both duplicate references rejected. Manual merge review still pending. |
| B11 | Shortened day | Check-in API | Partial | Gate | Cancelled session revokes grants. Multi-session certificate and receipt drill outstanding. |
| B12 | Return after an exit | Shared domain / Check-in API | Partial | Unit + Gate | Visit state rules checked. Integration exercises returns conditionally on approval winning. |
| C01 | Campus Wi-Fi without internet | Offline queue | Partial | Queue | Simulated captive portal denied. Actual captive network untested. |
| C02 | Mobile data works | Offline queue | Partial | Queue | Probe distinguishes reachable backend. Physical data handoff pending. |
| C03 | No prepared pass | Native hardware | Blocked | Device | Needs two offline devices with expired normal pass and a desk operator. |
| C04 | Crash immediately after save | Offline queue | Partial | Queue | Durability and commit path tested in SQLite. Kill native process before and after commit. |
| C05 | New operator on a shared phone | Offline queue | Partial | Queue | Account partition enforced. End-to-end phone switch and restoration pending. |
| C06 | Storage failure | Offline queue | Partial | Queue | Disk-full failure and plaintext refusal simulated. Hardware recovery pending. |
| C07 | Clock jumps | Shared domain / Check-in API | Partial | Unit + Gate | Clock helper and server deadline checks. Device reboot and uncertain time pending. |
| C08 | Mixed batch | Check-in API | Partial | Gate | 50 captures, duplicates, manual decisions and exact replay. Combined withdrawal and expiry mix pending. |
| C09 | Reconnect storm | Offline queue | Passed locally | Queue | Single drain, lease reclaim and clear-on-ack exercised in isolated SQLite. |
| C10 | Lost phone | Check-in API | Partial | Gate | Lost phone shows provisional report and missing closeout. Device disappearance drill pending. |
| C11 | Upgrade with pending work | Offline queue | Passed locally | Queue | 50 pending rows survived migration. Deliberate migration failure rolled back. |
| C12 | Offline settlement after close | Check-in API | Partial | Gate | Late settlement rejection and prior capture tested. Strict server settlement deadlines retained. |
| D01 | Remote success, local timeout | Sheets worker | Passed locally | Worker | Simulated write succeeds before timeout. Reserved reference read back and no duplicate. |
| D02 | Simultaneous destinations | Sheets worker | Passed locally | Worker | Two same-title destinations ran independently. Wrong identity paused and authorised retry recovered the original destination in simulation. |
| D03 | Human sorts the register | Sheets worker | Partial | Worker | Sort drift detected locally. Complete neighbour and correction repair sequence pending. |
| D04 | Denied field becomes blank | Sheets worker | Passed locally | Worker | Previously populated cell cleared by explicit full-width replacement in local sink. |
| D05 | Formula-like text | Shared domain / Sheets worker | Partial | Unit + Worker | RAW request and formula escaping tested. Real spreadsheet and CSV consumers untested. |
| D06 | Revoked OAuth during an event | Sheets worker | Partial | Worker | Simulated revocation at five, five held records, then ten unique delivered rows and blank denied cells. Live grant not exercised. |
| D07 | Public sharing change | Sheets worker | Partial | Worker | Unsafe sharing paused local writes. Lead remediation and visibility restoration untested. |
| D08 | Stale retry after deletion | Sheets worker | Partial | Worker | Suppression blocked stale replay. Concurrent in-flight deletion repair untested. |
| D09 | Header changes | Sheets worker | Partial | Worker | Mismatched headers refused. Controlled rebuild preview and repair need full verification. |
| D10 | Permission to view counts only | Check-in API / Firestore rules | Passed locally | Gate + Rules | Aggregate-only scope, hidden rows absent and reviewer CSV and private reads denied. |
| E01 | Accessibility at the door | Native hardware | Blocked | Device | Screen reader focus and refusal parity need a live accessibility pass. |
| E02 | Busy photo frame | Shared domain | Partial | Unit | Multiple codes and non-attendance envelopes rejected in logic. Camera composition untested. |
| E03 | Battery and glare | Shared domain | Partial | Unit | Brightness controller restore and denial tested. Glare, battery and interruption unmeasured. |
| E04 | First-time volunteer | Native hardware | Blocked | Device | First-time independent volunteer observation required. |
| E05 | Long regional text | Web authentication / Web client | Partial | Auth + Journey | Width and enlarged browser checks sampled. Full long bilingual and keyboard set pending. |
| E06 | Camera unavailable | Native hardware | Blocked | Device | Test denial, settings return and camera subscription on physical hardware. |
