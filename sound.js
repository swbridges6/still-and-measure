/* background music: off until asked for, one quiet piece that breathes and begins again */
const button = document.querySelector('.sound button');
const word = button.querySelector('b'), credit = document.querySelector('.credit');
let track = null, on = false, raf = 0;

const show = () => { button.setAttribute('aria-pressed', on); word.textContent = on ? 'on' : 'off'; credit.hidden = !on; };
const fade = (to, secs, then) => {
  cancelAnimationFrame(raf);
  const from = track.volume, t0 = performance.now();
  const step = (now) => {
    const k = Math.min(1, Math.max(0, (now - t0) / 1000 / secs));
    track.volume = Math.min(1, Math.max(0, from + (to - from) * k));
    if (k < 1) raf = requestAnimationFrame(step); else if (then) then();
  };
  raf = requestAnimationFrame(step);
};
const play = () => track.play().then(() => { if (on) fade(1, 1.6); }).catch((e) => { if (e.name !== 'AbortError') { on = false; show(); } });

button.addEventListener('click', () => {
  if (!track) { track = new Audio('./assets/avec-soin.mp3'); track.loop = true; track.volume = 0; }
  on = !on; show();
  if (on) play(); else fade(0, 0.7, () => track.pause());
});
/* never play from a tab nobody is looking at */
document.addEventListener('visibilitychange', () => {
  if (!on) return;
  if (document.hidden) { cancelAnimationFrame(raf); track.pause(); track.volume = 0; } else play();
});
