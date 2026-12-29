/* MegaPOS — popups, the same in the restaurant app, the console and organisations.
   The first press outside a popup only says what a second one does, so a slip of the finger never closes it. After 3 seconds, or
   after a press inside, the count starts again. Selecting text and letting go outside the popup is not a press outside.
   Used as onclick="if(twice(event))close()" on the dark area (.ovl) around a popup (.sheet) */
let OUT = null, OUT_T = 0, PRESSED = null, WORD = 'Click';
function outForget() { clearTimeout(OUT_T); if (!OUT) return; OUT.classList.remove('stay'); const a = OUT.querySelector('.again'); if (a) a.remove(); OUT = null; }
document.addEventListener('pointerdown', e => {
  PRESSED = e.target; WORD = e.pointerType === 'mouse' ? 'Click' : 'Tap'; if (OUT && e.target !== OUT) outForget();
}, true);
function twice(e) {
  const o = e.currentTarget; if (e.target !== o || PRESSED !== o) return false;
  if (OUT === o) { outForget(); return true; }
  outForget(); OUT = o; o.classList.add('stay');
  const a = document.createElement('div'); a.className = 'again'; a.setAttribute('role', 'status'); a.textContent = WORD + ' outside again to close';
  a.style.top = Math.max(8, o.querySelector('.sheet').getBoundingClientRect().top - 48) + 'px'; o.append(a); OUT_T = setTimeout(outForget, 3000); return false;
}
