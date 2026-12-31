/** NH-470 practice build: the words of the three pages, in one place (W-1 to W-14: spec section 12). */
export const D = {
  wrong: 'Something went wrong', again: 'Try again', required: 'This is required', tooLong: 'This is too long',
  failed: 'This could not be saved. Your changes are still here. Try again.', changed: 'Someone else changed this. Here is the latest.', noSignIn: 'Has not signed in yet',
  oneDay: 'Choose at least one day.', braces: 'Use only {days} and {date} in brackets.', bracesHint: '{days} and {date} are filled in for each question.', keepHint: 'Nothing is deleted yet. We keep your choice for when this starts.',
  noStandIn: 'Nobody is standing in.', standInHint: 'They can read questions that come in between these dates. Hand over questions that are already waiting before you go.',
  two: 'Choose two different people.', dates: 'Check the dates.', overlap: 'Someone already stands in on some of these days.',
  back: 'Your reply time, emails, words and how long questions are kept go back to how they started.',
  check: 'Check these two people. Employees may tell them private things.', privateChanged: 'The two people for private matters have changed. Check and confirm them.',
  outside: 'One of them must be outside HR.', needTwo: 'Name two people while the help desk is open.', gone: (n: string) => `${n} can no longer be one of the two. Choose someone else.`,
  phone: 'Use numbers and spaces only, like 081 234 5678.', seen: 'Employees see their name, job, phone and email.', noEmail: 'No email address',
};
export const DAYS: [string, string][] = [['MON', 'Monday'], ['TUE', 'Tuesday'], ['WED', 'Wednesday'], ['THU', 'Thursday'], ['FRI', 'Friday'], ['SAT', 'Saturday'], ['SUN', 'Sunday']];
export const todayZa = () => new Date(Date.now() + 2 * 3600_000).toISOString().slice(0, 10);
