/**
 * MGIT campus directory catalogue, programme registry, and evidence types (Section B1–B3).
 * Entries carry ZERO live student data and NO trusted owner on import.
 */

export const DIRECTORY_CATEGORIES = [
  'all',
  'technical',
  'creative',
  'service',
  'sports',
  'professional',
] as const;
export type DirectoryCategory = (typeof DIRECTORY_CATEGORIES)[number];

export const DIRECTORY_ENTRY_TYPES = [
  'club',
  'chapter',
  'association',
  'service',
  'council',
  'community',
  'committee',
  'campus-unit',
  'staff',
  'event-series',
] as const;
export type DirectoryEntryType = (typeof DIRECTORY_ENTRY_TYPES)[number];

export const DIRECTORY_EVIDENCE_TYPES = [
  'institution-listed',
  'historical-partner',
  'community-reported',
  'admin-verified',
] as const;
export type DirectoryEvidenceType = (typeof DIRECTORY_EVIDENCE_TYPES)[number];

export interface DirectoryClubSeed {
  key: string;
  name: string;
  aliases: string[];
  scope: string;
  type: DirectoryEntryType;
  category: Exclude<DirectoryCategory, 'all'>;
  evidence: DirectoryEvidenceType;
  sources: string[];
  memberships: never[]; // Always empty in fixture seeds!
}

export interface DirectoryClubRecord {
  key: string;
  institutionKey: string;
  name: string;
  aliases: string[];
  scope: string;
  department: string | null;
  type: DirectoryEntryType;
  category: Exclude<DirectoryCategory, 'all'>;
  evidence: DirectoryEvidenceType;
  sources: string[];
  sourceUrls: string[];
  activityConfirmed: boolean;
  activityReviewLabel: string;
  adminVerified: boolean;
  trustedOwnerClubId: string | null;
  status: 'active' | 'retired' | 'merged';
  seedVersion: string;
  updatedAtMs: number;
}

export const NON_JOINABLE_DIRECTORY_TYPES: ReadonlySet<DirectoryEntryType> = new Set([
  'campus-unit',
  'staff',
  'event-series',
  'committee',
]);

export function canJoinDirectoryEntry(entry: Pick<DirectoryClubRecord, 'type' | 'status'>): boolean {
  return entry.status === 'active' && !NON_JOINABLE_DIRECTORY_TYPES.has(entry.type);
}

export function getDirectoryEvidenceLabel(evidence: DirectoryEvidenceType, activityConfirmed: boolean): string {
  if (activityConfirmed && evidence === 'admin-verified') return 'Confirmed active';
  if (evidence === 'historical-partner') return 'Historical partner · activity unconfirmed';
  if (evidence === 'community-reported') return 'Community-reported · unverified';
  return 'Institution-listed · Current activity unconfirmed';
}

export const MGIT_INSTITUTION_SEED = {
  institutionKey: 'mgit',
  name: 'Mahatma Gandhi Institute of Technology',
  shortName: 'MGIT',
  campus: 'Gandipet, Hyderabad',
  timezone: 'Asia/Kolkata',
  rollSchemeKey: 'mgit-inst-wide-v1',
  verified: true,
} as const;

export const MGIT_DEPARTMENTS = [
  'Campus',
  'CSE',
  'IT',
  'ECE',
  'EEE',
  'Mechanical',
  'Civil',
  'MME',
  'Emerging Technologies',
  'CSBS',
] as const;

export const MGIT_PROGRAMMES = {
  'B.Tech': [
    'Mechanical Engineering (Mechatronics)',
    'Metallurgical and Materials Engineering',
    'Information Technology',
    'Electronics and Communication Engineering',
    'Electrical and Electronics Engineering',
    'Computer Science and Engineering',
    'Civil Engineering',
    'Mechanical Engineering',
    'Computer Science and Business System',
    'Computer Science and Engineering (Artificial Intelligence and Machine Learning)',
    'Computer Science and Engineering (Data Science)',
  ],
  'M.Tech': [
    'Mechatronics',
    'Digital Electronics and Communication Engineering',
    'Power Electronics and Electrical Drives',
    'Computer Aided Structural Engineering',
    'Artificial Intelligence',
  ],
} as const;

export const MGIT_SECTIONS_DEFAULT = ['A', 'B', 'C', 'D', 'Unlisted (pending review)'] as const;
export const MGIT_SEMESTERS = ['Sem 1', 'Sem 2', 'Sem 3', 'Sem 4', 'Sem 5', 'Sem 6', 'Sem 7', 'Sem 8'] as const;

