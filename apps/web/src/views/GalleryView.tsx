import React from 'react';
import { CountStat, StatusBanner, VerificationPill } from '../components/UiPrimitives.js';
import { QrCodeSvg } from '../components/QrCode.js';
import { Icon, KwikMark } from '../components/Icons.js';

interface BoardStateRow {
  id: string;
  label: string;
  route: string;
  status: 'working' | 'partial' | 'blocked';
  note: string;
}

const BOARD_COVERAGE: { board: string; title: string; items: BoardStateRow[] }[] = [
  {
    board: 'Board 01',
    title: 'The core journey (existing spec)',
    items: [
      { id: '01.1', label: 'Home', route: '/home', status: 'working', note: 'Live web & mobile' },
      { id: '01.2', label: 'My pass', route: '/pass', status: 'working', note: 'Black-on-white QR, verified-email gate' },
      { id: '01.3', label: 'Share details', route: '/home', status: 'working', note: 'LiveApprovalModal over pass' },
      { id: '01.4', label: 'Checked in', route: '/history', status: 'working', note: 'Server-confirmed receipt only' },
      { id: '01.5', label: 'Create event', route: '/organise', status: 'working', note: 'Policy blocker validation' },
      { id: '01.6', label: 'Live dashboard', route: '/organise', status: 'working', note: 'Live counts & actions' },
      { id: '01.7', label: 'Scanner', route: '/organise', status: 'partial', note: 'Manual/dev token lane on web; camera hardware on native Expo' },
      { id: '01.8', label: 'Sync centre', route: '/organise', status: 'partial', note: 'Queue contract tested in node:sqlite; SQLCipher binary needs Android build' },
    ],
  },
  {
    board: 'Board 02',
    title: 'Student records and volunteers',
    items: [
      { id: '02.1', label: 'Welcome', route: '/welcome', status: 'working', note: 'Wordmark + event preview' },
      { id: '02.2', label: 'Create your pass', route: '/profile', status: 'working', note: 'Initials + academic fields' },
      { id: '02.3', label: 'Edit profile', route: '/profile', status: 'working', note: 'Section-scoped saves w/ revision check' },
      { id: '02.4', label: 'Privacy', route: '/pass', status: 'working', note: 'Presets + Ask before sharing' },
      { id: '02.5', label: 'History', route: '/history', status: 'working', note: 'Grouped receipts & missing-check-in' },
      { id: '02.6', label: 'Attendance details', route: '/history', status: 'working', note: 'Frozen snapshot values' },
      { id: '02.7', label: 'Join as volunteer', route: '/organise', status: 'working', note: '6-char single-use code' },
      { id: '02.8', label: 'Your shift', route: '/organise', status: 'working', note: 'Scope & revocation check' },
    ],
  },
  {
    board: 'Board 03',
    title: 'Club operations',
    items: [
      { id: '03.1', label: 'My events', route: '/organise', status: 'working', note: 'Club-scoped list' },
      { id: '03.2', label: 'Manage event', route: '/organise', status: 'working', note: 'Live controls & cancel session' },
      { id: '03.3', label: 'Connect a sheet', route: '/organise', status: 'partial', note: 'Local Test Sink works; live Google OAuth needs credentials' },
      { id: '03.4', label: 'Sheet settings', route: '/organise', status: 'working', note: 'Status, counts, fault buttons in dev' },
      { id: '03.5', label: 'Volunteers', route: '/organise', status: 'working', note: 'Approve & revoke shifts' },
      { id: '03.6', label: 'Join request', route: '/organise', status: 'working', note: 'No roster access pill' },
      { id: '03.7', label: 'Attendance report', route: '/organise', status: 'working', note: 'Separate counts & CSV download' },
      { id: '03.8', label: 'Duplicate', route: '/organise', status: 'working', note: 'Amber latched banner, no PII' },
    ],
  },
  {
    board: 'Board 04',
    title: 'Interrupted journeys',
    items: [
      { id: '04.1', label: 'Saved offline', route: '/organise', status: 'partial', note: 'API/queue contract verified; airplane-mode camera needs Android' },
      { id: '04.2', label: 'Waiting', route: '/organise', status: 'working', note: 'Server deadline countdown' },
      { id: '04.3', label: 'Declined', route: '/organise', status: 'working', note: 'Neutral no-details state' },
      { id: '04.4', label: 'Expired', route: '/pass', status: 'working', note: 'Replaces QR with refresh action' },
      { id: '04.5', label: 'Full', route: '/discover', status: 'working', note: 'Full + waitlist join' },
      { id: '04.6', label: 'Walk-in', route: '/organise', status: 'working', note: 'Assisted desk, unchecked consent' },
      { id: '04.7', label: 'Sync paused', route: '/organise', status: 'working', note: 'Fault-tested pause + reconnect' },
      { id: '04.8', label: 'Scan not saved', route: '/gallery', status: 'partial', note: 'Storage-error banner & node:sqlite test' },
    ],
  },
  {
    board: 'Board 05',
    title: 'Personal control and support',
    items: [
      { id: '05.1', label: 'Notifications', route: '/inbox', status: 'working', note: 'All / Unread, mark read only' },
      { id: '05.2', label: 'Account settings', route: '/settings', status: 'working', note: 'Theme, text scale, switch account' },
      { id: '05.3', label: 'Security', route: '/security', status: 'working', note: 'Verified email, password link, sessions' },
      { id: '05.4', label: 'Data privacy', route: '/settings', status: 'working', note: 'Personal export & sharing controls' },
      { id: '05.5', label: 'Request correction', route: '/history', status: 'working', note: 'Original vs proposed value' },
      { id: '05.6', label: 'Request status', route: '/history', status: 'working', note: 'Tracked case lifecycle' },
      { id: '05.7', label: 'Help', route: '/support', status: 'working', note: 'Safe help routes' },
      { id: '05.8', label: 'Delete account', route: '/account/delete', status: 'working', note: 'Dependency checks & suppression' },
    ],
  },
  {
    board: 'Board 06',
    title: 'Authentication and recovery',
    items: [
      { id: '06.1', label: 'Splash', route: '/welcome', status: 'working', note: 'Neutral boot while auth resolves' },
      { id: '06.2', label: 'Welcome back', route: '/login', status: 'working', note: 'Remembered chooser + Use once' },
      { id: '06.3', label: 'Create account', route: '/signup', status: 'working', note: 'Enumeration-safe signup + bootstrap' },
      { id: '06.4', label: 'Verify email', route: '/verify', status: 'working', note: 'Blocks real pass until verified' },
      { id: '06.5', label: 'Forgot password', route: '/password/request', status: 'working', note: 'Neutral response, link only' },
      { id: '06.6', label: 'Reset password', route: '/password/reset', status: 'working', note: 'Validates oobCode before showing inputs' },
      { id: '06.7', label: 'Password updated', route: '/password/done', status: 'working', note: 'Clears URL & revoked sessions' },
      { id: '06.8', label: 'Account recovery', route: '/recover', status: 'working', note: 'Honest lost-college-inbox route' },
    ],
  },
  {
    board: 'Board 07',
    title: 'From invitation to a seat',
    items: [
      { id: '07.1', label: 'Discover', route: '/discover', status: 'working', note: 'MGIT / Other colleges filters' },
      { id: '07.2', label: 'Event details', route: '/discover', status: 'working', note: 'Disclosures & fictional badge' },
      { id: '07.3', label: 'Registration', route: '/discover', status: 'working', note: 'Event claim & transactional seat' },
      { id: '07.4', label: 'Advance approval', route: '/pass', status: 'working', note: 'Revocable event-scoped grant' },
      { id: '07.5', label: 'Prepare offline', route: '/pass', status: 'working', note: 'Event-scoped offline handle' },
      { id: '07.6', label: 'Offline pass', route: '/pass', status: 'partial', note: 'Web preview; encrypted storage on native' },
      { id: '07.7', label: 'Waitlist', route: '/discover', status: 'working', note: 'Join/withdraw API wired' },
      { id: '07.8', label: 'Seat offer', route: '/discover', status: 'working', note: 'Atomic claim / decline' },
    ],
  },
  {
    board: 'Board 08',
    title: 'A real student profile (MGIT)',
    items: [
      { id: '08.1', label: 'Profile overview', route: '/profile', status: 'working', note: 'Separate email & academic shields' },
      { id: '08.2', label: 'College & programme', route: '/profile', status: 'working', note: 'MGIT 11 B.Tech + 5 M.Tech' },
      { id: '08.3', label: 'Class & section', route: '/profile', status: 'working', note: 'Year, Sem, Section, Lab Batch' },
      { id: '08.4', label: 'Roll number', route: '/profile', status: 'working', note: 'Text-preserved + submit claim' },
      { id: '08.5', label: 'Professional links', route: '/profile', status: 'working', note: 'Strict URL validator, private default' },
      { id: '08.6', label: 'About & skills', route: '/profile', status: 'working', note: '150 grapheme bio counter' },
      { id: '08.7', label: 'Switch college', route: '/profile', status: 'working', note: 'Zero field mixing across colleges' },
      { id: '08.8', label: 'Sharing preview', route: '/pass', status: 'working', note: 'Shows exact outgoing subset' },
    ],
  },
  {
    board: 'Board 09',
    title: 'MGIT clubs and roles',
    items: [
      { id: '09.1', label: 'Club directory', route: '/clubs', status: 'working', note: 'All 66 sourced MGIT records' },
      { id: '09.2', label: 'Club page', route: '/clubs', status: 'working', note: 'Source URLs + activity unconfirmed' },
      { id: '09.3', label: 'My clubs', route: '/clubs', status: 'working', note: 'Following/Apps/Memberships/Roles' },
      { id: '09.4', label: 'Apply to join', route: '/clubs', status: 'working', note: 'Blocked for campus-unit/staff/fest' },
      { id: '09.5', label: 'Review applications', route: '/organise', status: 'working', note: 'API wired (K19 member ≠ publisher)' },
      { id: '09.6', label: 'Suggest a club', route: '/clubs', status: 'working', note: 'Similar-name duplicate hints' },
      { id: '09.7', label: 'Claim/verify club', route: '/clubs', status: 'working', note: 'API wired (no IG auto-verify)' },
      { id: '09.8', label: 'Leadership handover', route: '/organise', status: 'working', note: 'Last-owner block (K25)' },
    ],
  },
  {
    board: 'Board 10',
    title: 'Shared phone & identity changes',
    items: [
      { id: '10.1', label: 'Account chooser', route: '/login', status: 'working', note: 'Masked remembered accounts' },
      { id: '10.2', label: 'Switch w/ pending scans', route: '/settings', status: 'working', note: 'PendingScansSwitchModal wired' },
      { id: '10.3', label: 'Returning sign-in', route: '/login', status: 'working', note: 'Skips onboarding once verified' },
      { id: '10.4', label: 'Verify it’s you', route: '/security', status: 'working', note: 'Reauth before sensitive change' },
      { id: '10.5', label: 'Change email', route: '/security', status: 'working', note: 'verifyBeforeUpdateEmail flow' },
      { id: '10.6', label: 'Check new inbox', route: '/security', status: 'working', note: 'Check again / cancel' },
      { id: '10.7', label: 'Email change result', route: '/security', status: 'working', note: 'Same UID, unchanged cert email' },
      { id: '10.8', label: 'Security link expired', route: '/password/reset', status: 'working', note: 'Blocks form on bad/used link' },
    ],
  },
  {
    board: 'Board 11',
    title: 'Identity exceptions & records',
    items: [
      { id: '11.1', label: 'Sign-in assistance', route: '/login', status: 'working', note: 'Generic neutral guidance' },
      { id: '11.2', label: 'Roll claim conflict', route: '/profile', status: 'working', note: 'Neutral conflict, zero leak' },
      { id: '11.3', label: 'Academic review', route: '/verifier', status: 'working', note: 'Campus verifier queue' },
      { id: '11.4', label: 'Profile conflict', route: '/profile', status: 'working', note: 'Optimistic revision check API' },
      { id: '11.5', label: 'Semester change', route: '/profile', status: 'working', note: 'Term history preserved (K23)' },
      { id: '11.6', label: 'Missing attendance', route: '/history', status: 'working', note: 'Self-service tracked case' },
      { id: '11.7', label: 'Correction review', route: '/organise', status: 'working', note: 'Amends same record & row rev' },
      { id: '11.8', label: 'Data removal tracker', route: '/account/delete', status: 'working', note: 'App vs Sheet vs external notice' },
    ],
  },
  {
    board: 'Board 12',
    title: 'Publish & run a real event',
    items: [
      { id: '12.1', label: 'Event format', route: '/organise', status: 'working', note: '9 editable templates' },
      { id: '12.2', label: 'Sessions & gates', route: '/organise', status: 'working', note: 'Shared seat count per unit' },
      { id: '12.3', label: 'Field & purpose builder', route: '/organise', status: 'working', note: 'Policy bump notifies old grants' },
      { id: '12.4', label: 'Roster import', route: '/organise', status: 'working', note: 'UTF-8 CSV dup detection' },
      { id: '12.5', label: 'Publishing preview', route: '/organise', status: 'working', note: 'Blockers vs warnings' },
      { id: '12.6', label: 'Share invitation', route: '/discover', status: 'working', note: 'Discovery code ≠ check-in QR' },
      { id: '12.7', label: 'Invite & revoke helpers', route: '/organise', status: 'working', note: 'One-use invites + revoke' },
      { id: '12.8', label: 'Postpone or cancel', route: '/organise', status: 'working', note: 'Cancels session & revokes grants' },
    ],
  },
  {
    board: 'Board 13',
    title: 'Gate operations & closure',
    items: [
      { id: '13.1', label: 'Device readiness', route: '/organise', status: 'partial', note: 'Web health probe; native SQLCipher self-test pending Android' },
      { id: '13.2', label: 'Pending desk', route: '/organise', status: 'working', note: 'Matching phrases, zero PII' },
      { id: '13.3', label: 'Wrong session', route: '/organise', status: 'working', note: 'Preserves valid pass unused' },
      { id: '13.4', label: 'Exit & re-entry', route: '/organise', status: 'working', note: 'Entry/exit pair & duration calc' },
      { id: '13.5', label: 'Device reconciliation', route: '/organise', status: 'working', note: 'Flags missing closeout even at 0' },
      { id: '13.6', label: 'Sheet repair', route: '/organise', status: 'working', note: 'Header/row conflict + rebuild' },
      { id: '13.7', label: 'Close event', route: '/organise', status: 'working', note: 'Provisional report warnings' },
      { id: '13.8', label: 'Certificate eligibility', route: '/organise', status: 'working', note: 'Counts independent of email opt-in' },
    ],
  },
];

