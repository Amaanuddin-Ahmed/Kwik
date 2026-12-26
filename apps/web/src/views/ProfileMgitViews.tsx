import React, { useEffect, useState } from 'react';
import {
  MGIT_DEPARTMENTS,
  MGIT_PROGRAMMES,
  MGIT_SECTIONS_DEFAULT,
  MGIT_SEMESTERS,
  YEAR_OPTIONS,
  type AcademicClaimRecord,
  type AffiliationRecord,
  type NotificationItemRecord,
  type ProfileRecord,
  type PublicEventPreview,
} from '@kwik/contracts';
import {
  buildAcademicSummary,
  canonicaliseRollForNamespace,
  countGraphemes,
  maskRollNumber,
  MAX_BIO_GRAPHEMES,
  validateProfessionalLink,
} from '@kwik/domain';
import { apiCommand, apiGet, auth } from '../lib/client.js';
import { Icon } from '../components/Icons.js';
import { StatusBanner } from '../components/UiPrimitives.js';

/**
 * Rich Student Profile Overview, Academic Cascade, Professional Links, About/Skills,
 * Switch College, Notifications Inbox, Support, and Campus Verifier Queue
 * (Board 08: 08.1–08.8, Board 11: 11.2–11.5, 05.1, 05.7).
 */
