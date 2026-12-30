// The START menu of the driving and flying games. Pressing START opens it, and the player's phone turns into
// a menu pad: arrows, a check key and a back key (a view's `menu`, see docs/private-views.md). So the arrows
// are there when there is a list to choose from, and never beside a steering wheel.
//
// The open menu is plain JSON on the player's own record, so a saved game resumes with it open:
//   owner.menu     null, or {at: the chosen row, stick: the stick's last direction}
//   owner.letGo    a bit for each button still down from the menu; it does nothing until it is let go
import {syncSoon} from './common.mjs';

const CHECK = 0, BACK = 1, START = 9, UP = 12, DOWN = 13;
const bits = input => (input.buttons || []).reduce((mask, value, i) => value > .5 ? mask | (1 << i) : mask, 0);
/** Where a stick is pushed: 1 down, -1 up, 0 in the middle. Between the two it keeps its last answer. */
const push = (input, last) => {const y = input?.axes?.[1] || 0; return y > .6 ? 1 : y < -.6 ? -1 : Math.abs(y) < .35 ? 0 : last;};

/** Opens an owner's menu, or closes it. A stick that `input` already has pushed does not move the cursor. */
export function openMenu(owner, input) {owner.menu = {at: 0, stick: push(input, 0)};}
export function closeMenu(owner, input) {owner.menu = null; owner.letGo = input ? bits(input) : 0;}
/** A tap on a row of the phone's list (its `menu` event). The next step chooses that row. */
export function tapMenu(owner, payload) {
  if (!owner.menu || !Number.isInteger(payload?.row) || payload.row < 0 || payload.row > 11) return false;
  owner.menu.tap = payload.row;
  return true;
}
/**
 * One step of an owner's menu: START opens and closes it, arrows (or a gamepad's stick) move, the check
 * button chooses. Returns the id of the row chosen in this step, or null.
 * `edge` tells which buttons went down in this step (buttonEdges); `mode` is the player's controller mode, and
 * `owner.source` is 'gamepad' for a real one. Only a press moves or chooses, never a key held from before.
 */
export function stepMenu(owner, input, edge, rows, mode) {
  const menu = owner.menu;
  if (!menu) {if (edge(START)) openMenu(owner, input); return null;}
  const keyboard = mode === 'keyboard', last = rows.length - 1;
  // Tilt also moves the stick's axes, so only a real stick scrolls the list with them.
  const stick = keyboard || mode === 'gamepad' ? push(input, menu.stick) : 0;
  // A phone app without the menu pad still has its four keys: the top one goes up, the left one down.
  const phone = !keyboard && owner.source !== 'gamepad', up = edge(UP) || phone && edge(3), down = edge(DOWN) || phone && edge(2);
  if (up || stick < 0 && menu.stick >= 0) menu.at = menu.at > 0 ? menu.at - 1 : last;
  else if (down || stick > 0 && menu.stick <= 0) menu.at = menu.at < last ? menu.at + 1 : 0;
  menu.stick = stick; menu.at = Math.min(menu.at, last);
  const tapped = menu.tap; delete menu.tap;
  if (tapped !== undefined && rows[tapped]) {menu.at = tapped; return rows[tapped].id;}
  // On a keyboard Enter is START, and Enter chooses.
  if (edge(CHECK) || keyboard && edge(START)) return rows[menu.at].id;
  if (edge(START) || edge(BACK)) closeMenu(owner, input);
  return null;
}
/**
 * One step of a player's own menu in a race, where everybody has one. `choose(row)` does what a row does and
 * may return true to keep the menu open. `owner.paused` follows the menu. Returns true while it is open, and
 * in the step that closes it.
 */
