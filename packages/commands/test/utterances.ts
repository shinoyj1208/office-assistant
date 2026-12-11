// Regression suite of sample utterances with expected intents (Section 15).
// `expect` is a partial match against the parsed intent; `when` checks are done separately.
export const NOW = new Date('2026-12-11T10:00:00Z'); // Friday
export const TZ = 'UTC';

export const SAMPLES: { say: string; expect: Record<string, unknown> | null | 'incomplete' }[] = [
  { say: 'Remind me to send the report at 4 PM.', expect: { name: 'create_reminder', title: 'Send the report' } },
  { say: 'remind me at 3pm to call Sam', expect: { name: 'create_reminder', title: 'Call Sam' } },
  { say: 'Remind me tomorrow to book the meeting room', expect: { name: 'create_reminder', title: 'Book the meeting room' } },
  { say: 'remind me in 20 minutes to stretch', expect: { name: 'create_reminder', title: 'Stretch' } },
  { say: 'Remind me to water the plants', expect: 'incomplete' },
  { say: 'Open Teams.', expect: { name: 'open_app', appName: 'Teams' } },
  { say: 'launch the calculator app', expect: { name: 'open_app', appName: 'calculator' } },
  { say: 'Open the company intranet.', expect: { name: 'open_url', url: 'https://intranet.example.com' } },
  { say: 'open github dot com', expect: { name: 'open_url', url: 'https://github.com' } },
  { say: 'go to bbc.co.uk/news', expect: { name: 'open_url', url: 'https://bbc.co.uk/news' } },
  { say: 'Summarize my unread mail.', expect: { name: 'summarize_mail', filter: 'unread' } },
  { say: 'Do I have any new emails?', expect: { name: 'list_unread_mail' } },
  { say: 'read my 3 latest unread messages', expect: { name: 'list_unread_mail', limit: 3 } },
  { say: 'find emails from Priya', expect: { name: 'search_mail', query: 'Priya' } },
  {
    say: 'Draft a reply to the last email from Priya saying I will review it tomorrow.',
    expect: { name: 'draft_reply', from: 'Priya', body: 'I will review it tomorrow.' },
  },
  { say: 'send an email to Sam saying hello', expect: { name: 'send_mail', to: 'Sam' } },
  { say: 'Search the web for quarterly planning templates', expect: { name: 'web_search', query: 'quarterly planning templates', engine: 'bing' } },
  { say: 'google best standing desks', expect: { name: 'web_search', query: 'best standing desks', engine: 'google' } },
  { say: 'Add buy printer paper to my to-do list', expect: { name: 'create_todo', title: 'Buy printer paper' } },
  { say: 'create a task to update the budget sheet on Monday', expect: { name: 'create_todo', title: 'Update the budget sheet' } },
  { say: "What's on my to-do list?", expect: { name: 'list_todos' } },
  { say: 'show me my tasks for today', expect: { name: 'list_todos' } },
  { say: 'mark buy printer paper as done', expect: { name: 'complete_todo', title: 'buy printer paper' } },
  { say: 'What is the capital of France?', expect: null },
];
