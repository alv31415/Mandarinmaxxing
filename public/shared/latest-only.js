// "Latest wins": a guard for work that takes time, such as waiting for the server.
//
// The problem it solves: you click A, then quickly click B. Both ask the server. If A's answer
// happens to arrive after B's, A would be drawn over B, and the page would show the wrong thing.
//
// Call begin() when a job starts; it returns a function that says whether that job is still the
// newest one. After waiting, a job checks it and quietly stops if something newer has started.
//
//   const begin = latestOnly();
//   async function show(id) {
//     const stillLatest = begin();
//     const data = await api('GET', '/thing/' + id);
//     if (!stillLatest()) return;   // a newer show() is in charge now
//     draw(data);
//   }
export function latestOnly() {
  let newest = 0;
  return () => {
    const mine = ++newest;
    return () => mine === newest;
  };
}
