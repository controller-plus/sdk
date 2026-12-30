import type { ControllerHost } from '@controller-plus/sdk/node-host';
import type { RelayRoom } from '@controller-plus/sdk/relay-host';
import {
  SURFACE_APPS, SURFACE_VERSION, surface, row, column, spacer, lcd, keys, canvas,
  keyboard, trackpad, drawingTools, normalizeSurface, surfaceFit, layoutSurface, keyGrid, keyboardGrid,
  keyTray, hitSurface, timerLeft, supportsSurfaces, viewFor, asSurface,
  type SurfaceView, type SurfaceKey, type SurfaceNode, type SurfaceIcon,
  type KeyShape, type SurfaceTone, type NormalizedSurfaceNode,
} from '@controller-plus/sdk/surface';
import {
  LAYOUTS, layoutFor, keyRows, applyKey, textOf, type TextState, type KeyboardKey,
  type LayoutID, type KeyboardPage,
} from '@controller-plus/sdk/keyboards';

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
type Expect<T extends true> = T;
type NotAny<T> = 0 extends (1 & T) ? false : true;
type Shapes = Expect<Equal<KeyShape, 'round' | 'square' | 'tile' | 'screen' | 'paddle'>>;
type Tones = Expect<Equal<SurfaceTone, 'normal' | 'good' | 'bad' | 'alert' | 'dim'>>;
type TypedSurface = Expect<NotAny<ReturnType<typeof surface>>>;
type TypedNormalization = Expect<NotAny<NonNullable<ReturnType<typeof normalizeSurface>>['root']>>;
type TypedKeyboard = Expect<NotAny<ReturnType<typeof keyRows>['rows'][number][number]>>;

const fit = surfaceFit(390,844,{left:0,right:0,bottom:34});
const placements = keyboardGrid(keyRows('en').rows,[12,12,400,240],{direction:'ltr'});
const boardKey: KeyboardKey = placements[0].key;
void fit; void boardKey;

// Four held lanes drive gamepad input. The host controls the score and tempo displays.
export function rhythmPad(score: number, combo: number): SurfaceView {
  return surface({
    id: 'rhythm/round-1', feedback: ['rumble', 'sound'], accent: '#5ee08a', turn: { you: true, name: 'Player 1', color: '#5ee08a' },
    root: column([
      lcd({ size: 96, title: 'Your score', text: String(score), sub: `Combo ${combo}`,
        timer: { left: 45, total: 60 }, meter: { label: 'Energy', value: 80, max: 100 },
        tips: ['Hold a lane for a long note'], flash: { id: `combo-${combo}`, text: 'Perfect', tone: 'good' } }),
      row([
        keys([
          { id: 'lane-1', label: 'LEFT', button: 0, color: '#d93a3f', badge: String(combo), badgeTone: 'good', selected: combo > 0 },
          { id: 'lane-2', label: 'DOWN', button: 1, color: '#3f6fd9' },
          { id: 'lane-3', label: 'UP', button: 2, color: '#f2b51d' },
          { id: 'lane-4', label: 'RIGHT', button: 3, color: '#2f9b55' },
        ], { shape: 'paddle', columns: 4 }),
        keys([{ id: 'tempo', label: '120 BPM', icon: 'mic-off', color: '#417ac5', fill: true,
          badge: 'LIVE', badgeTone: 'alert', event: 'tempo', payload: { bpm: 120 }, gestures: ['hold', 'double'] }],
        { shape: 'screen', size: 160 }),
      ]),
      keys([{ id: 'pause', label: 'PAUSE', icon: 'pause', event: 'pause' }], { shape: 'tile', size: 60 }),
    ]),
  });
}

export function privateView(host: ControllerHost, room: RelayRoom, playerId: string) {
  const pad = rhythmPad(1250, 4);
  pad.legacy = { kind: 'waiting', title: 'Rhythm game', text: 'Open the browser controller' };
  const sent: boolean = host.setView(playerId, pad);
  host.setDefaultView(pad);
  const view = surface({ id: 'private/name-1', minApp: '1.0.0', root: column([
    lcd({ title: 'Your role', text: 'Drummer', secret: true, cover: 'Hold to see', tone: 'alert', pages: { index: 0, count: 2 }, size: 96 }),
    lcd({ title: 'Your name', entry: true, size: 80 }),
    keyboard({ language: 'tr-TR', charset: 'text', maxLength: 24, slots: 8, submit: { event: 'name', label: 'JOIN' }, enabled: true }),
  ]) });
  host.setView(playerId, view);
  room.view(playerId, view);
  room.view(playerId, surface({ id: 'duel', root: keys([{ id: 'jump', label: 'JUMP', event: 'jump' }, { id: 'dash', label: 'DASH', event: 'dash' }]), volumeKeys: { up: 'jump', down: 'dash' } }));
  room.feedback(playerId, 'ui.confirm');
  room.rumble(playerId, { durationMs: 80 });
  room.session.setNetwork('ethernet');
  return { view, sent };
}

