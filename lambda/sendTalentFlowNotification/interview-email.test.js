/**
 * NH-287 (N-3): the interview email sender refuses candidate templates in REAL mode. Fakes only: nothing here calls AWS or Postmark.
 */
'use strict';

const { sendInterviewEmail } = require('./interview-email');

const SAVED = { ...process.env };
const ROBOT = 'robot@blackhole.postmarkapp.com';

function message(template) {
  return {
    email_id: `cand1#1#${template}#abc`, template, recipientEmail: 'person@example.test', subject: 'Subject', text: 't', html: '<p>t</p>',
    ...(['E3', 'E4C', 'E5C'].includes(template) ? { reply_to: 'booker@example.test' } : {}),
    attachment: { name: 'i.ics', content_base64: 'QQ==', content_type: 'text/calendar' },
  };
}

function deps() {
  const db = { send: jest.fn().mockResolvedValue({}) };
  const client = { sendEmail: jest.fn().mockResolvedValue({ MessageID: 'm1' }) };
  return { db, client, d: { db: () => db, postmark: () => client, from: '"Sunbird Bakery" <sender@example.test>' } };
}

beforeEach(() => {
  process.env.INTERVIEW_TEST_EMAIL = ROBOT;
  process.env.NOTIFICATIONS_TABLE_NAME = 'notifications';
  process.env.POSTMARK_SENDER_EMAIL = 'sender@example.test';
  jest.spyOn(console, 'info').mockImplementation(() => {});
});
afterEach(() => { process.env = { ...SAVED }; jest.restoreAllMocks(); });

describe('REAL mode', () => {
  beforeEach(() => { process.env.INTERVIEW_EMAIL_MODE = 'REAL'; });

  test.each(['E3', 'E4C', 'E5C'])('%s sends nothing, claims nothing and does not throw', async (t) => {
    const { db, client, d } = deps();
    await expect(sendInterviewEmail(message(t), 'ten1', d)).resolves.toBeUndefined();
    expect(client.sendEmail).not.toHaveBeenCalled();
    expect(db.send).not.toHaveBeenCalled();
    expect(JSON.parse(console.info.mock.calls[0][0])).toEqual({ outcome: 'CANDIDATE_REFUSED', email_id: `cand1#1#${t}#abc`, template: t });
  });

  test('a panel email still goes to the person', async () => {
    const { client, d } = deps();
    await sendInterviewEmail(message('E1'), 'ten1', d);
    expect(client.sendEmail).toHaveBeenCalledTimes(1);
    expect(client.sendEmail.mock.calls[0][0].To).toBe('person@example.test');
  });
});

describe('TEST_ADDRESS mode', () => {
  test('a candidate email still goes to the test address', async () => {
    process.env.INTERVIEW_EMAIL_MODE = 'TEST_ADDRESS';
    const { client, d } = deps();
    await sendInterviewEmail(message('E3'), 'ten1', d);
    expect(client.sendEmail).toHaveBeenCalledTimes(1);
    expect(client.sendEmail.mock.calls[0][0].To).toBe(ROBOT);
  });
});
