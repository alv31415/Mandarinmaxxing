// One way to say "this request cannot be done, and here is the HTTP status that explains why".
// server.js turns any error carrying a `status` into a JSON reply with that status and message;
// an error without one is treated as a bug in the app and reported as a 500.
//   400 the request is wrong      404 no such thing      409 it clashes with what is already stored

/** httpError(409, 'That card already exists.', { noteId: 3 }) */
export function httpError(status, message, extra = {}) {
  return Object.assign(new Error(message), { status, ...extra });
}
