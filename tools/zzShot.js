import '../src/main.js';
const what = new URLSearchParams(location.search).get('show');
const tick = () => new Promise((r) => setTimeout(r, 16));
async function until(p, n = 600) { for (let i = 0; i < n; i++) { if (p()) return; await tick(); } }
const tap = (sel, t) => [...document.querySelectorAll(sel)].find((c) => c.textContent.includes(t))
  ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
(async () => {
  const game = window.__game;
  await until(() => document.querySelectorAll('.device-card').length === 2);
  tap('.device-card', 'Mobile');
  await until(() => document.querySelectorAll('.controls-card').length === 2);
  if (what === 'menu') { await tick(); window.__flowDone = true; return; }
  tap('.controls-card', what === 'keyboard' ? 'Keyboard' : 'Joystick');
  await until(() => document.querySelectorAll('.mode-card').length > 0);
  tap('.mode-card', 'Start racing');
  await until(() => !!document.querySelector('.name-input'));
  const input = document.querySelector('.name-input'); input.value = 'Shot';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await until(() => document.querySelectorAll('.event-card').length > 0); tap('.event-card', 'Single race');
  await until(() => document.querySelectorAll('.driver-card').length > 0);
  document.querySelector('.driver-card').dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await until(() => document.querySelectorAll('.track-card').length > 0);
  document.querySelector('.track-card').dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await until(() => game.race && game.state === 'racing', 3000);
  for (let i = 0; i < 60; i++) await tick();
  window.__flowDone = true;
})();
