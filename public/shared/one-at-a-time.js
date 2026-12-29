// "One at a time": a guard against the double press.
//
// The problem it solves: you press a button, the page asks the server, and before the answer is
// back you press again (or hold Enter). Without a guard the work would start a second time: a card
// saved twice, an answer counted twice, two answers taken back.
//
//   const saving = oneAtATime();
//   const save = () => saving.run(async () => { await api('POST', '/notes', values); });
//
// run(work) starts `work` and resolves with what it returns. While it is going, further calls of
// run() do nothing and resolve with undefined. The guard is lifted however `work` ends, also when
// it fails (the failure is passed on to the caller), so a button can never be left dead.
// `busy` says whether something is going, for code that only needs to know.
//
// Not to be confused with latestOnly() (latest-only.js): that one lets every job start and drops
// the answers of the outdated ones; this one does not let a second job start.
export function oneAtATime() {
  let busy = false;
  return {
    get busy() { return busy; },
    async run(work) {
      if (busy) return undefined;
      busy = true;
      try { return await work(); } finally { busy = false; }
    },
  };
}
