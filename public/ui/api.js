// Talking to the server. Every request the page makes goes through api().
import { APP_STOPPED } from '../shared/messages.js';

let answered = () => {};
/** `fn` runs each time the server answers, whatever the answer. app.js uses it to take "isn't running" off the screen. */
export const whenTheAppAnswers = (fn) => { answered = fn; };

/**
 * api('GET', '/notes?q=你')  or  api('POST', '/notes', { hanzi: '你好' })  or, to send a file as it is, api('POST', '/backup', file)
 * Resolves with the JSON the server sent. If the server refuses (any 4xx/5xx status) it throws an
 * Error whose message is the server's explanation and whose .status is the HTTP status, so a
 * caller can react to one case (e.status === 409) and let the rest reach the message on screen.
 * If there is no answer at all, the app is not running: the Error then says so and how to open it again,
 * and its .stopped is true. (The browser's own words for this are "Failed to fetch" or "Load failed".)
 */
export async function api(method, path, body) {
  // The header marks the request as coming from one of the app's own pages. A link clicked in a
  // mail, or a page of another website, cannot add it, and the server refuses to spend AI credits
  // on a request without it (onlyFromThePage in server.js).
  const options = { method, headers: { 'x-mandarinmaxxing': 'page' } };
  if (body instanceof Blob) options.body = body; // a file you chose is a Blob
  else if (body) {
    options.headers['content-type'] = 'application/json';
    options.body = JSON.stringify(body);
  }
  const res = await fetch('/api' + path, options).catch(() => {
    throw Object.assign(new Error(APP_STOPPED), { stopped: true });
  });
  answered();
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = new Error(data.error || 'Request failed');
    error.status = res.status;
    error.data = data;
    throw error;
  }
  return data;
}

/**
 * The same as api('GET', path), except that "404 not found" resolves with null instead of throwing.
 * For asking about something that may have been deleted meanwhile, where "gone" is an ordinary
 * answer. Every other failure (the server stopped, a bug) is still thrown.
 */
export async function apiOrNull(path) {
  try {
    return await api('GET', path);
  } catch (e) {
    if (e.status === 404) return null;
    throw e;
  }
}
