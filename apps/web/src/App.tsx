import React, { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import type {
  AssignmentRecord,
  AttendanceRecord,
  CaseRecord,
  ClubRecord,
  EventRecord,
  GrantRecord,
  InboxItemProjection,
  MembershipRecord,
  ProfileRecord,
  PublicEventPreview,
  ScannerOutcomeProjection,
} from '@kwik/contracts';
import { EmailAction, isDemo } from './views/EmailAction.js';
import { apiCommand, apiGet, auth, CLIENT_ENV, db, setActiveSessionId, signOut, type User } from './lib/client.js';
import { Icon, KwikMark } from './components/Icons.js';
import { StatusBanner } from './components/UiPrimitives.js';
import {
  HistoryView,
  ProfileEditorView,
  LiveApprovalModal,
  PassView,
  SettingsView,
} from './views/StudentViews.js';
import { OrganiseWorkspaceView } from './views/OrganiseViews.js';
import { GalleryView } from './views/GalleryView.js';
import {
  DeleteAccountView,
  EnhancedAuthView,
  PendingScansSwitchModal,
  SecurityView,
  VerifyEmailView,
} from './views/AuthRecoveryViews.js';
import {
  CampusVerifierView,
  EventDetailCard,
  NotificationsInboxView,
  RichProfileView,
  SupportView,
} from './views/ProfileMgitViews.js';
import { ClubsDirectoryView, DiscoverEventsView } from './views/ClubsDirectoryViews.js';

function normalizePath(pathname: string): string {
  if (!pathname || pathname === '/') return '/home';
  return pathname.replace(/\/+$/, '') || '/home';
}

export function App() {
  const [readyUid, setReadyUid] = useState<string | null>(null);
  const [authError, setAuthError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [route, setRoute] = useState<string>(() => normalizePath(window.location.pathname));
  const [selectedClubKey, setSelectedClubKey] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [mode, setMode] = useState<'attend' | 'organise'>('attend');
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [textScale, setTextScale] = useState<'normal' | 'large'>('normal');
  const [apiHealth, setApiHealth] = useState<{ ok: boolean; isMock: boolean; env: string } | null>(null);

  const [eventPreview, setEventPreview] = useState<PublicEventPreview | null>(null);
  const [publicEvents, setPublicEvents] = useState<PublicEventPreview[]>([]);
  const [profile, setProfile] = useState<ProfileRecord | null>(null);
  const [attendance, setAttendance] = useState<AttendanceRecord[]>([]);
  const [grants, setGrants] = useState<GrantRecord[]>([]);
  const [cases, setCases] = useState<CaseRecord[]>([]);
  const [inboxItems, setInboxItems] = useState<InboxItemProjection[]>([]);
  const [activeApproval, setActiveApproval] = useState<InboxItemProjection | null>(null);
  const [memberships, setMemberships] = useState<MembershipRecord[]>([]);
  const [clubs, setClubs] = useState<ClubRecord[]>([]);
  const [eventsByClub, setEventsByClub] = useState<Record<string, EventRecord[]>>({});
  const [assignments, setAssignments] = useState<AssignmentRecord[]>([]);
  const [isCampusVerifier, setIsCampusVerifier] = useState(false);
  const [verifierInstitutions, setVerifierInstitutions] = useState<string[]>([]);
  const [scannerProjections, setScannerProjections] = useState<ScannerOutcomeProjection[]>([]);
  const [globalNotice, setGlobalNotice] = useState<string | null>(null);
  const [switchGuardOpen, setSwitchGuardOpen] = useState(false);

  // K13 / A7: Monotonic session generation counter discards stale async callbacks after account switch!
  const sessionGenRef = useRef(0);
  const pendingScansCount = assignments.reduce((acc, a) => acc + (a.status === 'active' ? a.lastPendingCount : 0), 0);

  const navigate = useCallback((path: string) => {
    const clean = normalizePath(path);
    setRoute(clean);
    if (clean !== '/password/reset' && clean !== '/password/done') setGlobalNotice(null);
    if (window.location.pathname !== clean) {
      window.history.pushState({}, '', clean);
    }
    window.scrollTo({ top: 0 });
  }, []);

  useEffect(() => {
    const onPop = () => setRoute(normalizePath(window.location.pathname));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);
  useEffect(() => {
    document.documentElement.setAttribute('data-text-scale', textScale);
  }, [textScale]);

  const loadEventPreview = useCallback(async (code: string) => {
    if (!/^[A-Za-z0-9-]{1,64}$/.test(code)) { setGlobalNotice('Check the event code.'); return; }
    setEventPreview(null);
    const res = await apiGet<{ preview: PublicEventPreview }>(`/v1/public/events/${encodeURIComponent(code)}`, { public: true });
    if (res.ok && res.data?.preview) {
      sessionStorage.setItem('kwik.invite', JSON.stringify({code:res.data.preview.eventCode,until:Date.now()+30*60_000}));
      setEventPreview(res.data.preview);
      setGlobalNotice(null);
    } else {
      setGlobalNotice(res.message);
    }
  }, []);

  // Backend health + public event discovery + `/e/:eventCode` & `/events/:eventCode` deep links (S01, K29)
  useEffect(() => {
    void fetch(`${import.meta.env.VITE_KWIK_API_BASE_URL ?? 'http://127.0.0.1:5005'}/health`)
      .then((r) => r.json())
      .then((d: { ok?: boolean; sheetAdapterIsMock?: boolean; env?: string }) =>
        setApiHealth({ ok: Boolean(d.ok), isMock: Boolean(d.sheetAdapterIsMock), env: d.env ?? 'development' })
      )
      .catch(() => setApiHealth({ ok: false, isMock: true, env: 'offline' }));

    void apiGet<{ events: PublicEventPreview[] }>('/v1/public/events', { public: true })
      .then((res) => {
        if (res.ok && res.data?.events) setPublicEvents(res.data.events);
      })
      .catch(() => {});

    const evMatch = window.location.pathname.match(/^\/(?:e|events)\/([A-Za-z0-9-]+)$/);
    if (evMatch?.[1]) {
      void loadEventPreview(evMatch[1]);
    }
    if (!evMatch && ['/login','/signup','/verify','/auth/action'].includes(location.pathname)) {
      const invite = JSON.parse(sessionStorage.getItem('kwik.invite') || 'null');
      if (invite?.until > Date.now()) void loadEventPreview(invite.code);
    }
    const clubMatch = window.location.pathname.match(/^\/clubs\/([A-Za-z0-9-]+)$/);
    if (clubMatch?.[1]) {
      setSelectedClubKey(clubMatch[1]);
      setRoute('/clubs');
    }
  }, [loadEventPreview]);

  const clearAccountState = useCallback(() => {
    setProfile(null);
    setAttendance([]);
    setGrants([]);
    setCases([]);
    setInboxItems([]);
    setActiveApproval(null);
    setMemberships([]);
    setClubs([]);
    setEventsByClub({});
    setAssignments([]);
    setIsCampusVerifier(false);
    setVerifierInstitutions([]);
    setScannerProjections([]);
    setReadyUid(null);
    setGlobalNotice(null);
    setSwitchGuardOpen(false);
    setMode('attend');
    setActiveSessionId(null);
  }, []);

  const refreshAuthedData = useCallback(async () => {
    const activeUid = auth.currentUser?.uid;
    if (!activeUid) return;
    const gen = sessionGenRef.current;
    const [profRes, histRes, wsRes] = await Promise.all([
      apiGet<{ profile: ProfileRecord | null }>('/v1/profile'),
      apiGet<{ attendance: AttendanceRecord[]; preparations: GrantRecord[]; cases: CaseRecord[] }>('/v1/history'),
      apiGet<{
        memberships: MembershipRecord[];
        clubs: ClubRecord[];
        eventsByClub: Record<string, EventRecord[]>;
        assignments: AssignmentRecord[];
        isCampusVerifier?: boolean;
        verifierInstitutions?: string[];
      }>('/v1/workspace'),
    ]);
    // Ignore stale callback if account switched mid-flight (K13)!
    if (sessionGenRef.current !== gen || auth.currentUser?.uid !== activeUid) return;
    if (!profRes.ok || !wsRes.ok || !histRes.ok) {
      setAuthError([profRes, histRes, wsRes].find(r => !r.ok)?.message ?? 'Unable to load your account.');
      return;
    }
    if (profRes.ok && profRes.data) setProfile(profRes.data.profile);
    if (histRes.ok && histRes.data) {
      setAttendance(histRes.data.attendance);
      setGrants(histRes.data.preparations);
      setCases(histRes.data.cases);
    }
    if (wsRes.ok && wsRes.data) {
      setMemberships(wsRes.data.memberships);
      setClubs(wsRes.data.clubs);
      setEventsByClub(wsRes.data.eventsByClub);
      setAssignments(wsRes.data.assignments);
      setIsCampusVerifier(Boolean(wsRes.data.isCampusVerifier));
      setVerifierInstitutions(wsRes.data.verifierInstitutions ?? []);
    }
  }, []);

  // Auth listener — strictly bumps generation & wipes ALL prior account state immediately!
  useEffect(() => {
    return onAuthStateChanged(auth, (nextUser) => {
      sessionGenRef.current += 1;
      clearAccountState();
      setUser(nextUser);
      setAuthReady(true);
      setAuthError('');
      if (!nextUser) return;
      const gen = sessionGenRef.current;
      const current = () => sessionGenRef.current === gen && auth.currentUser === nextUser;
      void (async () => {
        await nextUser.reload();
        await nextUser.getIdToken(true);
        if (!current()) return;
        const sessionKey = 'kwik.session.' + nextUser.uid;
        setActiveSessionId(sessionStorage.getItem(sessionKey));
        const boot = await apiCommand<{sessionId:string;account:{emailVerified:boolean}}>('bootstrapAccount', {
          deviceLabel:'Web browser', isEphemeral:sessionStorage.getItem('kwik.once') === 'true'
        });
        if (!current()) return;
        if (!boot.ok || !boot.data) {
          sessionStorage.removeItem(sessionKey);
          setAuthError(boot.message);
          return;
        }
        setActiveSessionId(boot.data.sessionId);
        sessionStorage.setItem(sessionKey, boot.data.sessionId);
        if (!nextUser.emailVerified || !boot.data.account.emailVerified) {
          setReadyUid(nextUser.uid);
          return;
        }
        await refreshAuthedData();
        if (current()) setReadyUid(nextUser.uid);
      })().catch(() => { if (current()) setAuthError('Could not refresh your account. Check your connection and try again.'); });
    });
  }, [clearAccountState, refreshAuthedData, attempt]);

  // Scoped Firestore listeners torn down synchronously on UID change
  useEffect(() => {
    if (!user?.emailVerified || user.uid !== readyUid || authError) return;
    const capturedUid = user.uid;
    const capturedGen = sessionGenRef.current;

    const inboxQ = query(collection(db, 'inboxProjections', capturedUid, 'items'), where('status', '==', 'pending'));
    const unsubInbox = onSnapshot(
      inboxQ,
      (snap) => {
        if (sessionGenRef.current !== capturedGen) return;
        setInboxItems(snap.docs.map((d) => d.data() as InboxItemProjection));
      },
      () => {}
    );

    const scannerQ = collection(db, 'scannerProjections', capturedUid, 'items');
    const unsubScan = onSnapshot(
      scannerQ,
      (snap) => {
        if (sessionGenRef.current !== capturedGen) return;
        setScannerProjections(
          snap.docs
            .map((d) => d.data() as ScannerOutcomeProjection)
            .sort((a, b) => b.updatedAtMs - a.updatedAtMs)
        );
      },
      () => {}
    );

    return () => {
      unsubInbox();
      unsubScan();
    };
  }, [user?.uid, readyUid, authError]);

  function endSession() {
    sessionGenRef.current += 1;
    clearAccountState();
    setSelectedClubKey(null);
    setEventPreview(null);
    sessionStorage.removeItem('kwik.invite');
    if (user) {
      sessionStorage.removeItem('kwik.session.' + user.uid);
      sessionStorage.removeItem('kwik.send.' + user.uid);
    }
    sessionStorage.removeItem('kwik.once');
    void signOut(auth).then(() => location.replace('/login')).catch(() => setAuthError('Could not sign out. Retry before handing over this device.'));
  }

  function requestSignOutOrSwitch() {
    if (pendingScansCount > 0) {
      setSwitchGuardOpen(true);
      return;
    }
    endSession();
  }

  const isPublicAuthRoute =
    route === '/welcome' ||
    route === '/login' ||
    route === '/signup' ||
    route === '/password/request' ||
    route === '/password/reset' ||
    (route === '/password/done' && history.state?.resetComplete === true) ||
    route === '/recover';

  const isEventDetailRoute = /^\/(?:e|events)\/[A-Za-z0-9-]+$/.test(route);

  return (
    <div className="app-shell">
      <a href="#main-content" className="skip-link">Skip to main content</a>

      {CLIENT_ENV.isNonProduction && (
        <div className="env-strip" role="note">
          <Icon name="warning" size={14} />
          <span>
            {isDemo ? 'Local demo' : 'Staging'} ·{' '}
            {!apiHealth ? 'Checking service…' : apiHealth.ok ? (apiHealth.isMock ? 'Test register only' : 'Google Sheets adapter') : 'Backend offline'}
          </span>
        </div>
      )}

      <header className="topbar">
        <div className="topbar-inner">
          <button type="button" className="brand-btn" onClick={() => navigate('/home')} aria-label="kwik home">
            <KwikMark size={36} />
            <span translate="no">kwik</span>
          </button>

          <nav className="nav-row" aria-label="Main navigation">
            {user?.emailVerified && readyUid === user.uid && !authError && (
              <>
                <button type="button" className={`btn btn-sm ${route === '/home' ? 'btn-primary' : 'btn-quiet'}`} onClick={() => navigate('/home')}>Home</button>
                <button type="button" className={`btn btn-sm ${route === '/pass' ? 'btn-primary' : 'btn-quiet'}`} onClick={() => navigate('/pass')}>My pass</button>
                <button type="button" className={`btn btn-sm ${route === '/clubs' ? 'btn-primary' : 'btn-quiet'}`} onClick={() => navigate('/clubs')}>Clubs</button>
                <button type="button" className={`btn btn-sm ${route === '/discover' ? 'btn-primary' : 'btn-quiet'}`} onClick={() => navigate('/discover')}>Discover</button>
                <button type="button" className={`btn btn-sm ${route === '/organise' ? 'btn-primary' : 'btn-quiet'}`} onClick={() => { setMode('organise'); navigate('/organise'); }}>Organise</button>
                {isCampusVerifier && (
                  <button type="button" className={`btn btn-sm ${route === '/verifier' ? 'btn-primary' : 'btn-quiet'}`} onClick={() => navigate('/verifier')}>Verify</button>
                )}
                <button type="button" className={`btn btn-sm ${route === '/settings' ? 'btn-primary' : 'btn-quiet'}`} onClick={() => navigate('/settings')} aria-label="Settings and account">
                  <Icon name="user" size={16} /> Settings
                </button>
              </>
            )}
            {isDemo && <button type="button" className="btn btn-quiet btn-sm" onClick={() => navigate(route === '/gallery' ? '/home' : '/gallery')}>
              Gallery
            </button>}
            <button
              type="button"
              className="btn btn-quiet btn-sm"
              onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
              aria-label={theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme'}
            >
              <Icon name={theme === 'light' ? 'moon' : 'sun'} size={16} />
            </button>
          </nav>
        </div>
      </header>

      <main id="main-content" className="main-container">
        {globalNotice && (
          <div style={{ marginBottom: 16 }}>
            <StatusBanner tone="waiting" icon="clock" heading={globalNotice} />
          </div>
        )}

        {isDemo && route === '/gallery' ? (
          <GalleryView onNavigate={navigate} />
        ) : route === '/support' ? (
          <SupportView onNavigate={navigate} />
        ) : !authReady ? (
          <div className="narrow-col"><p>Loading…</p></div>
        ) : route === '/auth/action' ? (
          <EmailAction key={user?.uid} user={user} onDone={() => location.replace(user ? '/verify' : '/login')} />
        ) : user && authError && route !== '/password/reset' ? (
          <div className="narrow-col stack-16"><h1>Account unavailable</h1><p role="alert">{authError}</p>
            <button className="btn btn-primary" onClick={()=>setAttempt(n=>n+1)}>Retry</button>
            <button className="btn btn-secondary" onClick={endSession}>Sign out</button></div>
        ) : user && readyUid !== user.uid && !route.startsWith('/password/') ? (
          <div className="narrow-col" role="status">Checking your account…</div>
        ) : !user || route === '/password/reset' || route === '/password/request' || route === '/recover' ? (
          isEventDetailRoute && eventPreview && !user ? (
            <div className="stack-24">
              <EventDetailCard event={eventPreview} onPreparePass={() => navigate('/login')} />
              <EnhancedAuthView
                route="/login"
                eventPreview={eventPreview}
                onNavigate={navigate}
                onSignedIn={() => navigate(eventPreview ? `/events/${eventPreview.eventCode}` : '/home')}
                onOpenEventLookup={(code) => {
                  void loadEventPreview(code);
                  navigate(`/events/${code.toUpperCase()}`);
                }}
              />
            </div>
          ) : (
            <EnhancedAuthView
              key={route}
              route={isPublicAuthRoute ? route : '/login'}
              eventPreview={eventPreview}
              onNavigate={navigate}
              onSignedIn={() => navigate(eventPreview ? `/events/${eventPreview.eventCode}` : '/home')}
              onOpenEventLookup={(code) => {
                void loadEventPreview(code);
                navigate(`/events/${code.toUpperCase()}`);
              }}
            />
          )
        ) : !user.emailVerified && route !== '/security' ? (
          <div className="stack-12">
            <VerifyEmailView user={user} onVerified={() => {
              setReadyUid(null);
              setAttempt(n => n + 1);
              navigate(eventPreview ? '/events/' + eventPreview.eventCode : '/profile');
            }} onSignOut={requestSignOutOrSwitch} />
            <button className="btn btn-quiet" onClick={() => navigate('/security')}>Change login email</button>
          </div>
        ) : route === '/security' ? (
          <SecurityView user={user} onSignedOutEverywhere={() => navigate('/login')} />
        ) : route === '/account/delete' ? (
          <DeleteAccountView user={user} onBack={() => navigate('/settings')} />
        ) : route === '/inbox' ? (
          <NotificationsInboxView onNavigate={navigate} />
        ) : route === '/verifier' && isCampusVerifier ? (
          <CampusVerifierView institutions={verifierInstitutions} />
        ) : route === '/clubs' || route === '/profile/clubs' ? (
          <ClubsDirectoryView initialKey={selectedClubKey} onSelectClub={setSelectedClubKey} />
        ) : route === '/discover' ? (
          <DiscoverEventsView
            publicEvents={publicEvents}
            onOpenEvent={(code) => {
              void loadEventPreview(code);
              navigate(`/events/${code}`);
            }}
          />
        ) : isEventDetailRoute && eventPreview ? (
          <EventDetailCard event={eventPreview} onPreparePass={() => navigate(profile ? '/pass' : '/profile/edit')} />
        ) : route === '/profile/edit' || (!profile && ['/profile','/verify','/pass','/onboarding/profile'].includes(route)) ? (
          <ProfileEditorView key={user.uid} profile={profile} onSaved={next => {
            setProfile(next);
            navigate(eventPreview ? '/events/' + eventPreview.eventCode : '/profile');
          }}/>
        ) : route.startsWith('/profile') ? (
          <RichProfileView
            profile={profile}
            emailVerified={user.emailVerified}
            onNavigate={navigate}
            onRefresh={refreshAuthedData}
          />
        ) : route === '/pass' ? (
          !user.emailVerified ? (
            <VerifyEmailView user={user} onVerified={() => void refreshAuthedData()} onSignOut={requestSignOutOrSwitch} />
          ) : (
            <PassView
              profile={profile}
              publicEvents={publicEvents}
              grants={grants}
              invitation={eventPreview}
              onProfileUpdated={(next) => setProfile(next)}
              onRefreshData={refreshAuthedData}
            />
          )
        ) : route === '/history' ? (
          <HistoryView attendance={attendance} cases={cases} publicEvents={publicEvents} onRefresh={refreshAuthedData} />
        ) : route === '/settings' ? (
          <div className="stack-16">
            <SettingsView
              user={user}
              theme={theme}
              textScale={textScale}
              onToggleTheme={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
              onToggleTextScale={() => setTextScale((s) => (s === 'normal' ? 'large' : 'normal'))}
              onSignOut={requestSignOutOrSwitch}
            />
            <div className="narrow-col surface-block list-plain">
              <div className="list-row">
                <div><strong>Profile & MGIT academic details</strong><div className="support-text">Roll, section, programme, links, and college switcher</div></div>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => navigate('/profile')}>Open</button>
              </div>
              <div className="list-row">
                <div><strong>Security & login email</strong><div className="support-text">Password change, email change, active sessions</div></div>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => navigate('/security')}>Open</button>
              </div>
              <div className="list-row">
                <div><strong>Notifications inbox</strong><div className="support-text">Security alerts, seat offers, and updates</div></div>
                <button type="button" className="btn btn-quiet btn-sm" onClick={() => navigate('/inbox')}>Open</button>
              </div>
              <div className="list-row">
                <div><strong>Help & support</strong><div className="support-text">Missing check-ins, roll conflicts, lost mailbox</div></div>
                <button type="button" className="btn btn-quiet btn-sm" onClick={() => navigate('/support')}>Open</button>
              </div>
              <div className="list-row">
                <div><strong>Delete account</strong><div className="support-text">Review dependencies and disable future disclosures</div></div>
                <button type="button" className="btn btn-danger btn-sm" onClick={() => navigate('/account/delete')}>Delete</button>
              </div>
            </div>
          </div>
        ) : route === '/organise' || route === '/organise/sheets' ? (
          <OrganiseWorkspaceView
            memberships={memberships}
            clubs={clubs}
            eventsByClub={eventsByClub}
            assignments={assignments}
            scannerProjections={scannerProjections}
            onRefresh={refreshAuthedData}
          />
        ) : (
          /* S04 / 01.1 Home */
          <div className="narrow-col stack-24">
            <div className="row-between user-greeting">
              <div>
                <h1>{profile ? `Hi, ${profile.identity?.preferredName || profile.displayName}` : 'Finish your pass'}</h1>
                <p className="support-text" style={{ marginBottom: 0 }}>
                  {user.email?.replace(/^(.).+(@.+)$/, "$1•••$2")}
                </p>
              </div>
              <button type="button" className="btn btn-quiet btn-sm" onClick={requestSignOutOrSwitch}>
                Switch account
              </button>
            </div>

            <div className="mode-switch" role="tablist" aria-label="Home mode">
              <button type="button" role="tab" aria-selected={mode === 'attend'} className="mode-tab" onClick={() => setMode('attend')}>
                Attend
              </button>
              <button type="button" role="tab" aria-selected={mode === 'organise'} className="mode-tab" onClick={() => setMode('organise')}>
                Organise
              </button>
            </div>

            {!user.emailVerified && (
              <StatusBanner
                tone="waiting"
                icon="clock"
                heading="Verify your email to unlock your active pass"
                body="Confirm once via the link sent to your inbox. You can browse events and clubs while waiting."
                action={<button type="button" className="btn btn-primary btn-sm" onClick={() => navigate('/verify')}>Verify email</button>}
              />
            )}

            {inboxItems.length > 0 && (
              <div className="surface-block stack-8">
                <h2>Check-in requests waiting ({inboxItems.length})</h2>
                {inboxItems.map((item) => (
                  <div key={item.requestId} className="list-row">
                    <div>
                      <strong>{item.eventTitle}</strong>
                      <div className="support-text">{item.clubName} · {item.gateLabel} · Match: {item.matchingPhrase}</div>
                    </div>
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => setActiveApproval(item)}>
                      Review request
                    </button>
                  </div>
                ))}
              </div>
            )}

            {mode === 'attend' ? (
              <div className="stack-16">
                {!profile ? (
                  <StatusBanner
                    tone="waiting"
                    icon="clock"
                    heading="Complete your pass profile first"
                    body="Enter your name once so you can show a pass and review club requests."
                    action={<button type="button" className="btn btn-primary" onClick={() => navigate('/profile')}>Create my pass</button>}
                  />
                ) : (
                  <button type="button" className="campus-pass" onClick={() => navigate('/pass')}>
                    <span className="campus-pass-name">{profile.displayName}</span>
                    <span className="pass-rule" aria-hidden="true" />
                    <Icon name="qr" size={20} /> Show my pass
                  </button>
                )}

                <div className="home-events stack-8">
                  <div className="row-between">
                    <h2>Campus events</h2>
                    <button type="button" className="btn btn-quiet btn-sm" onClick={() => navigate('/discover')}>Discover all</button>
                  </div>
                  {publicEvents.length === 0 ? (
                    <p className="support-text" style={{ marginBottom: 0 }}>No published events available right now.</p>
                  ) : (
                    <div className="list-plain">
                      {publicEvents.filter(e=>e.lifecycle!=='cancelled' && e.endAtMs>Date.now()).sort((a,b)=>a.startAtMs-b.startAtMs).slice(0,4).map((ev) => (
                        <button key={ev.eventId} type="button" className="event-line" onClick={()=>{
                          void loadEventPreview(ev.eventCode);
                          navigate('/events/'+ev.eventCode);
                        }}>
                          <time dateTime={new Date(ev.startAtMs).toISOString()}>
                            <span>{new Date(ev.startAtMs).toLocaleString('en',{month:'short',timeZone:ev.timezone})}</span>
                            {new Date(ev.startAtMs).toLocaleString('en',{day:'2-digit',timeZone:ev.timezone})}
                          </time>
                          <span><strong>{ev.title}</strong><small>{ev.clubName} · {ev.venue}</small></span>
                          <span aria-hidden="true">›</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="row-wrap">
                  <button type="button" className="btn btn-secondary" onClick={() => navigate('/history')}>Attendance history ({attendance.length})</button>
                  <button type="button" className="btn btn-secondary" onClick={() => navigate('/clubs')}>MGIT clubs</button>
                  <button type="button" className="btn btn-quiet" onClick={() => navigate('/profile')}>Edit profile</button>
                </div>
              </div>
            ) : (
              <div className="stack-12">
                <button type="button" className="btn btn-primary btn-full" onClick={() => navigate('/organise')}>
                  Open organise workspace
                </button>
                {assignments.filter((a) => a.status === 'active').map((a) => (
                  <div key={a.assignmentId} className="surface-block row-between">
                    <div>
                      <strong>{a.eventTitle}</strong>
                      <div className="support-text">Next shift: {a.gateLabel} ({a.shiftLabel})</div>
                    </div>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => navigate('/organise')}>Open scanner</button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </main>

      {user?.emailVerified && route === '/pass' && !activeApproval && inboxItems.map(item => <button className="btn btn-primary review-prompt" key={item.requestId} onClick={()=>setActiveApproval(item)}>Review {item.eventTitle}</button>)}
      <LiveApprovalModal
        request={activeApproval}
        profile={profile}
        onClose={() => setActiveApproval(null)}
        onDecided={(m) => {
          setGlobalNotice(m);
          void refreshAuthedData();
        }}
      />

      <PendingScansSwitchModal
        open={switchGuardOpen}
        pendingCount={pendingScansCount}
        onSyncFirst={() => {
          setSwitchGuardOpen(false);
          navigate('/organise');
        }}
        onKeepSecuredSwitch={() => {
          endSession();
        }}
        onClose={() => setSwitchGuardOpen(false)}
      />
    </div>
  );
}