export function playerMenu(g, owner, input, edge, rows, mode, choose) {
  // A race saved while paused, before there was a menu, resumes with it open.
  if (owner.paused && !owner.menu) openMenu(owner, input);
  const open = !!owner.menu, at = owner.menu?.at, row = stepMenu(owner, input, edge, rows, mode);
  if (row && !(row !== 'resume' && choose(row))) closeMenu(owner, input);
  owner.paused = !!owner.menu;
  if (open !== owner.paused || at !== owner.menu?.at || row) {g.revision++; syncSoon(g);}
  return open || owner.paused;
}
/** The input without the buttons that are still down from the menu, so choosing RESUME never fires a boost. */
export function afterMenu(owner, input) {
  if (!owner.letGo) return input;
  owner.letGo &= bits(input);
  return owner.letGo ? {...input, buttons: input.buttons.map((value, i) => owner.letGo & (1 << i) ? 0 : value)} : input;
}
/** The race is over: no menu stays open, on no phone. */
export function endMenus(owners) {for (const owner of owners) {owner.menu = null; owner.paused = false;}}
/** What the phone needs to show the open menu. Phones without a menu pad get the keys' names instead. */
export function menuFields(owner, rows, title = 'PAUSED') {
  if (!owner?.menu) return {};
  const at = Math.min(owner.menu.at, rows.length - 1);
  return {
    menu: {title, at, rows: rows.map(({label, value, help}) => ({label, ...(value ? {value} : {}), ...(help ? {help} : {})}))},
    faceLabels: {'face.south': 'OK', 'face.east': 'BACK', 'face.north': 'UP', 'face.west': 'DOWN'},
    captions: {'face.south': 'Choose', 'face.east': 'Back to the game', 'dpad.up': 'Up', 'dpad.down': 'Down', 'menu.start': 'Back to the game'},
  };
}
/** The same menu in a phone's three display lines. */
export const menuLines = (owner, rows, title = 'PAUSED') => {
  const row = rows[Math.min(owner.menu.at, rows.length - 1)];
  return [title, `> ${row.label}`, row.value || row.note || ''].map(line => line.slice(0, 20));
};

/** Paints an open menu on the shared screen, on a 1280x720 frame. `x`, `y` is its top left corner. */
export function drawMenu(ctx, owner, rows, {x = 72, y = 176, width = 432, title = 'Paused', foot = '', accent = '#ffc35a', ink = '#2b1d0c', panel = 'rgba(24,27,26,.92)',
  text = '#fff8e8', soft = '#cfc6b2', font = 'Inter, "Helvetica Neue", Arial, sans-serif', radius = 22} = {}) {
  const at = Math.min(owner.menu.at, rows.length - 1), rowH = 58, gap = 8, help = rows[at].help || '';
  const height = 74 + rows.length * (rowH + gap) + (help ? 34 : 6) + (foot ? 30 : 8);
  const words = (value, px, py, size, weight, color, align = 'left') => {
    ctx.font = `${weight} ${size}px ${font}`; ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = 'middle'; ctx.fillText(value, px, py);
  };
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,.45)'; ctx.shadowBlur = 40; ctx.shadowOffsetY = 12;
  ctx.fillStyle = panel; ctx.beginPath(); ctx.roundRect(x, y, width, height, radius); ctx.fill();
  ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
  words(title, x + 28, y + 42, 27, 800, text);
  rows.forEach((row, i) => {
    const top = y + 74 + i * (rowH + gap), on = i === at;
    ctx.fillStyle = on ? accent : 'rgba(255,255,255,.07)'; ctx.beginPath(); ctx.roundRect(x + 16, top, width - 32, rowH, 14); ctx.fill();
    words(row.label, x + 36, top + rowH / 2 + 1, 22, 800, on ? ink : text);
    if (row.value) words(row.value, x + width - 36, top + rowH / 2 + 1, 17, 700, on ? ink : soft, 'right');
  });
  const end = y + 74 + rows.length * (rowH + gap);
  if (help) words(help, x + 28, end + 14, 16, 600, soft);
  if (foot) words(foot, x + 28, end + (help ? 46 : 14), 14, 600, 'rgba(255,255,255,.5)');
  ctx.restore();
  return height;
}
/** Whether a player reads the open menu on the phone in their hand. A keyboard and a real gamepad need the shared
 *  screen; a phone in Gamepad mode does not (`source` is 'phone' there). */
export const menuOnPhone = (mode, source) => mode !== 'keyboard' && (mode !== 'gamepad' || source === 'phone');
/** The keys that work the menu, for the shared screen. A phone shows its own. */
export const menuFoot = (mode, source) => mode === 'keyboard' ? '↑ ↓ choose · Enter picks · Shift goes back' : menuOnPhone(mode, source) ? 'Choose on your phone' : 'D-pad chooses · A picks · B goes back';
