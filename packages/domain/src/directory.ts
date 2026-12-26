import {
  canJoinDirectoryEntry,
  type DirectoryCategory,
  type DirectoryClubRecord,
  type DirectoryClubSeed,
  type DirectoryEntryType,
  type AffiliationRecord,
} from '@kwik/contracts';

export interface DirectorySearchParams {
  query?: string;
  category?: DirectoryCategory;
  department?: string;
  institutionKey?: string;
  includeNonJoinable?: boolean;
  limit?: number;
}

export interface DirectorySearchItem {
  key: string;
  name: string;
  aliases: string[];
  scope: string;
  type: DirectoryEntryType;
  category: Exclude<DirectoryCategory, 'all'>;
  evidence: string;
  sources: string[];
  canJoin: boolean;
  disambiguationNote: string | null;
}

function normalizeToken(s: string): string {
  return s.toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, ' ').replace(/\s+/g, ' ').trim();
}

function getDisambiguationNote(entry: { key: string; name: string; scope: string; type: DirectoryEntryType }): string | null {
  if (entry.key === 'mgit-030') return 'Student technical club in ECE (distinct from the Microcosm festival).';
  if (entry.key === 'mgit-062') return 'ECE department festival / event series (not a selectable club membership).';
  if (entry.key === 'mgit-012') return 'Student Idea Incubator Club (distinct from the Institution’s Innovation Council).';
  if (entry.key === 'mgit-044') return 'Institution’s Innovation Council (distinct from the Idea Incubator Club).';
  if (entry.type === 'event-series') return 'Event series — listed under Events, not selectable as a membership.';
  if (entry.type === 'campus-unit') return 'Campus office or cell — no student Join button.';
  if (entry.type === 'staff') return 'Staff chapter — not open for student membership.';
  if (entry.type === 'committee') return 'Institutional committee — no open student Join button.';
  return null;
}

export function searchDirectoryClubs(
  entries: readonly (DirectoryClubSeed | DirectoryClubRecord)[],
  params: DirectorySearchParams = {}
): DirectorySearchItem[] {
  const q = normalizeToken(params.query ?? '');
  const category = params.category ?? 'all';
  const department = normalizeToken(params.department ?? '');
  const inst = (params.institutionKey ?? '').trim().toLowerCase();

  const matches: { score: number; item: DirectorySearchItem }[] = [];
  for (const e of entries) {
    if (inst && 'institutionKey' in e && e.institutionKey.toLowerCase() !== inst) continue;
    if ('status' in e && e.status === 'retired') continue;
    if (category !== 'all' && e.category !== category) continue;
    if (department && department !== 'all' && normalizeToken(e.scope) !== department) continue;
    const isJoinable = canJoinDirectoryEntry({
      type: e.type,
      status: 'status' in e ? e.status : 'active',
    });
    if (params.includeNonJoinable === false && !isJoinable) continue;

    let score = 1;
    if (q) {
      const nameNorm = normalizeToken(e.name);
      const scopeNorm = normalizeToken(e.scope);
      const aliasNorms = e.aliases.map(normalizeToken);
      const exactMatch = nameNorm === q || aliasNorms.includes(q);
      const prefixMatch = nameNorm.startsWith(q) || aliasNorms.some((a) => a.startsWith(q));
      // Match word starts across names, aliases and departments. A suffix in "guidance" does not mean "dance".
      const matchesWord = [nameNorm, ...aliasNorms, scopeNorm].some(t =>
        (' ' + t.replace(/-/g, ' ')).includes(' ' + q.replace(/-/g, ' ')));
      if (!matchesWord && e.key.toLowerCase() !== q) continue;
      score = exactMatch ? 100 : prefixMatch ? 50 : 20;
      if (isJoinable) score += 2;
    }

    matches.push({
      score,
      item: {
        key: e.key,
        name: e.name,
        aliases: [...e.aliases],
        scope: e.scope,
        type: e.type,
        category: e.category,
        evidence: e.evidence,
        sources: [...e.sources],
        canJoin: isJoinable,
        disambiguationNote: getDisambiguationNote(e),
      },
    });
  }

  matches.sort((a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name) || a.item.scope.localeCompare(b.item.scope));
  const out = matches.map((m) => m.item);
  return params.limit && params.limit > 0 ? out.slice(0, params.limit) : out;
}

/**
 * Finds similar club records before a student submits a new club suggestion (B1, K26).
 */
export function findSimilarDirectoryEntries(
  entries: readonly (DirectoryClubSeed | DirectoryClubRecord)[],
  candidateName: string
): DirectorySearchItem[] {
  const norm = normalizeToken(candidateName);
  if (!norm) return [];
  const words = norm.split(' ').filter((w) => w.length >= 2);
  const direct = searchDirectoryClubs(entries, { query: norm, includeNonJoinable: true });
  const seen = new Set(direct.map((d) => d.key));
  for (const w of words) {
    if (w === 'club' || w === 'mgit' || w === 'student' || w === 'chapter') continue;
    for (const hit of searchDirectoryClubs(entries, { query: w, includeNonJoinable: true })) {
      if (!seen.has(hit.key)) {
        seen.add(hit.key);
        direct.push(hit);
      }
    }
  }
  return direct.slice(0, 8);
}

/**
 * Builds human-readable academic summaries without inventing official codes (Section A2).
 * Example: "MGIT · B.Tech · CSE · Year 2 · Sem 3 · Section B", classLabel: "CSE 2B".
 */
export function buildAcademicSummary(aff: Partial<AffiliationRecord>): {
  fullSummary: string;
  classLabel: string;
} {
  if (aff.isVisitor) {
    return { fullSummary: 'External visitor', classLabel: 'Visitor' };
  }
  const instShort =
    aff.institutionKey === 'mgit'
      ? 'MGIT'
      : (aff.institutionName ?? '').split(' ').slice(0, 2).join(' ') || 'College';
  const parts: string[] = [instShort];
  if (aff.degree) parts.push(aff.degree);
  const dept = aff.department || aff.branch || '';
  if (dept) parts.push(dept);
  if (aff.year) {
    const yearShort = aff.year
      .replace(/^First year$/i, 'Year 1')
      .replace(/^Second year$/i, 'Year 2')
      .replace(/^Third year$/i, 'Year 3')
      .replace(/^Fourth year$/i, 'Year 4');
    parts.push(yearShort);
  }
  if (aff.semester) parts.push(aff.semester);
  if (aff.section) parts.push(`Section ${aff.section}`);

  const yearDigit = /First/i.test(aff.year ?? '')
    ? '1'
    : /Second/i.test(aff.year ?? '')
      ? '2'
      : /Third/i.test(aff.year ?? '')
        ? '3'
        : /Fourth/i.test(aff.year ?? '')
          ? '4'
          : '';
  const classLabel =
    aff.classLabel?.trim() ||
    (dept && yearDigit && aff.section && !aff.section.includes('Unlisted')
      ? `${dept.split(/[,\s]/)[0]} ${yearDigit}${aff.section}`
      : [dept, aff.year].filter(Boolean).join(' '));

  return {
    fullSummary: parts.join(' · '),
    classLabel,
  };
}
