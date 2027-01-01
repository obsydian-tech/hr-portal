import type { HrAnsweredBy } from '../../core/hr-questions.service';
/** NH-466 the words of HR's two pages, in one place (W-1 to W-13 of the spec, and the drawn ones). */
export const Q = {
  title: 'Questions', wrong: 'Something went wrong', again: 'Try again', everyone: 'Everyone in HR', nobody: 'Nobody yet', noTopic: 'No topic', anyone: 'Anyone in HR', allTopics: 'All topics',
  lastMessage: 'Last message', closed: 'Closed', limited: 'Limited', none: 'No questions here', cut: 'Only the first 300 questions were searched. Choose a topic to narrow it down.',
  everyoneSees: 'Everyone in HR can see this', sees: (n: string) => `${n} can see this`, only: (n: string) => `Only ${n} can see this`,
  replyTo: (n: string) => (n ? `Reply to ${n}` : 'Reply'), ask: (n: string) => (n ? `Ask ${n} something` : 'Ask something'), yourReply: 'Your reply', hr: 'HR', askedAlone: 'Asked', yourQuestion: 'Your question', send: 'Send', cancel: 'Cancel', yourNote: 'Your note', save: 'Save', notes: 'Notes only HR sees', addNote: 'Add a note only HR sees',
  close: 'Close this question', closeAsk: 'Close this question?', opensAgain: (n: string) => `${n || 'They'} can write back to open it again.`, isClosed: 'This question is closed', wasNotSent: 'Your message was not sent.',
  answeredBy: 'Answered by', choose: 'Choose who answers', canRead: 'They can read this question and reply to it.', replySent: 'Reply sent', questionSent: 'Question sent',
  noList: (n: string) => `${n} does not have a list of questions. Send them the link.`, copy: 'Copy the link', copied: 'Copied',
  limit: 'Limit who can see it', onlyThese: 'Only these people', already: 'Others may have read it already.', notYou: 'You will not be able to open it any more.',
  back: (n: number) => (n === 1 ? '1 question came back to the list' : `${n} questions came back to the list`),
  backFrom: (name: string, day: string, n: number) => `${name} was answering ${n === 1 ? 'it' : 'them'} and ${day ? `left on ${day}` : 'has left'}. Choose who answers ${n === 1 ? 'it' : 'them'} now.`,
  late: (n: number) => (n === 1 ? 'Late by 1 day' : `Late by ${n} days`), today: 'Today', aPerson: 'A person', who: 'Who answers?', topic: 'Topic',
  notSaved: 'This could not be saved. Your changes are still here. Try again.',
};
/** The first name; empty when there is no name (none, or only spaces). */
export const firstOf = (name: string | null | undefined): string => name?.trim().split(/\s+/)[0] ?? '';
export const byWords = (a: Pick<HrAnsweredBy, 'kind' | 'name'>): string => (a.kind === 'hr' ? Q.everyone : a.kind === 'nobody' ? Q.nobody : a.kind === 'limited' ? Q.limited : a.name ?? Q.nobody);
export const joined = (names: string[]): string => (names.length < 2 ? names[0] ?? '' : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);
