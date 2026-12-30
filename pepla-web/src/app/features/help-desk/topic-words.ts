import type { Kind, Problem } from '../../core/help-desk-settings.service';
/** NH-469 practice build: the words of the Topics pages, in one place. */
export const W = {
  everyone: 'Everyone in HR', aPerson: 'A person', search: 'Search for a person',
  required: 'This is required', tooLong: 'This is too long',
  failed: 'This could not be saved. Your changes are still here. Try again.', changed: 'Someone else changed this. Here is the latest.',
  noSignIn: 'Has not signed in yet', topicTaken: 'Another topic already has this name.', groupTaken: 'Another group already has this name.', inUse: 'A topic still uses this group.',
  groups: 'Groups', addGroup: 'Add a group', inGroup: 'People in this group', addPerson: 'Add a person',
};
export const KINDS: { value: Kind; label: string }[] = [
  { value: 'text', label: 'Words' }, { value: 'date', label: 'Date' }, { value: 'yes_no', label: 'Yes or no' }, { value: 'long_text', label: 'Long answer' }, { value: 'number', label: 'Number' }, { value: 'choice', label: 'A choice' },
];
export const at = (problems: Problem[], place: string, code: string) => problems.some((p) => p.path.startsWith(place) && p.code === code);
export const same = (a: string, b: string) => a.toLowerCase().replace(/\s+/g, '') === b.toLowerCase().replace(/\s+/g, '');
/** The message is on the screen, wherever the person was in the page. */
export const show = () => setTimeout(() => document.querySelector('[data-note]')?.scrollIntoView({ block: 'center' }));
