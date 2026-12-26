export const DISCLOSABLE_FIELD_IDS = [
  'name',
  'certificate_name',
  'email',
  'phone',
  'roll_number',
  'branch',
  'year',
  'college',
  'bio',
  'academic.department',
  'academic.programme',
  'academic.classLabel',
  'academic.section',
  'academic.year',
  'academic.semester',
  'academic.batch',
  'academic.labGroup',
  'professional.github',
  'professional.linkedin',
  'professional.portfolio',
] as const;

export type DisclosableFieldId = (typeof DISCLOSABLE_FIELD_IDS)[number];

export interface FieldDefinition {
  id: DisclosableFieldId;
  label: string;
  shortLabel: string;
  group: 'identity' | 'contact' | 'academic' | 'about' | 'professional';
  dataType: 'text' | 'email' | 'phone' | 'url';
  profileSource: string;
  authorisedPurposes: readonly string[];
  defaultSelected: boolean;
  defaultPurpose: string;
  sheetColumnHeader: string;
  exportRepresentation: 'text' | 'raw_text_preserve_zeros' | 'url_https';
  localizationKey: string;
  inCompatSeven: boolean;
  sensitive: boolean;
}

export const FIELD_CATALOGUE: Record<DisclosableFieldId, FieldDefinition> = {
  name: {
    id: 'name',
    label: 'Name for attendance',
    shortLabel: 'Name',
    group: 'identity',
    dataType: 'text',
    profileSource: 'profile.displayName',
    authorisedPurposes: ['attendance', 'certificate', 'eligibility'],
    defaultSelected: true,
    defaultPurpose: 'Record your attendance for this session.',
    sheetColumnHeader: 'Name',
    exportRepresentation: 'text',
    localizationKey: 'field.name',
    inCompatSeven: true,
    sensitive: false,
  },
  certificate_name: {
    id: 'certificate_name',
    label: 'Formal certificate name',
    shortLabel: 'Certificate Name',
    group: 'identity',
    dataType: 'text',
    profileSource: 'profile.identity.certificateName',
    authorisedPurposes: ['certificate'],
    defaultSelected: false,
    defaultPurpose: 'Print your chosen full name on the event certificate.',
    sheetColumnHeader: 'Certificate Name',
    exportRepresentation: 'text',
    localizationKey: 'field.certificate_name',
    inCompatSeven: false,
    sensitive: false,
  },
  email: {
    id: 'email',
    label: 'Certificate / contact email',
    shortLabel: 'Email',
    group: 'contact',
    dataType: 'email',
    profileSource: 'profile.contactEmail',
    authorisedPurposes: ['certificate', 'event_updates'],
    defaultSelected: true,
    defaultPurpose: 'Send your event certificate or session follow-up.',
    sheetColumnHeader: 'Email',
    exportRepresentation: 'text',
    localizationKey: 'field.email',
    inCompatSeven: true,
    sensitive: true,
  },
  phone: {
    id: 'phone',
    label: 'Phone number',
    shortLabel: 'Phone',
    group: 'contact',
    dataType: 'phone',
    profileSource: 'profile.phone',
    authorisedPurposes: ['urgent_venue_update'],
    defaultSelected: false,
    defaultPurpose: 'Reach you only for urgent venue changes for this event.',
    sheetColumnHeader: 'Phone',
    exportRepresentation: 'raw_text_preserve_zeros',
    localizationKey: 'field.phone',
    inCompatSeven: true,
    sensitive: true,
  },
  roll_number: {
    id: 'roll_number',
    label: 'Roll number',
    shortLabel: 'Roll No',
    group: 'academic',
    dataType: 'text',
    profileSource: 'affiliation.rollNumber',
    authorisedPurposes: ['attendance', 'od_letter', 'lab_credit', 'eligibility'],
    defaultSelected: false,
    defaultPurpose: 'Verify attendance for an on-duty letter or lab credit.',
    sheetColumnHeader: 'Roll No',
    exportRepresentation: 'raw_text_preserve_zeros',
    localizationKey: 'field.roll_number',
    inCompatSeven: true,
    sensitive: false,
  },
  branch: {
    id: 'branch',
    label: 'Branch or department',
    shortLabel: 'Branch',
    group: 'academic',
    dataType: 'text',
    profileSource: 'affiliation.branch',
    authorisedPurposes: ['attendance', 'cohort_reporting'],
    defaultSelected: false,
    defaultPurpose: 'Group session attendance by department.',
    sheetColumnHeader: 'Branch',
    exportRepresentation: 'text',
    localizationKey: 'field.branch',
    inCompatSeven: true,
    sensitive: false,
  },
  year: {
    id: 'year',
    label: 'Academic year',
    shortLabel: 'Year',
    group: 'academic',
    dataType: 'text',
    profileSource: 'affiliation.year',
    authorisedPurposes: ['attendance', 'cohort_reporting'],
    defaultSelected: false,
    defaultPurpose: 'Track participation across student cohorts.',
    sheetColumnHeader: 'Year',
    exportRepresentation: 'text',
    localizationKey: 'field.year',
    inCompatSeven: false,
    sensitive: false,
  },
  college: {
    id: 'college',
    label: 'College or affiliation',
    shortLabel: 'College',
    group: 'academic',
    dataType: 'text',
    profileSource: 'affiliation.institutionName',
    authorisedPurposes: ['attendance', 'inter_college_entry'],
    defaultSelected: false,
    defaultPurpose: 'Confirm which campus you are attending from.',
    sheetColumnHeader: 'College',
    exportRepresentation: 'text',
    localizationKey: 'field.college',
    inCompatSeven: false,
    sensitive: false,
  },
  bio: {
    id: 'bio',
    label: 'Short bio',
    shortLabel: 'Bio',
    group: 'about',
    dataType: 'text',
    profileSource: 'profile.bio',
    authorisedPurposes: ['introduction', 'showcase_review'],
    defaultSelected: false,
    defaultPurpose: 'Share a brief introduction with the session host.',
    sheetColumnHeader: 'Bio',
    exportRepresentation: 'text',
    localizationKey: 'field.bio',
    inCompatSeven: true,
    sensitive: false,
  },
  'academic.department': {
    id: 'academic.department',
    label: 'Department',
    shortLabel: 'Department',
    group: 'academic',
    dataType: 'text',
    profileSource: 'affiliation.department',
    authorisedPurposes: ['attendance', 'cohort_reporting'],
    defaultSelected: false,
    defaultPurpose: 'Group event attendance by academic department.',
    sheetColumnHeader: 'Department',
    exportRepresentation: 'text',
    localizationKey: 'field.academic.department',
    inCompatSeven: false,
    sensitive: false,
  },
  'academic.programme': {
    id: 'academic.programme',
    label: 'Programme / specialisation',
    shortLabel: 'Programme',
    group: 'academic',
    dataType: 'text',
    profileSource: 'affiliation.programme',
    authorisedPurposes: ['attendance', 'cohort_reporting', 'eligibility'],
    defaultSelected: false,
    defaultPurpose: 'Verify degree and specialisation for this session.',
    sheetColumnHeader: 'Programme',
    exportRepresentation: 'text',
    localizationKey: 'field.academic.programme',
    inCompatSeven: false,
    sensitive: false,
  },
  'academic.classLabel': {
    id: 'academic.classLabel',
    label: 'Class label',
    shortLabel: 'Class',
    group: 'academic',
    dataType: 'text',
    profileSource: 'affiliation.classLabel',
    authorisedPurposes: ['attendance', 'od_letter'],
    defaultSelected: false,
    defaultPurpose: 'Record your class summary (for example CSE 2B) for coordination.',
    sheetColumnHeader: 'Class Label',
    exportRepresentation: 'text',
    localizationKey: 'field.academic.classLabel',
    inCompatSeven: false,
    sensitive: false,
  },
  'academic.section': {
    id: 'academic.section',
    label: 'Section',
    shortLabel: 'Section',
    group: 'academic',
    dataType: 'text',
    profileSource: 'affiliation.section',
    authorisedPurposes: ['attendance', 'od_letter', 'lab_credit'],
    defaultSelected: false,
    defaultPurpose: 'Verify your section for attendance or on-duty reporting.',
    sheetColumnHeader: 'Section',
    exportRepresentation: 'text',
    localizationKey: 'field.academic.section',
    inCompatSeven: false,
    sensitive: false,
  },
  'academic.year': {
    id: 'academic.year',
    label: 'Study year',
    shortLabel: 'Study Year',
    group: 'academic',
    dataType: 'text',
    profileSource: 'affiliation.year',
    authorisedPurposes: ['attendance', 'cohort_reporting'],
    defaultSelected: false,
    defaultPurpose: 'Record your current year of study.',
    sheetColumnHeader: 'Study Year',
    exportRepresentation: 'text',
    localizationKey: 'field.academic.year',
    inCompatSeven: false,
    sensitive: false,
  },
  'academic.semester': {
    id: 'academic.semester',
    label: 'Semester',
    shortLabel: 'Semester',
    group: 'academic',
    dataType: 'text',
    profileSource: 'affiliation.semester',
    authorisedPurposes: ['attendance', 'od_letter'],
    defaultSelected: false,
    defaultPurpose: 'Record your current semester for academic attendance.',
    sheetColumnHeader: 'Semester',
    exportRepresentation: 'text',
    localizationKey: 'field.academic.semester',
    inCompatSeven: false,
    sensitive: false,
  },
  'academic.batch': {
    id: 'academic.batch',
    label: 'Batch',
    shortLabel: 'Batch',
    group: 'academic',
    dataType: 'text',
    profileSource: 'affiliation.batch',
    authorisedPurposes: ['cohort_reporting'],
    defaultSelected: false,
    defaultPurpose: 'Identify your cohort batch label.',
    sheetColumnHeader: 'Batch',
    exportRepresentation: 'text',
    localizationKey: 'field.academic.batch',
    inCompatSeven: false,
    sensitive: false,
  },
  'academic.labGroup': {
    id: 'academic.labGroup',
    label: 'Lab batch / tutorial group',
    shortLabel: 'Lab Group',
    group: 'academic',
    dataType: 'text',
    profileSource: 'affiliation.labGroup',
    authorisedPurposes: ['lab_credit'],
    defaultSelected: false,
    defaultPurpose: 'Assign you to the correct practical lab batch.',
    sheetColumnHeader: 'Lab Group',
    exportRepresentation: 'text',
    localizationKey: 'field.academic.labGroup',
    inCompatSeven: false,
    sensitive: false,
  },
  'professional.github': {
    id: 'professional.github',
    label: 'GitHub profile',
    shortLabel: 'GitHub',
    group: 'professional',
    dataType: 'url',
    profileSource: 'profile.professional.github',
    authorisedPurposes: ['project_review', 'showcase_review'],
    defaultSelected: false,
    defaultPurpose: 'Share your GitHub profile URL with reviewers for project evaluation.',
    sheetColumnHeader: 'GitHub',
    exportRepresentation: 'url_https',
    localizationKey: 'field.professional.github',
    inCompatSeven: false,
    sensitive: true,
  },
  'professional.linkedin': {
    id: 'professional.linkedin',
    label: 'LinkedIn profile',
    shortLabel: 'LinkedIn',
    group: 'professional',
    dataType: 'url',
    profileSource: 'profile.professional.linkedin',
    authorisedPurposes: ['project_review', 'mentoring_opt_in'],
    defaultSelected: false,
    defaultPurpose: 'Share your LinkedIn profile URL only when you opt in.',
    sheetColumnHeader: 'LinkedIn',
    exportRepresentation: 'url_https',
    localizationKey: 'field.professional.linkedin',
    inCompatSeven: false,
    sensitive: true,
  },
  'professional.portfolio': {
    id: 'professional.portfolio',
    label: 'Portfolio website',
    shortLabel: 'Portfolio',
    group: 'professional',
    dataType: 'url',
    profileSource: 'profile.professional.portfolio',
    authorisedPurposes: ['project_review', 'showcase_review'],
    defaultSelected: false,
    defaultPurpose: 'Share your portfolio link for project review.',
    sheetColumnHeader: 'Portfolio',
    exportRepresentation: 'url_https',
    localizationKey: 'field.professional.portfolio',
    inCompatSeven: false,
    sensitive: true,
  },
};