export const MGIT_SOURCE_URLS: Record<string, string> = {
  '01': 'https://mgit.ac.in/student-clubs/',
  '02': 'https://mgit.ac.in/wp-content/uploads/2026/01/Newsletter-jan-mar2025.pdf#page=10',
  '03': 'https://mgit.ac.in/events/dance-verve-auditions-nrithya-mgit/',
  '04': 'https://mgit.ac.in/dop/',
  '05': 'https://mgit.ac.in/idea-incubator-club/',
  '06': 'https://mgit.ac.in/jeeyar-youth-club-jyc-mgit/',
  '07': 'https://mgit.ac.in/nss/',
  '08': 'https://mgit.ac.in/department-of-information-technology-student-clubs/',
  '09': 'https://mgit.ac.in/department-of-ece-student-clubs/',
  '10': 'https://mgit.ac.in/department-of-computer-science-and-engineering-student-clubs/',
  '11': 'https://mgit.ac.in/department-of-mechanical-engineering-student-clubs/',
  '12': 'https://mgit.ac.in/department-of-emerging-technology-student-clubs/',
  '13': 'https://mgit.ac.in/department-of-civil-engineering-student-clubs/',
  '14': 'https://mgit.ac.in/professional-chapters/',
  '15': 'https://mgit.ac.in/news/ieee-student-branch-mgit-announces-executive-committee-for-2026-27/',
  '16': 'https://mgit.ac.in/news/mahatma-gandhi-institute-of-technology-receives-acm-student-chapter-certificate-of-charter/',
  '17': 'https://mgit.ac.in/iic/',
  '18': 'https://mgit.ac.in/wp-content/uploads/2024/03/HackSavvy-24-Brochure-4.pdf#page=4',
  '19': 'https://mgit.ac.in/department-fests/',
  '20': 'https://mgit.ac.in/Nirvana/',
  '21': 'https://mgit.ac.in/past-events/',
  '22': 'https://in.linkedin.com/company/aim-mgit',
  '23': 'https://www.meetup.com/aws-sbg-at-mahatma-gandhi-institute-of-technology/',
  '24': 'https://mgit.ac.in/department-of-eee-student-clubs/',
  '25': 'https://mgit.ac.in/department-of-metallurgical-and-materials-engineering-student-clubs/',
  '26': 'https://mgit.ac.in/ug-pg-course-list/',
  '27': 'https://in.linkedin.com/company/iete-student-forum-mgit',
  '28': 'https://in.linkedin.com/company/saemgit',
  '29': 'https://in.linkedin.com/company/robotics-club-mgit',
  '30': 'https://mgit.ac.in/wp-content/uploads/2026/01/Newsletter-jan-mar2025.pdf#page=11',
  '31': 'https://mgit.ac.in/wp-content/uploads/2025/12/Newsletter-Oct-Dec-2024.pdf#page=15',
  '32': 'https://www.linkedin.com/posts/mgit-college_mgit-studentleadership-engineeringcolleges-activity-7468688390247497728-C1dI',
};

export const MGIT_SEED_VERSION = '2026-12-mgit-v1';