const tools: SurfaceKey[] = drawingTools({ colors: ['#292d37', '#e7604e'], widths: [2, 4, 8], undo: true, clear: true });
const extraNodes: SurfaceNode[] = [
  row([keys(tools, { shape: 'round', columns: 2, size: 180 }), canvas({ aspect: 1.5, event: 'stroke', ink: { value: 50, max: 100 }, undoEvent: 'undo', clearEvent: 'clear', enabled: true })], { gap: 12, weight: 2 }),
  spacer({ size: 8, weight: 0 }),
  keys([{ label: 'AUTO ID', value: 7, toggle: 'target', selected: true },
    { id: 'confirm', label: 'SEND', event: 'choose', send: 'target', payload: { round: 1, choices: ['a', 'b'] }, disabled: false,
      image: 'data:image/png;base64,AAAA' }], { shape: 'square' }),
  trackpad({ id: 'pointer', weight: 1, event: 'move', clickEvent: 'click', scrollEvent: 'scroll', enabled: true }),
];
const sketch = surface({ id: 1, root: column(extraNodes) });
const normalized = normalizeSurface(sketch.surface);
if (normalized) {
  const layout = layoutSurface(normalized, { size: [940, 450], side: 12, bottom: 8 });
  const part = hitSurface(layout, [40, 40]);
  if (part?.node.type === 'keys') {
    const grid = keyGrid(part.node, part.rect);
    const id: string | undefined = grid[0]?.key.id;
    const tray: [number, number, number, number] = keyTray(part.node, part.rect);
    void [id, tray];
  }
  const inspect = (node: NormalizedSurfaceNode): void => {
    if (node.type === 'row' || node.type === 'column') node.children.forEach(inspect);
    if (node.type === 'lcd') { const title: string = node.title; void title; }
    if (node.type === 'keyboard') { const event: string = node.submit.event; void event; }
    if (node.type === 'canvas') { const ink: number | undefined = node.ink?.value; void ink; }
  };
  inspect(normalized.root);
}
const olderView = viewFor(sketch, { platform: 'ios', version: '0.1.0' });
const converted = asSurface({ kind: 'waiting', title: 'Next round', text: 'Ready' });
const passThrough = asSurface({ kind: 'gamepad' as const, completeControls: true as const });
const retained: true = passThrough.completeControls;
const noView: null = asSurface(null);
void [olderView, converted.surface.root, retained, noView, timerLeft({ left: 30 }, 1000, 2000), supportsSurfaces(), SURFACE_APPS, SURFACE_VERSION];

let editor: TextState = { text: '' };
const selectedLayout: LayoutID = layoutFor('ko-KR');
const board = keyRows(selectedLayout, { charset: 'text', shift: true, page: 'symbols' });
const page: KeyboardPage = board.pages[0];
for (const row of board.rows) for (const key of row) {
  if (key.kind === 'char') { const text: string = key.text; const alt: readonly string[] | undefined = key.alt; void [text, alt]; }
  else { const width: number | undefined = key.width; void width; }
}
for (const text of ['ㅎ', 'ㅏ', 'ㄴ']) editor = applyKey(editor, { kind: 'char', text }, { maxLength: 24 });
const control: KeyboardKey = { kind: 'delete', width: 1.5 };
editor = applyKey(editor, control);
const typed: string = textOf(editor);
const empty: string = textOf();
const shift: true | undefined = editor.composing?.shift;
void [page, typed, empty, shift, LAYOUTS];

// These calls are compiled and never executed.
function rejectedInputs() {
  // @ts-expect-error A surface needs a stable id.
  surface({ root: lcd() });
  // @ts-expect-error A surface needs a root.
  surface({ id: 'missing-root' });
  // @ts-expect-error This key shape does not exist.
  keys([{ id: 'a' }], { shape: 'circle' });
  // @ts-expect-error Options use the documented names.
  lcd({ text: 'Ready', wrap: true });
  // @ts-expect-error No CSS options are accepted.
  row([], { borderRadius: 4 });
  // @ts-expect-error A key has color, not colour.
  keys([{ id: 'a', colour: '#123456' }]);
  // @ts-expect-error There are sixteen standard buttons.
  keys([{ id: 'a', button: 16 }]);
  // @ts-expect-error Explicit columns range from one to eight.
  keys([{ id: 'a' }], { columns: 9 });
  // @ts-expect-error A color tool takes a hex color.
  keys([{ id: 'ink', tool: 'color', value: 4 }]);
  // @ts-expect-error A width tool takes a number.
  keys([{ id: 'width', tool: 'width', value: '#123456' }]);
  // @ts-expect-error Only hold and double are supported.
  keys([{ id: 'a', gestures: ['triple'] }]);
  // @ts-expect-error Omit badgeTone for normal; bad is an LCD tone.
  keys([{ id: 'a', badgeTone: 'bad' }]);
  // @ts-expect-error Payloads must be JSON objects.
  keys([{ id: 'a', event: 'vote', payload: 1 }]);
  // @ts-expect-error Functions cannot be sent as JSON values.
  keys([{ id: 'a', event: 'vote', payload: { callback: () => {} } }]);
  // @ts-expect-error The icon must have a supported name.
  const icon: SurfaceIcon = 'rocket';
  // @ts-expect-error CSS color names are not surface colors.
  surface({ id: 'color', root: lcd(), accent: 'red' });
  // @ts-expect-error Surface nodes form a closed union.
  surface({ id: 'node', root: { type: 'html' } });
  // @ts-expect-error Keyboard charsets form a closed union.
  keyboard({ charset: 'emoji' });
  // @ts-expect-error Page names remain letters and symbols.
  keyRows('en', { page: 'numbers' });
  // @ts-expect-error Character keys need text.
  applyKey(editor, { kind: 'char' });
  // @ts-expect-error Surface images must use an allowed inline format.
  keys([{ image: 'https://game.example/image.png' }]);
  void icon;
}
void rejectedInputs;

const touchPad = trackpad({ touchEvent: "trackpad-touch" });
void touchPad;
