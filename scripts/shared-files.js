// The files Mandarinmaxxing and Spanishmaxxing have in common, in two lists.
//
// The two apps are kept in step by hand: there is no shared package, by choice, so each app stays
// one folder you can read from top to bottom. The price is a rule: a fix in a file from these
// lists goes into the other app too. `npm run compare` (scripts/compare-sibling.js) reads these
// lists and shows where the two apps stand.
//
// This file is the same, letter for letter, in both apps. So it only names files that exist in
// both, under the same path. A file that one app alone has (lib/tones.js in Mandarinmaxxing,
// lib/practice.js in Spanishmaxxing) is not listed.
// When a file is added to both apps, add it to one of the lists: the comparison says so when a
// file both apps have is in neither.

/**
 * Files that should be the same in both apps, apart from the app's name, the language's name and
 * the port numbers. The comparison prints every other line that differs: it should print very little.
 */
export const NEARLY_IDENTICAL = [
  'lib/deck-copies.js',
  'lib/errors.js',
  'lib/fsrs.js',
  'lib/link.js',
  'lib/opinions.js',
  'lib/tags.js',
  'lib/throwaway.js',
  'public/shared/align.js',
  'public/shared/feedback.js',
  'public/shared/kept-translations.js',
  'public/shared/keys.js',
  'public/shared/latest-only.js',
  'public/shared/messages.js',
  'public/shared/one-at-a-time.js',
  'public/shared/tidy.js',
  'public/shared/tree-depth.js',
  'public/shared/tree-roles.js',
  'public/shared/when.js',
  'public/theme.js',
  'public/ui/api.js',
  'public/ui/backup.js',
  'public/ui/card-editor.js',
  'public/ui/dom.js',
  'public/ui/hints.js',
  'public/ui/look.js',
  'public/ui/opinion.js',
  'public/ui/side-menu.js',
  'public/ui/tags.js',
  'public/ui/tree.js',
  'public/views/add.js',
  'scripts/browser.js',
  'scripts/check-pages.js',
  'scripts/compare-sibling.js',
  'scripts/download.js',
  'scripts/libraries.js',
  'scripts/shared-files.js',
];

/**
 * Files that do the same job in both apps but are written for each language, so most of their
 * lines differ. Counting the lines that differ says nothing here. The comparison lists the ones
 * that changed in either app since the last comparison, so that somebody reads those changes
 * and decides whether the other app needs them.
 */
export const SAME_DESIGN = [
  'install.sh',
  'lib/ai.js',
  'lib/backup.js',
  'lib/breakdown.js',
  'lib/cardfile.js',
  'lib/csv.js',
  'lib/db.js',
  'lib/dictionary.js',
  'lib/examples.js',
  'lib/grammar.js',
  'lib/lookup.js',
  'lib/notes.js',
  'lib/prompts.js',
  'lib/scheduler.js',
  'lib/similar.js',
  'lib/starter.js',
  'lib/stats.js',
  'lib/suggest.js',
  'lib/texts.js',
  'lib/list-sources.js',
  'lib/list-updates.js',
  'lib/wordlists.js',
  'package.json',
  'public/app.js',
  'public/index.html',
  'public/shared/draft.js',
  'public/shared/limits.js',
  'public/shared/review-logic.js',
  'public/shared/text-of.js',
  'public/shared/text-split.js',
  'public/style.css',
  'public/ui/card-file.js',
  'public/ui/card-form.js',
  'public/ui/common.js',
  'public/ui/compare.js',
  'public/ui/examples.js',
  'public/ui/grammar.js',
  'public/ui/list-link.js',
  'public/ui/panel.js',
  'public/ui/speak.js',
  'public/ui/wordlists.js',
  'public/views/cards.js',
  'public/views/check.js',
  'public/views/discover.js',
  'public/views/help.js',
  'public/views/note.js',
  'public/views/review.js',
  'public/views/settings.js',
  'public/views/stats.js',
  'public/views/text.js',
  'public/views/texts.js',
  'scripts/launch.js',
  'scripts/record-demo.js',
  'scripts/sandbox.js',
  'scripts/setup.js',
  'server.js',
  'start.command',
];
