// A calendar that drops down beside a date box. Picking a day writes it into the box ("14 Feb 1911") as if typed.
import { parseWhen } from './dates';

const MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: (Node | string)[]) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'style' || k === 'role' || k.startsWith('aria-') || k.startsWith('data-')) { if (v !== undefined && v !== '') node.setAttribute(k, String(v)); }
    else (node as unknown as Record<string, unknown>)[k] = v;
  }
  node.append(...kids);
  return node;
}

let openPop: HTMLElement | null = null;
function closePop() { openPop?.remove(); openPop = null; }
document.addEventListener('mousedown', (e) => { if (openPop && !openPop.contains(e.target as Node) && !(e.target as HTMLElement).closest('.date-pick-btn')) closePop(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePop(); });

/** Adds a 📅 button after the input. */
export function attachDatePicker(input: HTMLInputElement) {
  const btn = el('button', { type: 'button', className: 'date-pick-btn', title: 'Pick from a calendar', 'aria-label': 'Pick a date' }, '📅');
  btn.onclick = () => { if (openPop?.dataset.for === input.dataset.pickId) { closePop(); return; } show(); };
  input.dataset.pickId ||= Math.random().toString(36).slice(2);
  const wrap = el('div', { className: 'date-pick-wrap' });
  input.replaceWith(wrap);
  wrap.append(input, btn);

  function show() {
    closePop();
    const w = parseWhen(input.value);
    let y = w ? Math.floor(w.start / 10000) : new Date().getFullYear();
    let m = w ? Math.floor(w.start / 100) % 100 || 1 : 1;
    const picked = w && !w.rough ? w.start : 0;
    const pop = el('div', { className: 'date-pop', role: 'dialog', 'aria-label': 'Pick a date', 'data-for': input.dataset.pickId });
    const choose = (text: string) => {
      input.value = text;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      closePop();
      input.focus();
    };
    const draw = () => {
      pop.replaceChildren();
      const step = (d: number) => { m += d; if (m < 1) { m = 12; y--; } if (m > 12) { m = 1; y++; } draw(); };
      const prev = el('button', { type: 'button', className: 'date-step', 'aria-label': 'Previous month' }, '‹');
      prev.onclick = () => step(-1);
      const next = el('button', { type: 'button', className: 'date-step', 'aria-label': 'Next month' }, '›');
      next.onclick = () => step(1);
      const monthSel = el('select', { className: 'date-month' });
      MON.forEach((name, i) => monthSel.append(el('option', { value: String(i + 1) }, name)));
      monthSel.value = String(m);
      monthSel.onchange = () => { m = Number(monthSel.value); draw(); };
      const yearIn = el('input', { type: 'number', className: 'date-year', value: String(y) });
      yearIn.onchange = () => { const n = parseInt(yearIn.value, 10); if (Number.isFinite(n)) { y = n; draw(); } };
      pop.append(el('div', { className: 'date-head' }, prev, monthSel, yearIn, next));
      const key = (d: number) => y * 10000 + m * 100 + d;
      const days = new Date(y, m, 0).getDate();
      const lead = (new Date(y, m - 1, 1).getDay() + 6) % 7; // Monday first
      const grid = el('div', { className: 'date-grid earth' });
      for (const d of ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']) grid.append(el('span', { className: 'date-dow' }, d));
      for (let i = 0; i < lead; i++) grid.append(el('span', {}));
      for (let d = 1; d <= days; d++) {
        const b = el('button', { type: 'button', className: `date-day${key(d) === picked ? ' on' : ''}` }, String(d));
        b.onclick = () => choose(`${d} ${SHORT[m - 1]} ${y}`);
        grid.append(b);
      }
      pop.append(grid);
      const roughRow = el('div', { className: 'date-rough' });
      const whole = el('button', { type: 'button', className: 'link' }, `Just ${MON[m - 1]} ${y}`);
      whole.onclick = () => choose(`${MON[m - 1]} ${y}`);
      const yr = el('button', { type: 'button', className: 'link' }, `Just ${y}`);
      yr.onclick = () => choose(String(y));
      roughRow.append(whole, yr);
      pop.append(roughRow);
    };
    draw();
    document.body.append(pop);
    const r = wrap.getBoundingClientRect();
    pop.style.top = `${Math.min(r.bottom + 4, window.innerHeight - 380)}px`;
    pop.style.left = `${Math.max(8, Math.min(r.right - 330, window.innerWidth - 340))}px`;
    openPop = pop;
  }
  return wrap;
}
