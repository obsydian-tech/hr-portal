import type { IconName, Status } from '../../ds';
import type { Check, DocumentType } from '../../core/employees/employee-detail';

/** How a document looks in a list on a person's record: its icon, and Batsi's check as a lozenge. */
export const DOC_ICON: Record<DocumentType, IconName> = { NATIONAL_ID: 'id-card', BANK_CONFIRMATION: 'landmark', MATRIC_CERTIFICATE: 'graduation-cap', TERTIARY_QUALIFICATION: 'graduation-cap' };
export const CHECK_LOZENGE: Record<Check, { status: Status; icon: IconName }> = {
  READING: { status: 'neutral', icon: 'clock' },
  MATCHES: { status: 'success', icon: 'shield-check' },
  NEEDS_A_LOOK: { status: 'warning', icon: 'triangle-alert' },
  DOESNT_MATCH: { status: 'warning', icon: 'triangle-alert' },
};