export const SHARING_PRESETS = ['name_only', 'name_and_email', 'academic', 'custom'] as const;
export type SharingPreset = (typeof SHARING_PRESETS)[number];

export const SHARING_PRESET_FIELDS: Record<Exclude<SharingPreset, 'custom'>, readonly DisclosableFieldId[]> = {
  name_only: ['name'],
  name_and_email: ['name', 'email'],
  academic: ['name', 'college', 'roll_number', 'branch', 'year'],
};

export const SHARING_PRESET_LABELS: Record<SharingPreset, string> = {
  name_only: 'Name only',
  name_and_email: 'Name and email',
  academic: 'Academic details',
  custom: 'Custom',
};

export const NOTICE_VERSION = '2026-12-v2';

export const YEAR_OPTIONS = [
  'First year',
  'Second year',
  'Third year',
  'Fourth year',
  'Fifth year',
  'Postgraduate',
  'PhD / Research',
  'Alumnus',
  'Faculty / Staff',
  'Visitor',
] as const;

export function isDisclosableFieldId(value: string): value is DisclosableFieldId {
  return (DISCLOSABLE_FIELD_IDS as readonly string[]).includes(value);
}

/**
 * Plain-language disclosure sentence shown at the point of decision (Section 13).
 */
export function buildPlainDisclosureNotice(params: {
  clubName: string;
  eventTitle: string;
  requiredFields: readonly DisclosableFieldId[];
  optionalFields: readonly DisclosableFieldId[];
  destinationType: 'google_sheets' | 'kwik_only' | 'csv_only';
  retentionDateLabel?: string;
}): string {
  const reqLabels = params.requiredFields.map((f) => FIELD_CATALOGUE[f].shortLabel.toLowerCase());
  const optLabels = params.optionalFields.map((f) => FIELD_CATALOGUE[f].shortLabel.toLowerCase());
  const reqPart =
    reqLabels.length > 0
      ? `${params.clubName} needs your ${joinList(reqLabels)} to record attendance for ${params.eventTitle}.`
      : `${params.clubName} is checking you in for ${params.eventTitle}.`;
  const optPart =
    optLabels.length > 0 ? ` You can optionally share your ${joinList(optLabels)}.` : '';
  const destPart =
    params.destinationType === 'google_sheets'
      ? ' The club saves approved details in its restricted Google Sheet.'
      : params.destinationType === 'csv_only'
        ? ' The club stores approved details in kwik and may download an authorised CSV report.'
        : ' Details stay inside kwik only — no external spreadsheet is connected.';
  const retPart = params.retentionDateLabel
    ? ` Planned retention ends ${params.retentionDateLabel}.`
    : '';
  return `${reqPart}${optPart}${destPart}${retPart} You can request a correction from your receipt.`;
}

function joinList(items: string[]): string {
  if (items.length === 0) return '';
  if (items.length === 1) return items[0] ?? '';
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`;
}