export function RichProfileView({
  profile,
  emailVerified,
  onNavigate,
  onRefresh,
}: {
  profile: ProfileRecord | null;
  emailVerified: boolean;
  onNavigate: (path: string) => void;
  onRefresh: () => Promise<void>;
}) {
  const [revealRoll, setRevealRoll] = useState(false);
  const [tab, setTab] = useState<'overview' | 'academic' | 'links' | 'about' | 'colleges'>('overview');
  const [msg, setMsg] = useState<string | null>(null);
  const [msgTone, setMsgTone] = useState<'success' | 'waiting' | 'blocked' | 'neutral'>('neutral');

  const affiliations = profile?.affiliations ?? [];
  const defaultAff = affiliations.find((a) => a.id === profile?.defaultAffiliationId) ?? affiliations[0] ?? null;

  // Academic form state (08.2–08.4)
  const [instKey, setInstKey] = useState(defaultAff?.institutionKey ?? 'mgit');
  const [instName, setInstName] = useState(defaultAff?.institutionName ?? 'Mahatma Gandhi Institute of Technology');
  const [degree, setDegree] = useState<'B.Tech' | 'M.Tech'>((defaultAff?.degree as 'B.Tech' | 'M.Tech') || 'B.Tech');
  const [department, setDepartment] = useState(defaultAff?.department ?? 'CSE');
  const [programme, setProgramme] = useState(defaultAff?.programme ?? MGIT_PROGRAMMES['B.Tech'][5]);
  const [year, setYear] = useState(defaultAff?.year ?? 'Second year');
  const [semester, setSemester] = useState(defaultAff?.semester ?? 'Sem 3');
  const [section, setSection] = useState(defaultAff?.section ?? 'B');
  const [labGroup, setLabGroup] = useState(defaultAff?.labGroup ?? '');
  const [batch, setBatch] = useState(defaultAff?.batch ?? '2025-2029');
  const [rollInput, setRollInput] = useState(defaultAff?.rollNumber ?? '');
  const [exceptionType, setExceptionType] = useState(defaultAff?.exceptionType ?? 'none');
  const [isVisitor, setIsVisitor] = useState(Boolean(defaultAff?.isVisitor));

  const [savingCollege,setSavingCollege]=useState(false);
  async function updateCollege(action:()=>Promise<void>){
    if(savingCollege)return;
    setSavingCollege(true);
    try{await action();}
    catch{setMsgTone('blocked');setMsg('Connection interrupted. Reload your college records before retrying.');}
    finally{setSavingCollege(false);}
  }
  const [conflict,setConflict]=useState(false);
  function loadCollege(aff?:AffiliationRecord|null) {
    setRollInput(aff?.rollNumber??'');
    setDegree(aff?.degree==='M.Tech'?'M.Tech':'B.Tech');
    setProgramme(aff?.programme??'');
    setDepartment(aff?.department??aff?.branch??'');
    setBatch(aff?.batch??'');setSection(aff?.section??'');setLabGroup(aff?.labGroup??'');
    setYear(aff?.year??'');setSemester(aff?.semester??'');setExceptionType(aff?.exceptionType??'none');
  }
  React.useLayoutEffect(()=>{
    if(!defaultAff)return;
    setIsVisitor(Boolean(defaultAff.isVisitor));
    setInstKey(defaultAff.isVisitor?'mgit':defaultAff.institutionKey);
    setInstName(defaultAff.isVisitor?'Mahatma Gandhi Institute of Technology':defaultAff.institutionName);
    loadCollege(defaultAff);
  },[defaultAff?.id,defaultAff?.updatedAtMs]);
  const recordForCollege=affiliations.find(a=>a.institutionKey===(isVisitor?'visitor':instKey));
  // Professional links state (08.5)
  const [github, setGithub] = useState(profile?.professional?.github ?? '');
  const [linkedin, setLinkedin] = useState(profile?.professional?.linkedin ?? '');
  const [portfolio, setPortfolio] = useState(profile?.professional?.portfolio ?? '');
  const [leetcode, setLeetcode] = useState(profile?.professional?.leetcode ?? '');

  // About & skills state (08.6)
  const [bio, setBio] = useState(profile?.about?.bio ?? profile?.bio ?? '');
  const [skillsText, setSkillsText] = useState((profile?.about?.skills ?? []).join(', '));
  const [interestsText, setInterestsText] = useState((profile?.about?.interests ?? []).join(', '));
  const [currentProject, setCurrentProject] = useState(profile?.about?.currentProject ?? '');

  useEffect(() => {
    if (profile?.professional) {
      setGithub(profile.professional.github ?? '');
      setLinkedin(profile.professional.linkedin ?? '');
      setPortfolio(profile.professional.portfolio ?? '');
      setLeetcode(profile.professional.leetcode ?? '');
    }
    setBio(profile?.about?.bio ?? profile?.bio ?? '');
    setSkillsText((profile?.about?.skills ?? []).join(', '));
    setInterestsText((profile?.about?.interests ?? []).join(', '));
    setCurrentProject(profile?.about?.currentProject ?? '');
  }, [profile?.profileRevision]);

  const summary = defaultAff ? buildAcademicSummary(defaultAff) : { fullSummary: 'No college added yet', classLabel: 'Visitor' };
  const ghCheck = validateProfessionalLink('github', github);
  const liCheck = validateProfessionalLink('linkedin', linkedin);
  const pfCheck = validateProfessionalLink('portfolio', portfolio);
  const lcCheck = validateProfessionalLink('leetcode', leetcode);
  const rollCheck = rollInput.trim()
    ? canonicaliseRollForNamespace({ institutionKey: isVisitor ? 'mgit' : instKey, rollNumber: rollInput })
    : null;
  const bioCount = countGraphemes(bio);

  async function saveAcademic(e: React.FormEvent, submitForVerify: boolean) {
    e.preventDefault();
    setMsg(null);
    const res = await apiCommand<{ affiliation: AffiliationRecord }>('manageAffiliation', {
      id: recordForCollege?.id,
      profileRevision:profile?.profileRevision,
      institutionKey: isVisitor ? 'visitor' : instKey,
      institutionName: isVisitor ? 'External visitor' : instName,
      campus: instKey === 'mgit' ? 'Gandipet, Hyderabad' : '',
      isVisitor,
      degree,
      department,
      branch: department,
      programme,
      year,
      semester,
      section,
      batch,
      labGroup,
      rollNumber: isVisitor ? '' : rollInput,
      exceptionType,
      makeDefault: true,
    });
    if (!res.ok) {
      setConflict(res.code==='REVISION_CONFLICT');
      setMsgTone('blocked');
      setMsg(res.message);
      return;
    }
    if (submitForVerify && !isVisitor && rollInput.trim()) {
      const claimRes = await apiCommand('submitAcademicClaim', {
        affiliationId: res.data?.affiliation.id,
        institutionKey: instKey,
        rollNumber: rollInput,
        department,
        programme,
        year,
        semester,
        section,
      });
      setMsgTone(claimRes.ok ? 'waiting' : 'blocked');
      setMsg(claimRes.message);
    } else {
      setMsgTone('success');
      setMsg(res.message);
    }
    await onRefresh();
  }

  async function saveLinks(e: React.FormEvent) {
    e.preventDefault();
    const res = await apiCommand('saveProfileSection', {
      section: 'professional',
      data: { github, linkedin, portfolio, leetcode },
    }, { expectedRevision: profile?.profileRevision });
    setConflict(res.code==='REVISION_CONFLICT');
    setMsgTone(res.ok ? 'success' : 'blocked');
    setMsg(res.message);
    if (res.ok) onRefresh();
  }

  async function saveAbout(e: React.FormEvent) {
    e.preventDefault();
    const res = await apiCommand('saveProfileSection', {
      section: 'about',
      data: {
        bio,
        skills: skillsText.split(',').map((s) => s.trim()).filter(Boolean),
        interests: interestsText.split(',').map((s) => s.trim()).filter(Boolean),
        currentProject,
      },
    }, { expectedRevision: profile?.profileRevision });
    setConflict(res.code==='REVISION_CONFLICT');
    setMsgTone(res.ok ? 'success' : 'blocked');
    setMsg(res.message);
    if (res.ok) onRefresh();
  }

  return (
    <div className="narrow-col stack-24">
      <div className="surface-block row-between" style={{ gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <div className="pill" style={{ width: 52, height: 52, borderRadius: '50%', fontSize: 18, fontWeight: 700, justifyContent: 'center' }}>
            {(profile?.displayName ?? 'KW').slice(0, 2).toUpperCase()}
          </div>
          <div>
            <h1 style={{ fontSize: 24, margin: 0 }}>{profile?.identity?.preferredName || profile?.displayName || 'Your profile'}</h1>
            <div className="support-text">{summary.fullSummary}</div>
            <div className="row-wrap" style={{ marginTop: 6, gap: 6 }}>
              <span className={`pill ${emailVerified ? 'pill-green' : 'pill-amber'}`}>
                <Icon name="shield" size={12} /> {emailVerified ? 'Email verified' : 'Email unverified'}
              </span>
              <span className={`pill ${defaultAff?.verified ? 'pill-green' : 'pill-amber'}`}>
                {defaultAff?.verified ? 'Affiliation verified' : defaultAff?.verificationState === 'pending_review' ? 'Roll pending review' : 'Academic unverified'}
              </span>
            </div>
          </div>
        </div>
      </div>

      <div className="mode-switch" role="tablist" aria-label="Profile sections" style={{ flexWrap: 'wrap' }}>
        {(['overview', 'academic', 'links', 'about', 'colleges'] as const).map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} className="mode-tab" disabled={savingCollege} onClick={() => setTab(t)}>
            {t === 'overview' ? 'Overview' : t === 'academic' ? 'Academic' : t === 'links' ? 'Links' : t === 'about' ? 'About' : 'Colleges'}
          </button>
        ))}
      </div>

      {msg && <StatusBanner tone={msgTone} icon={msgTone === 'success' ? 'tick' : msgTone === 'blocked' ? 'stop' : 'clock'} heading={msg} />}

      {conflict && <aside role="alert" className="surface-block stack-8">
        <strong>Your profile changed on another device</strong>
        <p>These edits are still in the form. Copy anything you want to keep before loading the saved version.</p>
        <button className="btn btn-secondary" onClick={()=>window.location.reload()}>Discard edits and reload</button>
        <button className="btn btn-quiet" onClick={()=>setConflict(false)}>Keep reviewing</button>
      </aside>}
      {tab === 'overview' && (
        <div className="surface-block list-plain">
          <div className="list-row">
            <strong>Name and contact details</strong>
            <button type="button" className="btn btn-secondary btn-sm" onClick={()=>onNavigate('/profile/edit')}>Edit profile</button>
          </div>
          <div className="list-row">
            <div>
              <strong>Roll number (masked by default)</strong>
              <div className="support-text tabular">
                {defaultAff?.rollNumber ? (revealRoll ? defaultAff.rollNumber : maskRollNumber(defaultAff.rollNumber)) : 'Not added'}
              </div>
            </div>
            {defaultAff?.rollNumber && (
              <button type="button" className="btn btn-quiet btn-sm" onClick={() => setRevealRoll((v) => !v)}>
                {revealRoll ? 'Hide' : 'Reveal'}
              </button>
            )}
          </div>
          <div className="list-row">
            <div>
              <strong>Academic details</strong>
              <div className="support-text">{summary.fullSummary}</div>
            </div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setTab('academic')}>Edit</button>
          </div>
          <div className="list-row">
            <div>
              <strong>My clubs</strong>
              <div className="support-text">Following, applications, memberships, and roles</div>
            </div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => onNavigate('/clubs')}>Open</button>
          </div>
          <div className="list-row">
            <div>
              <strong>Professional links</strong>
              <div className="support-text">Private by default · all event switches start off</div>
            </div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setTab('links')}>Edit</button>
          </div>
          <div className="list-row">
            <div>
              <strong>Security & login email</strong>
              <div className="support-text">Password change, email update, and active devices</div>
            </div>
            <button type="button" className="btn btn-quiet btn-sm" onClick={() => onNavigate('/security')}>Manage</button>
          </div>
        </div>
      )}

      {tab === 'academic' && (
        <form onSubmit={e=>{e.preventDefault();void updateCollege(()=>saveAcademic(e,false));}} className="surface-block stack-12" aria-busy={savingCollege}>
          <fieldset disabled={savingCollege} className="stack-12" style={{margin:0,border:0,padding:0,minWidth:0}}>
          <h2>College, programme, class & roll</h2>
          <label className="checkbox-row">
            <input type="checkbox" checked={isVisitor} onChange={e=>{setIsVisitor(e.target.checked);loadCollege(affiliations.find(a=>a.institutionKey===(e.target.checked?'visitor':instKey)));}} />
            <span>I am an external visitor (no college roll number needed)</span>
          </label>
          {!isVisitor && (
            <>
              <div className="field-group">
                <label className="field-label" htmlFor="ac-inst">College</label>
                <select
                  id="ac-inst"
                  className="text-input"
                  value={instKey}
                  onChange={(e) => {
                    const k = e.target.value;
                    loadCollege(affiliations.find(a=>a.institutionKey===k));
                    setInstKey(k);
                    setInstName(
                      k === 'mgit'
                        ? 'Mahatma Gandhi Institute of Technology'
                        : k === 'lakeside'
                          ? 'Lakeside Institute'
                          : k === 'meridian'
                            ? 'Meridian College'
                            : 'Other college (pending review)'
                    );
                  }}
                >
                  <option value="mgit">MGIT — Mahatma Gandhi Institute of Technology, Gandipet</option>
                  <option value="lakeside">Lakeside Institute</option>
                  <option value="meridian">Meridian College</option>
                  <option value="other">Other college (unverified)</option>
                </select>
              </div>
              <div className="row-wrap">
                <div className="field-group" style={{ flex: 1 }}>
                  <label className="field-label" htmlFor="ac-deg">Degree</label>
                  <select
                    id="ac-deg"
                    className="text-input"
                    value={degree}
                    onChange={(e) => {
                      const d = e.target.value as 'B.Tech' | 'M.Tech';
                      setDegree(d);
                      setProgramme(MGIT_PROGRAMMES[d][0]);
                    }}
                  >
                    <option value="B.Tech">B.Tech</option>
                    <option value="M.Tech">M.Tech</option>
                  </select>
                </div>
                <div className="field-group" style={{ flex: 1 }}>
                  <label className="field-label" htmlFor="ac-dept">Department</label>
                  <select id="ac-dept" className="text-input" value={department} onChange={(e) => setDepartment(e.target.value)}>
                    <option value="">Choose…</option>
                    {MGIT_DEPARTMENTS.filter((d) => d !== 'Campus').map((d) => <option key={d} value={d}>{d}</option>)}
                  </select>
                </div>
              </div>
              <div className="field-group">
                <label className="field-label" htmlFor="ac-prog">Programme / specialisation (MGIT catalogue)</label>
                <select id="ac-prog" className="text-input" value={programme} onChange={(e) => setProgramme(e.target.value)}>
                  <option value="">Choose…</option>
                  {MGIT_PROGRAMMES[degree].map((p) => <option key={p} value={p}>{p}</option>)}
                </select>
              </div>
              <div className="row-wrap">
                <div className="field-group" style={{ flex: 1 }}>
                  <label className="field-label" htmlFor="ac-year">Year</label>
                  <select id="ac-year" className="text-input" value={year} onChange={(e) => setYear(e.target.value)}>
                    <option value="">Choose…</option>
                    {YEAR_OPTIONS.map((y) => <option key={y} value={y}>{y}</option>)}
                  </select>
                </div>
                <div className="field-group" style={{ flex: 1 }}>
                  <label className="field-label" htmlFor="ac-sem">Semester</label>
                  <select id="ac-sem" className="text-input" value={semester} onChange={(e) => setSemester(e.target.value)}>
                    <option value="">Choose…</option>
                    {MGIT_SEMESTERS.map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                </div>
                <div className="field-group" style={{ flex: 1 }}>
                  <label className="field-label" htmlFor="ac-sec">Section</label>
                  <select id="ac-sec" className="text-input" value={section} onChange={(e) => setSection(e.target.value)}>
                    <option value="">Choose…</option>
                    {MGIT_SECTIONS_DEFAULT.map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                </div>
              </div>
              <div className="row-wrap">
                <div className="field-group" style={{ flex: 1 }}>
                  <label className="field-label" htmlFor="ac-batch">Batch</label>
                  <input id="ac-batch" className="text-input" value={batch} onChange={(e) => setBatch(e.target.value)} placeholder="2025-2029" />
                </div>
                <div className="field-group" style={{ flex: 1 }}>
                  <label className="field-label" htmlFor="ac-lab">Lab batch (optional, separate from section)</label>
                  <input id="ac-lab" className="text-input" value={labGroup} onChange={(e) => setLabGroup(e.target.value)} placeholder="Lab Batch 2" />
                </div>
              </div>
              <div className="field-group">
                <label className="field-label" htmlFor="ac-exc">Academic exception</label>
                <select id="ac-exc" className="text-input" value={exceptionType} onChange={(e) => setExceptionType(e.target.value as typeof exceptionType)}>
                  <option value="none">Standard progression</option>
                  <option value="lateral_entry">Lateral entry</option>
                  <option value="transfer">Transfer</option>
                  <option value="branch_change">Branch change</option>
                  <option value="repeated_year">Repeated year</option>
                  <option value="pending_roll">Waiting for roll assignment</option>
                  <option value="exchange">Exchange student</option>
                  <option value="alumnus">Alumnus</option>
                </select>
              </div>
              <div className="field-group">
                <label className="field-label" htmlFor="ac-roll">Roll number (stored as text; leading zeros preserved)</label>
                <input id="ac-roll" className="text-input" value={rollInput} onChange={(e) => setRollInput(e.target.value)} placeholder="TEST-26-CS-0042" />
                {rollCheck && !rollCheck.ok && <div className="field-error">{rollCheck.error}</div>}
                {rollCheck && rollCheck.ok && (
                  <div className="muted-text">Canonical display: <strong>{rollCheck.rawText}</strong> (namespace: {instKey})</div>
                )}
              </div>
            </>
          )}
          <div className="row-wrap">
            <button type="submit" className="btn btn-primary">Save academic details</button>
            {recordForCollege && !isVisitor && recordForCollege.rollNumber===rollInput && semester && semester!==recordForCollege.semester &&
              <button type="button" className="btn btn-secondary" onClick={()=>void updateCollege(async()=>{
                if(!window.confirm('Move from '+(recordForCollege.semester||'the previous term')+' to '+semester+'? Your old class details will stay in term history.'))return;
                const r=await apiCommand('advanceTerm',{affiliationId:recordForCollege.id,profileRevision:profile?.profileRevision,
                  degree,programme,department,year,semester,section,batch,labGroup,exceptionType});
                setConflict(r.code==='REVISION_CONFLICT');setMsgTone(r.ok?'success':'blocked');setMsg(r.message);
                if(r.ok)await onRefresh();
              })}>Start new term · keep history</button>}
            {!isVisitor && (
              <button type="button" className="btn btn-secondary" disabled={!rollInput.trim() || Boolean(rollCheck && !rollCheck.ok)} onClick={(e) => void updateCollege(()=>saveAcademic(e as unknown as React.FormEvent, true))}>
                Submit for verification
              </button>
            )}
          </div>
          </fieldset>
          {savingCollege && <p role="status">Updating academic details…</p>}
        </form>
      )}

      {tab === 'links' && (
        <form onSubmit={saveLinks} className="surface-block stack-12">
          <h2>Professional links</h2>
          <StatusBanner tone="neutral" icon="shield" heading="Private by default · never crawled" body="All event sharing switches start off. Links are self-reported. Removing a link cancels unused grants that approved it." />
          <div className="field-group">
            <label className="field-label" htmlFor="lnk-gh">GitHub username or profile URL</label>
            <input id="lnk-gh" className="text-input" value={github} onChange={(e) => setGithub(e.target.value)} placeholder="https://github.com/yourname" />
            {github && !ghCheck.ok && <div className="field-error">{ghCheck.error}</div>}
            {github && ghCheck.ok && <div className="muted-text">Verified host: <strong>{ghCheck.host}</strong> → {ghCheck.normalizedUrl}</div>}
          </div>
          <div className="field-group">
            <label className="field-label" htmlFor="lnk-li">LinkedIn profile (/in/ only)</label>
            <input id="lnk-li" className="text-input" value={linkedin} onChange={(e) => setLinkedin(e.target.value)} placeholder="https://www.linkedin.com/in/yourname" />
            {linkedin && !liCheck.ok && <div className="field-error">{liCheck.error}</div>}
            {linkedin && liCheck.ok && <div className="muted-text">Verified host: <strong>{liCheck.host}</strong> → {liCheck.normalizedUrl}</div>}
          </div>
          <div className="field-group">
            <label className="field-label" htmlFor="lnk-pf">Portfolio website (HTTPS)</label>
            <input id="lnk-pf" className="text-input" value={portfolio} onChange={(e) => setPortfolio(e.target.value)} placeholder="https://your-site.example" />
            {portfolio && !pfCheck.ok && <div className="field-error">{pfCheck.error}</div>}
            {portfolio && pfCheck.ok && <div className="muted-text">Safe host: <strong>{pfCheck.host}</strong></div>}
          </div>
          <div className="field-group">
            <label className="field-label" htmlFor="lnk-lc">LeetCode (optional)</label>
            <input id="lnk-lc" className="text-input" value={leetcode} onChange={(e) => setLeetcode(e.target.value)} placeholder="https://leetcode.com/u/yourname" />
            {leetcode && !lcCheck.ok && <div className="field-error">{lcCheck.error}</div>}
          </div>
          <button type="submit" className="btn btn-primary">Save links</button>
        </form>
      )}

      {tab === 'about' && (
        <form onSubmit={saveAbout} className="surface-block stack-12">
          <h2>About & skills</h2>
          <p className="support-text" style={{ margin: 0 }}>Private to you unless an event asks and you approve. Never published to a discovery feed.</p>
          <div className="field-group">
            <div className="row-between">
              <label className="field-label" htmlFor="ab-bio">Short bio</label>
              <span className="muted-text tabular">{bioCount}/{MAX_BIO_GRAPHEMES}</span>
            </div>
            <textarea id="ab-bio" className="text-input" rows={3} value={bio} onChange={(e) => setBio(e.target.value)} />
          </div>
          <div className="field-group">
            <label className="field-label" htmlFor="ab-skills">Skills (comma-separated)</label>
            <input id="ab-skills" className="text-input" value={skillsText} onChange={(e) => setSkillsText(e.target.value)} />
          </div>
          <div className="field-group">
            <label className="field-label" htmlFor="ab-int">Interests (comma-separated)</label>
            <input id="ab-int" className="text-input" value={interestsText} onChange={(e) => setInterestsText(e.target.value)} />
          </div>
          <div className="field-group">
            <label className="field-label" htmlFor="ab-proj">Current project</label>
            <input id="ab-proj" className="text-input" value={currentProject} onChange={(e) => setCurrentProject(e.target.value)} />
          </div>
          <div className="row-wrap">
            <button type="submit" className="btn btn-primary">Save about</button>
            <button type="button" className="btn btn-quiet" onClick={() => setTab('overview')}>Skip</button>
          </div>
        </form>
      )}

      {tab === 'colleges' && (
        <div className="surface-block stack-12">
          <h2>Switch college affiliation</h2>
          <p className="support-text" style={{ margin: 0 }}>
            Switching selects which complete academic record is used for future events. It keeps the same person account and never mixes two colleges’ fields.
          </p>
          {affiliations.length === 0 ? (
            <p className="support-text">No affiliations saved yet.</p>
          ) : (
            affiliations.map((aff) => {
              const isDefault = aff.id === profile?.defaultAffiliationId;
              return (
                <div key={aff.id} className="list-row">
                  <div>
                    <strong>{aff.institutionName}</strong>
                    <div className="support-text">
                      {buildAcademicSummary(aff).fullSummary} · {aff.verified ? 'Verified' : 'Unverified'}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={isDefault||savingCollege}
                    className={`btn btn-sm ${isDefault ? 'btn-primary' : 'btn-secondary'}`}
                    onClick={()=>void updateCollege(async () => {
                      const response=await apiCommand('manageAffiliation', {mode:'select',id:aff.id,profileRevision:profile?.profileRevision});
                      if(!response.ok){setConflict(response.code==='REVISION_CONFLICT');setMsgTone('blocked');setMsg(response.message);return;}
                      setMsgTone('success');
                      setMsg(`Default set to ${aff.institutionName}. Past receipts unchanged.`);
                      await onRefresh();
                    })}
                  >
                    {isDefault ? 'Selected' : 'Use for events'}
                  </button>
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Notifications Inbox (05.1). Mark all read never approves or declines anything!
 */
export function NotificationsInboxView({ onNavigate }: { onNavigate: (path: string) => void }) {
  const [items, setItems] = useState<NotificationItemRecord[]>([]);
  const [filter, setFilter] = useState<'all' | 'unread'>('all');

  async function load() {
    const res = await apiGet<{ items: NotificationItemRecord[] }>('/v1/notifications');
    if (res.ok && res.data?.items) setItems(res.data.items);
  }
  useEffect(() => {
    void load();
  }, []);

  const shown = filter === 'unread' ? items.filter((i) => !i.read) : items;

  return (
    <div className="narrow-col stack-16">
      <div className="row-between">
        <h1>Notifications</h1>
        <button
          type="button"
          className="btn btn-quiet btn-sm"
          onClick={async () => {
            await apiCommand('markNotificationsRead', {});
            await load();
          }}
        >
          Mark all read
        </button>
      </div>
      <div className="row-wrap">
        <button type="button" className={`btn btn-sm ${filter === 'all' ? 'btn-primary' : 'btn-quiet'}`} onClick={() => setFilter('all')}>All ({items.length})</button>
        <button type="button" className={`btn btn-sm ${filter === 'unread' ? 'btn-primary' : 'btn-quiet'}`} onClick={() => setFilter('unread')}>Unread ({items.filter((i) => !i.read).length})</button>
      </div>
      <div className="surface-block list-plain">
        {shown.length === 0 ? (
          <p className="support-text" style={{ margin: 0 }}>You’re all caught up.</p>
        ) : (
          shown.map((n) => (
            <div key={n.notificationId} className="list-row">
              <div>
                <strong>{n.title}</strong>
                <div className="support-text">{n.body}</div>
              </div>
              {n.targetRoute && (
                <button type="button" className="btn btn-quiet btn-sm" onClick={() => onNavigate(n.targetRoute!)}>Open</button>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

/**
 * Campus Verifier Queue (11.3, A4, A5). Scoped strictly to academic claims — no club admin rights!
 */
export function CampusVerifierView({ institutions }: { institutions: string[] }) {
  const [inst, setInst] = useState(institutions[0] ?? 'mgit');
  const [claims, setClaims] = useState<(AcademicClaimRecord & { rawRollForVerifier?: string })[]>([]);
  const [reason, setReason] = useState('Matched against demo campus roster');
  const [msg, setMsg] = useState<string | null>(null);

  async function load() {
    const res = await apiGet<{ claims: (AcademicClaimRecord & { rawRollForVerifier?: string })[] }>(`/v1/verifier/claims?institutionKey=${encodeURIComponent(inst)}`);
    if (res.ok && res.data?.claims) setClaims(res.data.claims);
    else setMsg(res.message);
  }
  useEffect(() => {
    void load();
  }, [inst]);

  return (
    <div className="narrow-col stack-16">
      <h1>Campus academic review</h1>
      <p className="support-text" style={{ margin: 0 }}>
        Authorised verifiers decide institution roll bindings only — never login recovery or unrestricted club data.
      </p>
      {msg && <StatusBanner tone="neutral" icon="shield" heading={msg} />}
      <div className="field-group">
        <label className="field-label" htmlFor="ver-reason">Review decision reason</label>
        <input id="ver-reason" className="text-input" value={reason} onChange={(e) => setReason(e.target.value)} />
      </div>
      <div className="surface-block list-plain">
        {claims.length === 0 ? (
          <p className="support-text" style={{ margin: 0 }}>No academic claims waiting for {inst.toUpperCase()}.</p>
        ) : (
          claims.map((c) => (
            <div key={c.claimId} className="list-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
              <div className="row-between">
                <strong>Roll: {c.rawRollForVerifier || c.maskedRoll}</strong>
                <span className={`pill ${c.status === 'approved' ? 'pill-green' : c.status === 'contested' ? 'pill-red' : 'pill-amber'}`}>{c.status}</span>
              </div>
              <div className="support-text">{c.institutionKey.toUpperCase()} · {c.department} · {c.programme} · {c.year} · {c.semester} · Section {c.section}</div>
              {c.status === 'pending_review' && (
                <div className="row-wrap">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={async () => {
                      const r = await apiCommand('reviewAcademicClaim', { claimId: c.claimId, decision: 'approve', reason });
                      setMsg(r.message);
                      await load();
                    }}
                  >
                    Approve binding
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={async () => {
                      const r = await apiCommand('reviewAcademicClaim', { claimId: c.claimId, decision: 'decline', reason });
                      setMsg(r.message);
                      await load();
                    }}
                  >
                    Decline
                  </button>
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

/**
 * Support & Operational Help (05.7) + Public Event Details / Waitlist (07.2, 07.7).
 */
export function SupportView({ onNavigate }: { onNavigate: (path: string) => void }) {
  return (
    <div className="narrow-col stack-16">
      <h1>Help & support</h1>
      <p className="support-text" style={{ margin: 0 }}>
        Never share your password, email verification link, or another student’s details in a help request.
      </p>
      <div className="surface-block list-plain">
        <div className="list-row"><div><strong>Missing check-in</strong><div className="support-text">An offline scan may still need upload from the volunteer’s phone.</div></div><button type="button" className="btn btn-secondary btn-sm" onClick={() => onNavigate('/history')}>View history</button></div>
        <div className="list-row"><div><strong>Roll number conflict</strong><div className="support-text">No other student’s details are revealed. Request campus verification.</div></div><button type="button" className="btn btn-secondary btn-sm" onClick={() => onNavigate('/profile')}>Academic details</button></div>
        <div className="list-row"><div><strong>Old college mailbox closed</strong><div className="support-text">Recovery requires a previously linked login provider or tracked support case.</div></div><button type="button" className="btn btn-secondary btn-sm" onClick={() => onNavigate('/recover')}>Recovery</button></div>
        <div className="list-row"><div><strong>Unknown or missing club</strong><div className="support-text">Suggest a new club, alias, or festival for directory review.</div></div><button type="button" className="btn btn-secondary btn-sm" onClick={() => onNavigate('/clubs')}>Clubs</button></div>
      </div>
    </div>
  );
}

export function EventDetailCard({
  event,
  onPreparePass,
}: {
  event: PublicEventPreview;
  onPreparePass: () => void;
}) {
  const [reference, setReference] = useState('');
  const [session, setSession] = useState('');
  const [saving, setSaving] = useState(false);
  const active = event.sessionsPreview.filter(s => s.status !== 'cancelled' && s.status !== 'closed');
  const choice = active.find(s=>s.sessionId===session) ?? active[0];
  const [alerts,setAlerts] = useState(false);
  const [waitMsg, setWaitMsg] = useState<string | null>(null);
  return (
    <div className="narrow-col stack-16">
      <h1>{event.title}</h1>
      <div className="pass-ticket stack-12">
        <div className="row-wrap">
          <span className="pill">{event.eventCode}</span>
          {event.isFictionalDemo && <span className="pill pill-amber">Fictional demo event</span>}
          {event.lifecycle === 'cancelled' && <span className="pill pill-red">Cancelled</span>}
          {event.allowVisitors && <span className="pill pill-green">Visitors welcome</span>}
          {event.requireVerifiedAffiliation && <span className="pill pill-amber">Verified affiliation required</span>}
        </div>
        <div>
          <strong>{event.clubName}</strong>
          <div className="support-text">{event.institutionName} · {event.venue}</div>
        </div>
        <div className="support-text">
          Required fields: {event.requiredFields.join(', ') || 'None'}<br />
          Optional fields: {event.optionalFields.join(', ') || 'None'}<br />
          Destination: {event.destinationType === 'google_sheets' ? 'Club spreadsheet (Local Test Sink in dev)' : event.destinationType}<br />
          Retention: {event.retentionDays} days
        </div>
        <p className="support-text">{new Date(event.startAtMs).toLocaleString(undefined,{timeZone:event.timezone})} · {event.timezone} · Host status {event.verificationStatus}</p>
        {event.lifecycle==='closed'||!choice ? (
          <StatusBanner tone="blocked" icon="stop" heading={event.lifecycle==='cancelled'||event.sessionsPreview.every(s=>s.status==='cancelled')?'Event cancelled':'Entry closed'} body="Check History for earlier attendance or contact the event desk."/>
        ) : event.lifecycle === 'cancelled' ? (
          <StatusBanner tone="blocked" icon="stop" heading="This event was cancelled" body={event.cancellationNote ?? 'Passes cannot be issued for cancelled events.'} />
        ) : (
          <div className="stack-12">
            <button type="button" className="btn btn-primary" onClick={onPreparePass}>{auth.currentUser ? 'Prepare my pass' : 'Sign in to prepare'}</button>
            {auth.currentUser?.emailVerified && choice && <>
              <form className="stack-8" onSubmit={async e=>{
                e.preventDefault();
                if (!reference.trim() || saving) return;
                setSaving(true);
                try {
                  const r = await apiCommand('claimRegistration',{ eventId:event.eventId, registrationRef:reference.trim() });
                  setWaitMsg(r.message);
                  if (r.ok) setReference('');
                } catch {setWaitMsg('Could not reach the register. Try again when connected.');}
                finally {setSaving(false);}
              }}>
                <label htmlFor="registration-ref">Already registered? Link your reference</label>
                <input className="text-input" id="registration-ref" value={reference} required autoComplete="off" maxLength={128} onChange={e=>setReference(e.target.value)} />
                <button type="submit" className="btn btn-secondary" disabled={saving || !reference.trim()}>Link registration</button>
              </form>
              {event.waitlistEnabled && <>
                <label htmlFor="waiting-session">Waitlist session</label>
                <select className="text-input" id="waiting-session" value={choice.sessionId} onChange={e=>setSession(e.target.value)}>
                  {active.map(s=><option key={s.sessionId} value={s.sessionId}>{s.name}</option>)}
                </select>
                <label><input type="checkbox" checked={alerts} onChange={e=>setAlerts(e.target.checked)}/> Allow seat alerts. Check Discover for offers.</label>
                {(['join','withdraw'] as const).map(action=><button key={action} type="button" className="btn btn-secondary" disabled={saving} onClick={async ()=>{
                  if(action==='withdraw'&&!window.confirm('Leave this session’s waitlist?'))return;
                  setSaving(true);
                  try {setWaitMsg((await apiCommand('manageWaitlist',{action,eventId:event.eventId,sessionId:choice.sessionId,seatAlertsOptIn:alerts})).message);}
                  catch {setWaitMsg('Could not reach the waitlist. Retry when connected.');}
                  finally {setSaving(false);}
                }}>{action==='join'?'Join waitlist':'Leave waitlist'}</button>)}
              </>}
            </>}
          </div>
        )}
        {waitMsg && <StatusBanner tone="waiting" icon="clock" heading={waitMsg} />}
      </div>
    </div>
  );
}
