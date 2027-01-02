// Waiting for a time of day. A pure function apart from the timer, so the tests can run it without a browser.

/**
 * The earliest of `times` that is still to come, or Infinity when none is. A time that is missing (null) or
 * already past is left out: waiting for a moment that has passed would act at once, and then again and again.
 */
export function soonest(times, now = Date.now()) {
  return Math.min(Infinity, ...times.filter((t) => t > now));
}

/**
 * Calls `work` once, when the clock reaches `at` (a time in milliseconds, as Date.now() gives it).
 *
 * The clock is looked at every 20 seconds, and the wait is not set in one go with setTimeout(work, at - now).
 * A timer counts the time the computer is awake: after a night with the lid closed it would still have hours
 * to go, while the clock says the moment has long passed.
 *
 *   alive  a function asked at every look: once it answers false (the page was left), the waiting ends
 * Returns a function that ends the waiting.
 */
export function whenClockReaches(at, alive, work, { every = 20_000, now = Date.now } = {}) {
  const timer = setInterval(() => {
    if (!alive()) { clearInterval(timer); return; }
    if (now() < at) return;
    clearInterval(timer);
    work();
  }, every);
  return () => clearInterval(timer);
}