export const MGIT_DIRECTORY_SEED: readonly DirectoryClubSeed[] = [
  { key: 'mgit-001', name: 'NOVA', aliases: ['Literary Club'], scope: 'Campus', type: 'club', category: 'creative', evidence: 'institution-listed', sources: ['01', '02', '30'], memberships: [] },
  { key: 'mgit-002', name: 'Symphony', aliases: ['Music Club'], scope: 'Campus', type: 'club', category: 'creative', evidence: 'institution-listed', sources: ['01', '02', '30'], memberships: [] },
  { key: 'mgit-003', name: 'Nrithya', aliases: ['Dance Club', 'Dance'], scope: 'Campus', type: 'club', category: 'creative', evidence: 'institution-listed', sources: ['01', '03'], memberships: [] },
  { key: 'mgit-004', name: 'MUSE', aliases: ['Arts Club', 'Art Club'], scope: 'Campus', type: 'club', category: 'creative', evidence: 'institution-listed', sources: ['01', '02'], memberships: [] },
  { key: 'mgit-005', name: 'Spotlight', aliases: ['Drama & Film Making Club', 'Drama and Filmmaking Club'], scope: 'Campus', type: 'club', category: 'creative', evidence: 'institution-listed', sources: ['01', '02', '31'], memberships: [] },
  { key: 'mgit-006', name: 'Depth of Perception', aliases: ['DoP', 'Photography Club'], scope: 'Campus', type: 'club', category: 'creative', evidence: 'institution-listed', sources: ['01', '04', '18'], memberships: [] },
  { key: 'mgit-007', name: 'Persona Technology Club', aliases: ['Persona'], scope: 'Campus', type: 'club', category: 'technical', evidence: 'institution-listed', sources: ['01'], memberships: [] },
  { key: 'mgit-008', name: 'aDOPE Design Club', aliases: ['Adope Design Club', 'aDOPE club MGIT'], scope: 'Campus', type: 'club', category: 'creative', evidence: 'institution-listed', sources: ['01', '18'], memberships: [] },
  { key: 'mgit-009', name: 'UHV Club', aliases: [], scope: 'Campus', type: 'club', category: 'service', evidence: 'institution-listed', sources: ['01'], memberships: [] },
  { key: 'mgit-010', name: 'Yoga & Spirituality Club', aliases: ['Yoga'], scope: 'Campus', type: 'club', category: 'service', evidence: 'institution-listed', sources: ['01'], memberships: [] },
  { key: 'mgit-011', name: 'Sports Club', aliases: ['Sports'], scope: 'Campus', type: 'club', category: 'sports', evidence: 'institution-listed', sources: ['01'], memberships: [] },
  { key: 'mgit-012', name: 'Idea Incubator Club', aliases: ['Idea Incubator MGIT', 'IIC'], scope: 'Campus', type: 'club', category: 'technical', evidence: 'institution-listed', sources: ['01', '05', '18'], memberships: [] },
  { key: 'mgit-013', name: 'Jeeyar Youth Club', aliases: ['JYC-MGIT'], scope: 'Campus', type: 'club', category: 'service', evidence: 'institution-listed', sources: ['06'], memberships: [] },
  { key: 'mgit-014', name: 'Idea Zee', aliases: [], scope: 'IT', type: 'club', category: 'technical', evidence: 'institution-listed', sources: ['08'], memberships: [] },
  { key: 'mgit-015', name: 'I-Winnah', aliases: [], scope: 'IT', type: 'club', category: 'creative', evidence: 'institution-listed', sources: ['08'], memberships: [] },
  { key: 'mgit-016', name: 'I-Think', aliases: [], scope: 'IT', type: 'club', category: 'technical', evidence: 'institution-listed', sources: ['08'], memberships: [] },
  { key: 'mgit-017', name: 'I-Rhythm', aliases: [], scope: 'IT', type: 'club', category: 'creative', evidence: 'institution-listed', sources: ['08'], memberships: [] },
  { key: 'mgit-018', name: 'I-HipHop', aliases: [], scope: 'IT', type: 'club', category: 'creative', evidence: 'institution-listed', sources: ['08'], memberships: [] },
  { key: 'mgit-019', name: 'I-Rainbow', aliases: [], scope: 'IT', type: 'club', category: 'creative', evidence: 'institution-listed', sources: ['08'], memberships: [] },
  { key: 'mgit-020', name: 'I-Help', aliases: [], scope: 'IT', type: 'club', category: 'service', evidence: 'institution-listed', sources: ['08'], memberships: [] },
  { key: 'mgit-021', name: 'Coding Club', aliases: ['CSE Coding Club'], scope: 'CSE', type: 'club', category: 'technical', evidence: 'institution-listed', sources: ['10'], memberships: [] },
  { key: 'mgit-022', name: 'Dance Club', aliases: ['Dance'], scope: 'CSE', type: 'club', category: 'creative', evidence: 'institution-listed', sources: ['10'], memberships: [] },
  { key: 'mgit-023', name: 'MGIT ACM Student Chapter', aliases: ['ACM'], scope: 'CSE', type: 'chapter', category: 'professional', evidence: 'institution-listed', sources: ['10', '16'], memberships: [] },
  { key: 'mgit-024', name: 'Pravartak AI Club', aliases: ['Pravartak AI', 'AI'], scope: 'Emerging Technologies', type: 'club', category: 'technical', evidence: 'institution-listed', sources: ['12'], memberships: [] },
  { key: 'mgit-025', name: 'Robotics Club MGIT', aliases: ['Robotics'], scope: 'Mechanical', type: 'club', category: 'technical', evidence: 'institution-listed', sources: ['11', '29'], memberships: [] },
  { key: 'mgit-026', name: 'SAE MGIT', aliases: ['SAE'], scope: 'Mechanical', type: 'chapter', category: 'professional', evidence: 'institution-listed', sources: ['11', '28'], memberships: [] },
  { key: 'mgit-027', name: 'Civil Engineering Association', aliases: ['CEA'], scope: 'Civil', type: 'association', category: 'professional', evidence: 'institution-listed', sources: ['13'], memberships: [] },
  { key: 'mgit-028', name: 'The Institution of Engineers (India) Students’ Chapter', aliases: ['IEI'], scope: 'Civil', type: 'chapter', category: 'professional', evidence: 'institution-listed', sources: ['13'], memberships: [] },
  { key: 'mgit-029', name: 'Dance Club', aliases: ['Dance'], scope: 'ECE', type: 'club', category: 'creative', evidence: 'institution-listed', sources: ['09'], memberships: [] },
  { key: 'mgit-030', name: 'Microcosm Club', aliases: ['Microcosm'], scope: 'ECE', type: 'club', category: 'technical', evidence: 'institution-listed', sources: ['09'], memberships: [] },
  { key: 'mgit-031', name: 'Tech Activity Club', aliases: [], scope: 'ECE', type: 'club', category: 'technical', evidence: 'institution-listed', sources: ['09'], memberships: [] },
  { key: 'mgit-032', name: 'Department News Letter Club', aliases: ['Newsletter Club'], scope: 'ECE', type: 'club', category: 'creative', evidence: 'institution-listed', sources: ['09'], memberships: [] },
  { key: 'mgit-033', name: 'HAM Radio', aliases: [], scope: 'ECE', type: 'club', category: 'technical', evidence: 'institution-listed', sources: ['09'], memberships: [] },
  { key: 'mgit-034', name: 'Spot light and Drama Club', aliases: ['Spotlight ECE', 'Drama Club'], scope: 'ECE', type: 'club', category: 'creative', evidence: 'institution-listed', sources: ['09'], memberships: [] },
  { key: 'mgit-035', name: 'Department Women Club', aliases: [], scope: 'ECE', type: 'club', category: 'service', evidence: 'institution-listed', sources: ['09'], memberships: [] },
  { key: 'mgit-036', name: 'VLSI', aliases: [], scope: 'ECE', type: 'club', category: 'technical', evidence: 'institution-listed', sources: ['09'], memberships: [] },
  { key: 'mgit-037', name: 'Embedded Systems', aliases: [], scope: 'ECE', type: 'club', category: 'technical', evidence: 'institution-listed', sources: ['09'], memberships: [] },
  { key: 'mgit-038', name: 'Anti-ragging Committee Club', aliases: ['Anti-ragging Committee'], scope: 'ECE', type: 'committee', category: 'service', evidence: 'institution-listed', sources: ['09'], memberships: [] },
  { key: 'mgit-039', name: 'IETE Student Forum MGIT', aliases: ['IETE Chapter Club', 'IETE'], scope: 'ECE', type: 'chapter', category: 'professional', evidence: 'institution-listed', sources: ['09', '21', '27'], memberships: [] },
  { key: 'mgit-040', name: 'IEEE Student Branch – MGIT', aliases: ['IEEE Chapter Club', 'IEEE MGIT', 'STB62931', 'IEEE'], scope: 'Campus', type: 'chapter', category: 'professional', evidence: 'institution-listed', sources: ['09', '15', '21'], memberships: [] },
  { key: 'mgit-041', name: 'ISTE Students’ Chapter – MGIT', aliases: ['ISTE Chapter Club', 'ISTE'], scope: 'Campus', type: 'chapter', category: 'professional', evidence: 'institution-listed', sources: ['09', '14', '18', '21'], memberships: [] },
  { key: 'mgit-042', name: 'CSI Students’ Chapter', aliases: ['Computer Society of India', 'CSI'], scope: 'Campus', type: 'chapter', category: 'professional', evidence: 'institution-listed', sources: ['14', '18'], memberships: [] },
  { key: 'mgit-043', name: 'National Service Scheme', aliases: ['NSS'], scope: 'Campus', type: 'service', category: 'service', evidence: 'institution-listed', sources: ['07', '02'], memberships: [] },
  { key: 'mgit-044', name: 'Institution’s Innovation Council', aliases: ['IIC'], scope: 'Campus', type: 'council', category: 'professional', evidence: 'institution-listed', sources: ['17', '18'], memberships: [] },
  { key: 'mgit-045', name: 'Student Tribe MGIT', aliases: ['Student Tribe'], scope: 'Campus', type: 'community', category: 'technical', evidence: 'historical-partner', sources: ['18'], memberships: [] },
  { key: 'mgit-046', name: 'AIM MGIT', aliases: ['Gaming Club'], scope: 'Campus', type: 'community', category: 'sports', evidence: 'community-reported', sources: ['22'], memberships: [] },
  { key: 'mgit-047', name: 'AWS Student Builder Group', aliases: ['AWS SBG'], scope: 'Campus', type: 'community', category: 'technical', evidence: 'community-reported', sources: ['23'], memberships: [] },
  { key: 'mgit-048', name: 'Entrepreneurship Development Cell', aliases: ['EDC'], scope: 'Campus', type: 'campus-unit', category: 'professional', evidence: 'institution-listed', sources: ['01'], memberships: [] },
  { key: 'mgit-049', name: 'Industry Institute Partnership Cell', aliases: ['IIPC'], scope: 'Campus', type: 'campus-unit', category: 'professional', evidence: 'institution-listed', sources: ['01'], memberships: [] },
  { key: 'mgit-050', name: 'Career Guidance Cell', aliases: ['CGC'], scope: 'Campus', type: 'campus-unit', category: 'service', evidence: 'institution-listed', sources: ['01'], memberships: [] },
  { key: 'mgit-051', name: 'Guidance Cell', aliases: [], scope: 'Campus', type: 'campus-unit', category: 'service', evidence: 'institution-listed', sources: ['01'], memberships: [] },
  { key: 'mgit-052', name: 'Women Development Committee', aliases: ['WDC'], scope: 'Campus', type: 'campus-unit', category: 'service', evidence: 'institution-listed', sources: ['01'], memberships: [] },
  { key: 'mgit-053', name: 'Health & Wellness Center', aliases: [], scope: 'Campus', type: 'campus-unit', category: 'service', evidence: 'institution-listed', sources: ['01'], memberships: [] },
  { key: 'mgit-054', name: 'MGIT-NPTEL local chapter', aliases: ['NPTEL'], scope: 'Campus', type: 'campus-unit', category: 'professional', evidence: 'institution-listed', sources: ['01'], memberships: [] },
  { key: 'mgit-055', name: 'MGIT Alumni Association', aliases: ['Alumni'], scope: 'Campus', type: 'campus-unit', category: 'service', evidence: 'institution-listed', sources: ['15', '21'], memberships: [] },
  { key: 'mgit-056', name: 'ISTE Staff Chapter', aliases: ['ISTE Staff'], scope: 'Campus', type: 'staff', category: 'professional', evidence: 'institution-listed', sources: ['14'], memberships: [] },
  { key: 'mgit-057', name: 'Nirvana', aliases: [], scope: 'Campus', type: 'event-series', category: 'creative', evidence: 'institution-listed', sources: ['20'], memberships: [] },
  { key: 'mgit-058', name: 'Potenzia', aliases: [], scope: 'EEE', type: 'event-series', category: 'technical', evidence: 'institution-listed', sources: ['19'], memberships: [] },
  { key: 'mgit-059', name: 'Technovation', aliases: [], scope: 'Mechanical', type: 'event-series', category: 'technical', evidence: 'institution-listed', sources: ['19'], memberships: [] },
  { key: 'mgit-060', name: 'Cinfra', aliases: [], scope: 'Civil', type: 'event-series', category: 'technical', evidence: 'institution-listed', sources: ['19'], memberships: [] },
  { key: 'mgit-061', name: 'Qubit', aliases: [], scope: 'CSE', type: 'event-series', category: 'technical', evidence: 'institution-listed', sources: ['19'], memberships: [] },
  { key: 'mgit-062', name: 'Microcosm', aliases: ['Microcosm Festival'], scope: 'ECE', type: 'event-series', category: 'technical', evidence: 'institution-listed', sources: ['19'], memberships: [] },
  { key: 'mgit-063', name: 'Metallon', aliases: [], scope: 'MME', type: 'event-series', category: 'technical', evidence: 'institution-listed', sources: ['19'], memberships: [] },
  { key: 'mgit-064', name: 'Yukti', aliases: [], scope: 'IT', type: 'event-series', category: 'technical', evidence: 'institution-listed', sources: ['19'], memberships: [] },
  { key: 'mgit-065', name: 'Magistech', aliases: [], scope: 'ISTE', type: 'event-series', category: 'technical', evidence: 'institution-listed', sources: ['21'], memberships: [] },
  { key: 'mgit-066', name: 'HackSavvy', aliases: [], scope: 'Campus', type: 'event-series', category: 'technical', evidence: 'institution-listed', sources: ['18'], memberships: [] },
];
