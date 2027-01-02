// Reading key presses. Pure functions, so the tests can run them without a browser.

/**
 * Is this key press an Enter that means "go" (save, submit, add)?
 *
 * Not every Enter does. A Chinese keyboard shows candidate characters while you type ("composing"),
 * and Enter is how you confirm them: that Enter belongs to the keyboard, not to the form.
 * Browsers mark it in two ways, and both must be checked:
 *   - isComposing is true (Chrome, Firefox);
 *   - keyCode is 229, the code for "handled by the input method". Safari sends the confirming
 *     Enter with isComposing already false, so this is the only sign there.
 * A held key (repeat) is refused too, so holding Enter cannot act twice.
 */
export function isSubmitEnter(e) {
  return e.key === 'Enter' && !e.repeat && !composing(e);
}

/**
 * The key that was pressed, for a shortcut: a letter is given in small letters. With Caps Lock on, the "u" key
 * arrives as "U", and the shortcut is the key, not the letter it would type. Other keys ("Enter", "ArrowUp",
 * " ") are given as they are.
 */
export function keyOf(e) {
  return e.key.length === 1 ? e.key.toLowerCase() : e.key;
}

/**
 * Does this key press belong to the Chinese keyboard, which is showing its candidates? Then it is
 * not for the app: Enter confirms the characters, Escape cancels them.
 */
export function composing(e) {
  return Boolean(e.isComposing) || e.keyCode === 229;
}
