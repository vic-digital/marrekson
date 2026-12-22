// A box that looks set until you click into it. While you type it shows it is being edited;
// Enter (or clicking away) saves and it goes back to looking set, with a brief green tick.
// Escape puts back what was there.
/** Works on one-line boxes and on text areas; in a text area Shift+Enter starts a new line. */
export function setBox<T extends HTMLInputElement | HTMLTextAreaElement>(input: T, commit: (value: string) => unknown): T {
  input.classList.add('set-box');
  let base = input.value;
  const done = () => {
    if (input.value === base) return;
    base = input.value;
    void commit(input.value);
    input.classList.remove('just-set');
    void input.offsetWidth;
    input.classList.add('just-set');
    setTimeout(() => input.classList.remove('just-set'), 1400);
  };
  const box: HTMLElement = input;
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !(e.shiftKey && input instanceof HTMLTextAreaElement)) { e.preventDefault(); done(); input.blur(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); input.value = base; input.blur(); }
  });
  box.addEventListener('blur', done);
  // A value put in by the date picker counts as set straight away.
  box.addEventListener('change', (e) => { if (!e.isTrusted) done(); });
  return input;
}