export function GalleryView({ onNavigate }: { onNavigate?: (path: string) => void }) {
  const allItems = BOARD_COVERAGE.flatMap((b) => b.items);
  const workingCount = allItems.filter((i) => i.status === 'working').length;
  const partialCount = allItems.filter((i) => i.status === 'partial').length;
  const blockedCount = allItems.filter((i) => i.status === 'blocked').length;

  return (
    <div className="stack-24" style={{ maxWidth: 960, margin: '0 auto' }}>
      <div className="stack-8">
        <div className="row-wrap" style={{ alignItems: 'center', gap: 10 }}>
          <KwikMark size={30} />
          <h1 style={{ margin: 0 }}>Component gallery & 104-state review board</h1>
        </div>
        <p className="support-text" style={{ margin: 0 }}>
          Reference screenshots (<code>references/01.png</code>–<code>07.png</code>) were not supplied in this workspace.
          All panels below track live implemented kwik routes &amp; states honestly (K28).
        </p>
      </div>

      <div className="metrics-grid">
        <CountStat label="Working (web/API)" value={workingCount} hero />
        <CountStat label="Partial (needs native/OAuth)" value={partialCount} />
        <CountStat label="Blocked" value={blockedCount} />
      </div>

      <div className="surface-block stack-12">
        <h2>Core design tokens & components</h2>
        <div className="row-wrap">
          <VerificationPill status="verified" />
          <VerificationPill status="unverified_student" />
          <VerificationPill status="suspended" />
        </div>
        <StatusBanner tone="success" icon="tick" heading="Checked in" body="Confirmed by server. Attendee may proceed." />
        <StatusBanner tone="waiting" icon="clock" heading="Saved on this phone, awaiting verification" body="Offline capture state keeps colour + icon + text." />
        <StatusBanner tone="blocked" icon="stop" heading="Ask for a fresh pass" body="Expired tokens are replaced, never shown as active." />
        <div className="pass-ticket row-between" style={{ flexWrap: 'wrap', gap: 16 }}>
          <div>
            <strong>Asha Rao</strong>
            <div className="support-text">MGIT · B.Tech · CSE · Year 2 · Sem 3 · Section B</div>
            <div className="muted-text" style={{ marginTop: 4 }}><Icon name="shield" size={13} /> Sample opaque presentation only</div>
          </div>
          <QrCodeSvg value="kwik:v1:p:SAMPLE_GALLERY_PREVIEW_ONLY" size={120} label="Sample kwik pass QR code" />
        </div>
      </div>

      <div className="stack-16">
        {BOARD_COVERAGE.map((b) => (
          <div key={b.board} className="surface-block stack-12">
            <h2 style={{ margin: 0 }}>{b.board} — {b.title}</h2>
            <div className="list-plain">
              {b.items.map((item) => (
                <div key={item.id} className="list-row">
                  <div>
                    <strong>{item.id} {item.label}</strong>
                    <div className="support-text">{item.note}</div>
                  </div>
                  <div className="row-wrap" style={{ gap: 8 }}>
                    <span className={`pill ${item.status === 'working' ? 'pill-green' : item.status === 'partial' ? 'pill-amber' : 'pill-red'}`}>
                      {item.status}
                    </span>
                    {onNavigate && (
                      <button type="button" className="btn btn-quiet btn-sm" onClick={() => onNavigate(item.route)}>
                        Open
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
