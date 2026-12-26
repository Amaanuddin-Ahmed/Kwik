import React, { useEffect, useState } from 'react';
import {
  DIRECTORY_CATEGORIES,
  getDirectoryEvidenceLabel,
  MGIT_DEPARTMENTS,
  type ClubApplicationRecord,
  type ClubFollowRecord,
  type DirectoryCategory,
  type DirectoryClubRecord,
  type MembershipRecord,
  type PublicEventPreview,
  type SeatOfferRecord,
} from '@kwik/contracts';
import { findSimilarDirectoryEntries, type DirectorySearchItem } from '@kwik/domain';
import { apiCommand, apiGet } from '../lib/client.js';
import { EmptyState, StatusBanner } from '../components/UiPrimitives.js';

type ClubResult = DirectorySearchItem & { record: DirectoryClubRecord | null };

/**
 * MGIT Club Directory, Club Page, My Clubs, Apply, Suggest, and Handover views (Board 09: 09.1–09.8, K17–K20, K25–K26).
 */
export function ClubsDirectoryView({
  initialKey,
  onSelectClub,
}: {
  initialKey?: string | null;
  onSelectClub: (key: string | null) => void;
}) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<DirectoryCategory>('all');
  const [department, setDepartment] = useState('All');
  const [browseAll, setBrowseAll] = useState(false);
  const [items, setItems] = useState<ClubResult[]>([]);
  const [total, setTotal] = useState(0);
  const [followingKeys, setFollowingKeys] = useState<Set<string>>(new Set());
  const [activeTab, setActiveTab] = useState<'directory' | 'my' | 'suggest'>('directory');
  const [myData, setMyData] = useState<{
    following: ClubFollowRecord[];
    applications: ClubApplicationRecord[];
    memberships: (MembershipRecord & {handoverPending?:boolean})[];
    roles: (MembershipRecord & {handoverPending?:boolean})[];
  }>({ following: [], applications: [], memberships: [], roles: [] });
  const [selected, setSelected] = useState<ClubResult | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  // Suggest club state (09.6)
  const [sugName, setSugName] = useState('');
  const [sugScope, setSugScope] = useState('Campus');
  const [sugCategory, setSugCategory] = useState('technical');
  const [sugType, setSugType] = useState('club');
  const [sugSource, setSugSource] = useState('');
  const [sugHint, setSugHint] = useState<'new_club' | 'same_club' | 'different_chapter' | 'event_series'>('new_club');

  // Apply to join state (09.4)
  const [applyReason, setApplyReason] = useState('');
  const [applyShareEmail, setApplyShareEmail] = useState(false);
  const [applyProjectUrl, setApplyProjectUrl] = useState('');

  const queryVersion=React.useRef(0);
  async function loadDirectory(q = query, cat = category, dept = department) {
    const version=++queryVersion.current;
    const params = new URLSearchParams();
    if (q.trim()) params.set('q', q.trim());
    if (cat !== 'all') params.set('category', cat);
    if (dept !== 'All') params.set('department', dept);
    const res = await apiGet<{ items: ClubResult[]; totalDirectorySize: number }>(`/v1/directory?${params.toString()}`);
    if(version!==queryVersion.current)return;
    if (res.ok && res.data) {
      setItems(res.data.items);
      setTotal(res.data.totalDirectorySize);
      if (initialKey) {
        const hit = res.data.items.find((x) => x.key === initialKey);
        if (hit) setSelected(hit);
      }
    }
  }

  async function loadMyClubs() {
    const res = await apiGet<typeof myData>('/v1/clubs/my');
    if (res.ok && res.data) {
      setMyData(res.data);
      setFollowingKeys(new Set(res.data.following.map((f) => f.directoryKey)));
    }
  }

  useEffect(() => {
    void loadDirectory();
    void loadMyClubs();
  }, []);

  async function toggleFollow(key: string, nextFollow: boolean) {
    const res = await apiCommand('toggleClubFollow', { directoryKey: key, follow: nextFollow });
    if (res.ok) {
      setMsg(res.message);
      await loadMyClubs();
    }
  }

  async function submitApplication(e: React.FormEvent, entry: ClubResult) {
    e.preventDefault();
    const res = await apiCommand('applyToClub', {
      directoryKey: entry.key,
      reason: applyReason,
      approvedFields: applyShareEmail ? ['name', 'email'] : ['name'],
      optionalProjectUrl: applyProjectUrl,
    });
    setMsg(res.message);
    if (res.ok) {
      setApplyReason('');
      setApplyProjectUrl('');
      await loadMyClubs();
    }
  }

  async function submitSuggestion(e: React.FormEvent) {
    e.preventDefault();
    const res = await apiCommand('suggestClub', {
      name: sugName,
      scope: sugScope,
      category: sugCategory,
      entryType: sugType,
      sourceUrl: sugSource,
      relationHint: sugHint,
    });
    setMsg(res.message);
    if (res.ok) {
      setSugName('');
      setSugSource('');
    }
  }

  const similarHints = sugName.trim().length >= 2
    ? findSimilarDirectoryEntries(items.map((i) => i.record!).filter(Boolean), sugName)
    : [];

  const shownItems = browseAll || query.trim() || category !== 'all' || department !== 'All' ? items : items.slice(0, 14);

  return (
    <div className="narrow-col stack-24">
      <div className="row-between">
        <div>
          <h1>MGIT clubs directory</h1>
          <p className="support-text" style={{ margin: 0 }}>
            {total} sourced campus records · activity unconfirmed until reviewed
          </p>
        </div>
      </div>

      <div className="mode-switch" role="tablist" aria-label="Club sections">
        <button type="button" role="tab" aria-selected={activeTab === 'directory'} className="mode-tab" onClick={() => { setActiveTab('directory'); setSelected(null); onSelectClub(null); }}>
          Find clubs
        </button>
        <button type="button" role="tab" aria-selected={activeTab === 'my'} className="mode-tab" onClick={() => { setActiveTab('my'); setSelected(null); }}>
          My clubs ({myData.following.length + myData.applications.length})
        </button>
        <button type="button" role="tab" aria-selected={activeTab === 'suggest'} className="mode-tab" onClick={() => { setActiveTab('suggest'); setSelected(null); }}>
          Suggest
        </button>
      </div>

      {msg && <StatusBanner tone="neutral" icon="shield" heading={msg} />}

      {selected ? (
        <div className="surface-block stack-16">
          <button type="button" className="btn btn-quiet btn-sm" onClick={() => { setSelected(null); onSelectClub(null); }}>
            ← Back to directory
          </button>
          <div className="stack-8">
            <h2 style={{ margin: 0 }}>{selected.name}</h2>
            {selected.aliases.length > 0 && (
              <div className="support-text">Also known as: {selected.aliases.join(' · ')}</div>
            )}
            <div className="row-wrap">
              <span className="pill">{selected.scope}</span>
              <span className="pill">{selected.type}</span>
              <span className="pill pill-amber">
                {selected.record ? getDirectoryEvidenceLabel(selected.record.evidence, selected.record.activityConfirmed) : 'Current activity unconfirmed'}
              </span>
            </div>
            {selected.disambiguationNote && (
              <StatusBanner tone="waiting" icon="help" heading={selected.disambiguationNote} />
            )}
          </div>

          <div className="row-wrap">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void toggleFollow(selected.key, !followingKeys.has(selected.key))}
            >
              {followingKeys.has(selected.key) ? 'Following (privately)' : 'Follow'}
            </button>
            {!selected.canJoin && (
              <span className="support-text">No student Join button for this {selected.type.replace('-', ' ')}.</span>
            )}
          </div>

          {selected.canJoin && <details key={selected.key}>
            <summary>Request ownership review</summary>
            <form className="stack-12" onSubmit={async e=>{
              e.preventDefault();
              const form=e.currentTarget;
              const fields=new FormData(form);
              try{
                const result=await apiCommand('claimClub',{directoryKey:selected.key,proofMethod:fields.get('method'),proofReference:fields.get('reference')});
                setMsg(result.message);
                if(result.ok)form.reset();
              }catch{setMsg('Reconnect to submit your claim.');}
            }}>
              <p>This sends a private request to campus reviewers. Club access stays unchanged until review.</p>
              <label>Evidence<select className="field-select" name="method">
                <option value="campus_channel">Official campus channel</option>
                <option value="faculty_letter">Faculty letter</option>
                <option value="department_office">Department office</option>
              </select></label>
              <label>Public reference or letter number<input className="text-input" name="reference" required maxLength={200}/></label>
              <button className="btn btn-secondary">Send for review</button>
            </form>
          </details>}
          {selected.canJoin && (
            <form onSubmit={(e) => void submitApplication(e, selected)} className="stack-12" style={{ borderTop: '1px solid var(--kwik-border)', paddingTop: 12 }}>
              <h3>Apply to join</h3>
              <p className="support-text" style={{ margin: 0 }}>
                Approval grants a term-limited club membership only — never event-creation or spreadsheet access.
              </p>
              <div className="field-group">
                <label className="field-label" htmlFor="club-apply-reason">Why would you like to join?</label>
                <textarea id="club-apply-reason" className="text-input" rows={2} value={applyReason} onChange={(e) => setApplyReason(e.target.value)} />
              </div>
              <div className="field-group">
                <label className="field-label" htmlFor="club-apply-url">Optional project URL (HTTPS only)</label>
                <input id="club-apply-url" className="text-input" placeholder="https://..." value={applyProjectUrl} onChange={(e) => setApplyProjectUrl(e.target.value)} />
              </div>
              <label className="checkbox-row">
                <input type="checkbox" checked={applyShareEmail} onChange={(e) => setApplyShareEmail(e.target.checked)} />
                <span>Also include my contact email for this application</span>
              </label>
              <button type="submit" className="btn btn-primary">Request membership</button>
            </form>
          )}

          {selected.record && selected.record.sourceUrls.length > 0 && (
            <div style={{ borderTop: '1px solid var(--kwik-border)', paddingTop: 12 }}>
              <div className="muted-text" style={{ marginBottom: 6 }}>Sourced public references (no live endorsement implied):</div>
              <ul style={{ margin: 0, paddingLeft: 18 }}>
                {selected.record.sourceUrls.map((u, idx) => (
                  <li key={u}><a href={u} target="_blank" rel="noopener noreferrer">{u}</a> (ref {selected.sources[idx]})</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      ) : activeTab === 'my' ? (
        <div className="stack-16">
          <div className="surface-block stack-8">
            <h2>Following (private)</h2>
            {myData.following.length === 0 ? (
              <p className="support-text">Follow clubs privately to filter events. Clubs cannot see who follows them.</p>
            ) : (
              myData.following.map((f) => (
                <div key={f.directoryKey} className="list-row">
                  <strong>{f.clubName}</strong>
                  <button type="button" className="btn btn-quiet btn-sm" onClick={() => void toggleFollow(f.directoryKey, false)}>Unfollow</button>
                </div>
              ))
            )}
          </div>
          <div className="surface-block stack-8">
            <h2>Applications</h2>
            {myData.applications.length === 0 ? (
              <p className="support-text">No open club applications.</p>
            ) : (
              myData.applications.map((a) => (
                <div key={a.applicationId} className="list-row">
                  <div>
                    <strong>{a.clubName}</strong>
                    <div className="support-text">Status: {a.status}</div>
                  </div>
                  <span className="pill">{a.status}</span>
                </div>
              ))
            )}
          </div>
          <div className="surface-block stack-8">
            <h2>Memberships & roles</h2>
            {myData.memberships.length === 0 && myData.roles.length === 0 ? (
              <p className="support-text">No approved memberships or officer roles yet.</p>
            ) : (
              [...myData.memberships, ...myData.roles].map((m) => (
                <div key={m.id} className="list-row">
                  <div>
                    <strong>{m.clubName}</strong>
                    <div className="support-text">Role: {m.role} · Status: {m.status}</div>
                  </div>
                  {m.handoverPending && <button className="btn btn-secondary" onClick={async ()=>{
                    if(!window.confirm('Accept responsibility for '+m.clubName+'? The previous owner keeps administrator access. Reporting credentials stay separate.'))return;
                    try{
                      const r=await apiCommand('transferClubOwnership',{action:'accept',clubId:m.clubId});
                      setMsg(r.message);
                      if(r.ok)await loadMyClubs();
                    }catch{setMsg('Refresh My clubs to check the handover.');}
                  }}>Accept ownership</button>}
                  <span className="pill pill-green">{m.role}</span>
                </div>
              ))
            )}
          </div>
        </div>
      ) : activeTab === 'suggest' ? (
        <form onSubmit={submitSuggestion} className="surface-block stack-12">
          <h2>Suggest a missing club or festival</h2>
          <p className="support-text" style={{ margin: 0 }}>
            Suggestions are reviewed privately and grant no ownership, membership, or publishing access.
          </p>
          <div className="field-group">
            <label className="field-label" htmlFor="sug-name">Name</label>
            <input id="sug-name" className="text-input" value={sugName} onChange={(e) => setSugName(e.target.value)} required />
          </div>
          {similarHints.length > 0 && (
            <StatusBanner
              tone="waiting"
              icon="help"
              heading="Similar entries already exist in the directory"
              body={similarHints.slice(0, 4).map((s) => `${s.name} (${s.scope}, ${s.type})`).join(' · ')}
            />
          )}
          <div className="row-wrap">
            <div className="field-group" style={{ flex: 1 }}>
              <label className="field-label" htmlFor="sug-scope">Scope / dept</label>
              <select id="sug-scope" className="text-input" value={sugScope} onChange={(e) => setSugScope(e.target.value)}>
                {MGIT_DEPARTMENTS.map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
            </div>
            <div className="field-group" style={{ flex: 1 }}>
              <label className="field-label" htmlFor="sug-type">Entry type</label>
              <select id="sug-type" className="text-input" value={sugType} onChange={(e) => setSugType(e.target.value)}>
                <option value="club">Club</option>
                <option value="chapter">Chapter</option>
                <option value="community">Community</option>
                <option value="event-series">Event series</option>
              </select>
            </div>
          </div>
          <div className="field-group">
            <label className="field-label" htmlFor="sug-hint">Is this the same as an existing listing?</label>
            <select id="sug-hint" className="text-input" value={sugHint} onChange={(e) => setSugHint(e.target.value as typeof sugHint)}>
              <option value="new_club">New club or chapter</option>
              <option value="same_club">This is the same club (alias)</option>
              <option value="different_chapter">Different chapter with similar name</option>
              <option value="event_series">Event series / festival</option>
            </select>
          </div>
          <div className="field-group">
            <label className="field-label" htmlFor="sug-src">Public source link (optional HTTPS)</label>
            <input id="sug-src" className="text-input" value={sugSource} onChange={(e) => setSugSource(e.target.value)} placeholder="https://mgit.ac.in/..." />
          </div>
          <button type="submit" className="btn btn-primary">Submit suggestion for review</button>
        </form>
      ) : (
        <div className="stack-16">
          <div className="surface-block stack-12">
            <div className="field-group">
              <label className="field-label" htmlFor="club-search">Find clubs at MGIT</label>
              <input
                id="club-search"
                className="text-input"
                placeholder="Search NOVA, photography, music, Dance, Microcosm, IIC…"
                value={query}
                onChange={(e) => {
                  const val = e.target.value;
                  setQuery(val);
                  void loadDirectory(val, category, department);
                }}
              />
            </div>
            <div className="row-wrap" role="group" aria-label="Category filter">
              {DIRECTORY_CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  className={`btn btn-sm ${category === cat ? 'btn-primary' : 'btn-quiet'}`}
                  onClick={() => {
                    setCategory(cat);
                    void loadDirectory(query, cat, department);
                  }}
                >
                  {cat[0]!.toUpperCase() + cat.slice(1)}
                </button>
              ))}
              <select
                aria-label="Filter by department"
                className="text-input"
                style={{ width: 'auto', minHeight: 40 }}
                value={department}
                onChange={(e) => {
                  const d = e.target.value;
                  setDepartment(d);
                  void loadDirectory(query, category, d);
                }}
              >
                <option value="All">All departments</option>
                {MGIT_DEPARTMENTS.map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
            </div>
          </div>

          {shownItems.length === 0 ? (
            <EmptyState
              title="No matching clubs"
              body="Try another spelling or abbreviation, or suggest a missing campus group."
              action={<button type="button" className="btn btn-secondary" onClick={() => setActiveTab('suggest')}>Suggest a club</button>}
            />
          ) : (
            <div className="surface-block list-plain">
              {shownItems.map((entry) => (
                <div key={entry.key} className="list-row">
                  <div>
                    <button
                      type="button"
                      style={{ background: 'none', border: 'none', padding: 0, textAlign: 'left', color: 'var(--kwik-ink)', fontWeight: 700, fontSize: 17, cursor: 'pointer' }}
                      onClick={() => { setSelected(entry); onSelectClub(entry.key); }}
                    >
                      {entry.name}
                    </button>
                    <div className="support-text">
                      {entry.scope} · {entry.type}{entry.aliases.length > 0 ? ` · ${entry.aliases.join(', ')}` : ''}
                    </div>
                    {entry.disambiguationNote && (
                      <div className="muted-text">{entry.disambiguationNote}</div>
                    )}
                  </div>
                  <div className="row-wrap" style={{ gap: 6 }}>
                    {followingKeys.has(entry.key) && <span className="pill pill-green">Following</span>}
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setSelected(entry); onSelectClub(entry.key); }}>
                      Open
                    </button>
                  </div>
                </div>
              ))}
              {!browseAll && items.length > shownItems.length && (
                <div style={{ paddingTop: 12 }}>
                  <button type="button" className="btn btn-quiet btn-full" onClick={() => setBrowseAll(true)}>
                    Browse all {items.length} entries
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Discover events + Waitlist & Seat Offers view (07.1, 07.7, 07.8).
 */
export function DiscoverEventsView({
  publicEvents,
  onOpenEvent,
}: {
  publicEvents: PublicEventPreview[];
  onOpenEvent: (code: string) => void;
}) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'mgit' | 'other'>('all');
  const [offers, setOffers] = useState<SeatOfferRecord[]>([]);
  const [msg, setMsg] = useState<string | null>(null);

  const [now,setNow]=useState(Date.now);
  const [revision,refresh]=useState(0);
  const [responding,lock]=useState(false);
  useEffect(()=>{
    let current=true;
    let offset=0;
    async function update(){
      try {
        const r=await apiGet<{offers:SeatOfferRecord[]}>('/v1/offers');
        if(current && r.ok && r.data){
          offset=r.serverTimeMs-Date.now();
          setNow(r.serverTimeMs);
          setOffers(r.data.offers);
        }
      }catch{if(current)setMsg('Reconnect to refresh seat offers.');}
    }
    void update();
    const timer=setInterval(()=>setNow(Date.now()+offset),1000);
    const sync=setInterval(()=>{if(!document.hidden)void update();},30000);
    return ()=>{current=false;clearInterval(timer);clearInterval(sync);};
  },[revision]);
  async function decide(offerId:string,decision:'claim'|'decline'){
    if(responding)return;
    lock(true);
    try{
      const r=await apiCommand('respondSeatOffer',{offerId,decision});
      setMsg(r.message);
    }catch{setMsg('Connection lost. Check your offer before trying again.');}
    finally{lock(false);refresh(n=>n+1);}
  }

  const filtered = publicEvents.filter((ev) => {
    const q = search.trim().toLowerCase();
    const matchesQ = !q || ev.title.toLowerCase().includes(q) || ev.eventCode.toLowerCase().includes(q) || ev.clubName.toLowerCase().includes(q);
    if (!matchesQ) return false;
    const isMgit = /mahatma gandhi|mgit/i.test(ev.institutionName);
    if (filter === 'mgit') return isMgit;
    if (filter === 'other') return !isMgit;
    return true;
  });

  return (
    <div className="narrow-col stack-24">
      <h1>Discover events</h1>
      {msg && <StatusBanner tone="neutral" icon="shield" heading={msg} />}

      {offers.filter((o) => o.status === 'active').map((offer) => (
        <div key={offer.offerId} className="surface-block stack-8">
          <div className="row-between">
            <strong>Seat offer: {offer.eventTitle}</strong>
            <span className="pill pill-amber">{offer.expiresAtMs<=now?'Offer expired':Math.ceil((offer.expiresAtMs-now)/60000)+' min left'}</span>
          </div>
          <div className="support-text">{offer.sessionName}</div>
          <div className="row-wrap">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={responding || offer.expiresAtMs<=now} onClick={()=>void decide(offer.offerId,'claim')}
            >
              Claim seat
            </button>
            <button
              type="button"
              className="btn btn-quiet btn-sm"
              disabled={responding || offer.expiresAtMs<=now} onClick={()=>void decide(offer.offerId,'decline')}
            >
              Decline seat
            </button>
          </div>
        </div>
      ))}

      <div className="surface-block stack-12">
        <input className="text-input" aria-label="Search events by name or code" placeholder="Search event name or code…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <div className="row-wrap">
          <button type="button" className={`btn btn-sm ${filter === 'all' ? 'btn-primary' : 'btn-quiet'}`} onClick={() => setFilter('all')}>All</button>
          <button type="button" className={`btn btn-sm ${filter === 'mgit' ? 'btn-primary' : 'btn-quiet'}`} onClick={() => setFilter('mgit')}>MGIT</button>
          <button type="button" className={`btn btn-sm ${filter === 'other' ? 'btn-primary' : 'btn-quiet'}`} onClick={() => setFilter('other')}>Other colleges</button>
        </div>
      </div>

      <div className="surface-block list-plain">
        {filtered.length === 0 ? (
          <p className="support-text" style={{ margin: 0 }}>No published public events match your search.</p>
        ) : (
          filtered.map((ev) => (
            <div key={ev.eventId} className="list-row">
              <div>
                <strong>{ev.title}</strong>
                <div className="support-text">{ev.clubName} · {ev.venue}</div>
                <div className="row-wrap" style={{ marginTop: 4, gap: 6 }}>
                  <span className="pill">{ev.eventCode}</span>
                  {ev.isFictionalDemo && <span className="pill pill-amber">Fictional demo</span>}
                  {ev.allowVisitors && <span className="pill pill-green">Visitors welcome</span>}
                </div>
              </div>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => onOpenEvent(ev.eventCode)}>Open</button>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
