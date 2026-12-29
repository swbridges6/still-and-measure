/* How finely to draw, judged from how long frames take. Returns the detail to use, or 0 to give up and play the film.
   Some devices hold every page to 30 frames a second (low power mode, embedded pages). Drawing less does not make those
   any faster, so when a cut brings nothing back it is undone and the slower rhythm accepted. */
const LEAST = 0.27, CLEAR = 0.42, SMOOTH = 21, STEADY = 38;
export function pacer(start) {
  let scale = start, goal = SMOOTH, ceil = 1, cut = null, good = 0, wait = 3, slow = 0;
  return (ms) => {
    if (ms > 260) return 0;
    if (cut) {
      const before = cut; cut = null;
      if (ms > before.ms * 0.9 && ms <= STEADY && goal < STEADY) { goal = STEADY; ceil = 1; good = 0; return (scale = before.scale); }
    }
    if (ms <= goal) {
      if (++good >= wait && ceil < 1) { ceil = Math.min(1, ceil * 1.16); good = 0; wait = Math.min(60, wait * 2); }
      if (scale * 1.12 <= ceil) scale *= 1.12;
      return scale;
    }
    good = 0;
    /* below this the stream turns to mush: better clear at 30 a second than smeared at 60 */
    if (scale <= CLEAR && goal < STEADY) { goal = STEADY; if (ms <= goal) return scale; }
    if (scale <= LEAST) return ms > 110 && ++slow > 1 ? 0 : scale;
    cut = { ms, scale }; ceil = Math.min(ceil, scale * 0.97);
    return (scale = Math.max(goal < STEADY ? Math.min(CLEAR, scale) : LEAST, scale * Math.max(0.6, Math.sqrt(goal * 0.8 / ms))));
  };
}
