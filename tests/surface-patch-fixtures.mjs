import { surface, column, lcd, keys } from '../src/surface.mjs';

export const denseIds = Array.from({ length: 120 }, (_, i) => String(i).padStart(40, 'k'));
export const denseView = () => surface({ id: 'dense', root: column([
  lcd({ id: 'score', text: 'Ready' }),
  ...Array.from({ length: 4 }, (_, i) => keys(denseIds.slice(i * 30, i * 30 + 30).map(id => ({ id, label: 'A' })))),
]) });
export const clearing = ids => ({ surface: 'dense', keys: Object.fromEntries(ids.map(id => [id,
  { label: null, badge: null, badgeTone: null, selected: null, disabled: null, color: null },
])) });

export function scheduler() {
  let now = 0, serial = 0;
  const timers = new Map();
  return {
    now: () => now,
    later(fn, delay) { const id = ++serial; timers.set(id, { fn, at: now + delay }); return id; },
    cancel(id) { timers.delete(id); },
    tick(at) {
      now = at;
      for (const [id, timer] of [...timers]) if (timer.at <= now) { timers.delete(id); timer.fn(); }
    },
  };
}
