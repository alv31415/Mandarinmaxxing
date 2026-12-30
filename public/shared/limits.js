// The two limits on adding many cards from a file. They live here, inside public/, because both the
// page (which checks a file before reading it) and the server (lib/cardfile.js) need the same numbers.

/** Above this many new cards the page asks once more before adding them. */
export const ASK_ABOVE = 20000;

/**
 * A larger file is refused, in bytes. This is a fuse and nothing more: it keeps a file that is not a
 * word list at all (a video dragged in by mistake) from being read into memory. 20 MB is about
 * 600,000 words. If you really have a larger list, raise this number.
 */
export const MAX_FILE = 20 * 1024 * 1024;
