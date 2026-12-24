// Where feedback goes. The app itself never sends anything: these are ordinary links that open
// GitHub (or a form) in the browser, where you write and send the message yourself.
//
// If you fork this app, change REPO to your own repository, so that reports about your version
// reach you and not the original project.
export const REPO = 'https://github.com/alv31415/Mandarinmaxxing';
/** A form for people without a GitHub account. '' means there is none, and the Help page shows no link to it. */
export const FEEDBACK_FORM = 'https://forms.gle/xEZEFmLiTAadQX6r9';

const QUESTIONS = {
  bug: ['**What happened?**', '**What did you expect instead?**', '**How to make it happen again** (which page, what you clicked or typed)'],
  idea: ['**What would you like the app to do?**', '**What are you trying to achieve when you would use it?**'],
};

/**
 * The address that opens a new GitHub issue with the questions already written in it.
 *   kind   'bug' | 'idea'
 *   about  { version, node, platform, browser }: which version of what the problem was seen on.
 *          It is added to bug reports only, where it saves asking for it. You can read and delete
 *          it before sending; nothing about your cards is ever included.
 */
export function issueUrl(kind, about = {}) {
  const questions = QUESTIONS[kind] ?? QUESTIONS.idea;
  const versions = [
    about.version && `Mandarinmaxxing ${about.version}`, about.node && `Node.js ${about.node}`,
    about.platform, about.browser && `browser: ${String(about.browser).slice(0, 160)}`,
  ].filter(Boolean).join(' · ');
  const body = questions.join('\n\n\n\n') + '\n\n' + (kind === 'bug' && versions ? `\n---\n${versions}\n` : '');
  return `${REPO}/issues/new?` + new URLSearchParams({ title: kind === 'bug' ? 'Problem: ' : 'Idea: ', body });
}
