export type Point = [number, number];
export type Rect = [number, number, number, number];
export type Orientation = "portrait" | "landscape";
export type ControlMode = "gamepad" | "wheel" | "flight" | "remote";
export interface TouchControl {
  id: string;
  kind: string;
  label: string;
  /** [left, top, width, height], in viewport CSS pixels. */
  rect: Rect;
  /** Painted surface key bounds, before the touch target grows into free space. */
  artwork?: Rect;
  center: Point;
  disabled?: boolean;
  path?: string;
  /** Viewport displacement for a unit movement in each controller axis. */
  drag?: { x: Point; y: Point };
  arc?: { center: Point; start: Point; right: Point };
  /** Value endpoints in viewport CSS pixels, distinct from the pointer-down hit rect. */
  track?: { min: number; max: number; start: Point; end: Point };
}
export interface ControllerSettings {
  mode: ControlMode;
  layout: "auto" | "full" | "classic" | "stick" | "two";
  finish: import('../src/index.js').FinishId | "classic_dual" | "mix" | `saved-${1|2|3|4|5|6}`;
  "look-body": string; "look-buttons": string; "look-screen": string; "look-effect": import('../src/index.js').LookParts['effect'];
  "look-surprise": "random"; "look-save": "save";
  effects: boolean;
  triggers: "inner" | "stacked";
  labels: "auto" | "standard" | "classic" | "playstation";
  "button-sound": "click" | "retro" | "off";
  "button-haptics": "0" | "1" | "2" | "3";
  "game-rumble": boolean;
  "game-sounds": boolean;
  tilt: boolean;
  hand:'left'|'right';buttons:'one'|'two';stick:'on'|'off';
}
/** Synthetic DOM sample in degrees; does not verify hardware or grant permission. */
export interface OrientationSample { alpha?: number; beta: number; gamma: number; }
export interface DeviceMotionSample {t?:number;rotationRate:{alpha:number;beta:number;gamma:number};acceleration?:{x:number;y:number;z:number};accelerationIncludingGravity?:{x:number;y:number;z:number};interval?:number;}
export interface Diagnostics {current:{code:string;text:string;action?:string;level:string}|null;entries:Array<{at:string;ms:number;code:string;text:string}>;report:string;support:boolean;}
export interface FeedbackOutput {
  headless: boolean;
  audioAPI: boolean;
  audioState: string;
  soundEnabled: boolean;
  vibrationAPI: boolean;
  vibrationEnabled: boolean;
  /** false in headless Chrome; null means hardware was not verified. */
  physicalSound: false | null;
  physicalVibration: false | null;
}
export interface FeedbackReceipt {
  sequence: number;
  receivedAt: number;
  id: string | null;
  frame: Record<string, unknown>;
  /** The actual result sent by the page; null when no result was sent. */
  result: { id: string; status: "played" | "fallback" | "unavailable" | "rate_limited" } | null;
  output: FeedbackOutput;
}
export interface Seat {
  playerId: string;
  room: string;
  viewKind: string;
}
export interface ControllerSnapshot {
  version: 1;
  connected: boolean;
  practice?: { phase: 0 | 1 | 2 | 3; game: string } | null;
  playerId: string | null;
  room: string | null;
  viewKind: string | null;
  mode: ControlMode;
  rotation: number;
  view: (Record<string, unknown> & { kind: string }) | null;
  state: unknown;
  error: string | null;
  output: FeedbackOutput;
  status?:Diagnostics['current'];
  details?:Diagnostics['entries'];
}
/** Available on the browser window only when the initial URL has ?test. */
export interface ControllerPlusPageTest {
  readonly version: 1;
  ready(options?: { timeoutMs?: number }): Promise<Seat>;
  controls(): TouchControl[];
  settings(): import('../src/index.js').SettingRow[];
  snapshot(): ControllerSnapshot;
  feedback(): FeedbackReceipt[];
  disconnect(): Promise<void>;
  reconnect(): Promise<void>;
  setSetting<K extends keyof ControllerSettings>(id: K, value: ControllerSettings[K]): Promise<void>;
  orientation(sample: OrientationSample): void;
  motion(sample:DeviceMotionSample):void;
  diagnostics():Diagnostics;
}
declare global {
  interface Window { controllerPlusTest?: ControllerPlusPageTest; }
}
export interface DriverOptions {
  chromePath?: string;
  tmpRoot?: string;
  timeoutMs?: number;
  /** For a Linux CI container that requires Chrome's --no-sandbox flag. */
  noSandbox?: boolean;
}
export interface PhoneOptions {
  /** Seeds the saved name only when absent. Default Player. Page edits survive reload. */
  name?: string;
  /** Leave the name unset so the real Play/Skip prompt can be tested. Overrides name. */
  askName?: boolean;
  /** Width and height are the two phone edges; rotate() swaps them. Default 390 × 844. */
  width?: number;
  height?: number;
  deviceScaleFactor?: number;
  /** Default portrait; width and height alone never select orientation. */
  orientation?: Orientation;
  mode?: ControlMode;
  /** Initial portrait turn preference. Default 90 (clockwise). */
  turn?: 90 | -90;
}
export class ChromeNotFoundError extends Error { readonly code: "CHROME_NOT_FOUND"; }
export function findChrome(chromePath?: string): Promise<string | null>;
export function waitFor<T>(check: () => T | Promise<T>, options?: {
  timeoutMs?: number; intervalMs?: number; message?: string;
}): Promise<NonNullable<T>>;
export class ControllerTestDriver {
  private constructor();
  readonly processId: number | null;
  readonly profilePath: string | null;
  readonly phones: TestPhone[];
  openPhone(joinURL: string | URL, options?: PhoneOptions): Promise<TestPhone>;
  /** Opens the game's page and waits for its document load (default 1280 x 720). */
  openPage(pageURL: string | URL, options?: { width?: number; height?: number }): Promise<TestPage>;
  openPhones(joinURL: string | URL, count: number, options?: PhoneOptions): Promise<TestPhone[]>;
  close(): Promise<void>;
}
export class TestPhone {
  private constructor();
  readonly contextId: string;
  ready(): Promise<Seat>;
  controls(): Promise<TouchControl[]>;
  snapshot(): Promise<ControllerSnapshot>;
  feedback(): Promise<FeedbackReceipt[]>;
  features(): Promise<import('../src/index.js').Feature[]>;
  motion(): Promise<import('../src/index.js').MotionState | null>;
  viewResults(): Promise<import('../src/index.js').ViewResult[]>;
  surfacePatches(): Promise<import('../src/surface.js').SurfacePatch[]>;
  /** This page's performance.now() clock, in milliseconds. */
  now(): Promise<number>;
  /** Low-level Chrome DevTools command scoped to this tab. */
  send<T = unknown>(method: string, params?: Record<string, unknown>): Promise<T>;
  /** Evaluates an expression (including promises) in the page and returns JSON data. */
  evaluate<T = unknown>(expression: string): Promise<T>;
  /** Finds one enabled control; rejects missing, duplicate or disabled IDs. */
  control(id: string): Promise<TouchControl>;
  /** Drops the session socket and pauses reconnect, preserving this document and touches. */
  disconnect(): Promise<void>;
  /** Rejoins the same seat and sends the current held input again. */
  reconnect(): Promise<Seat>;
  /** Runs the MENU setting's existing browser handler; may release held input. */
  setSetting<K extends keyof ControllerSettings>(id: K, value: ControllerSettings[K]): Promise<void>;
  /** Dispatches a synthetic DOM orientation sample through the controller's sensor listeners. */
  orientation(sample: OrientationSample): Promise<void>;
  deviceMotion(sample:DeviceMotionSample):Promise<void>;
  diagnostics():Promise<Diagnostics>;
  errors(): string[];
  tap(id: string): Promise<void>;
  hold(id: string, ms: number): Promise<void>;
  press(id: string, options?: { at?: number }): Promise<void>;
  /** Dispatch now, using at as the touch event's timestamp in the phone clock. */
  pressAt(id: string, at: number): Promise<void>;
  release(id?: string): Promise<void>;
  /** Holds a value control: the throttle and the pedals, 0 to 1. The throttle and the wheel's gas keep their value after release(). */
  slide(id: string, value: number): Promise<void>;
  /** Drag and keep holding. release(id) lifts the finger. Wheel accepts x with y = 0. */
  stick(x: number, y: number, id?: string): Promise<void>;
  rotate(orientation: Orientation): Promise<void>;
  reload(): Promise<Seat>;
  screenshot(path: string): Promise<void>;
  close(): Promise<void>;
}
/** The game's own page in the same Chrome (desktop size, no touch emulation). */
export interface TestPage {
  send<T = unknown>(method: string, params?: Record<string, unknown>): Promise<T>;
  evaluate<T = unknown>(expression: string): Promise<T>;
  /** Waits until the expression is truthy in the page and returns its value. */
  waitFor<T = unknown>(expression: string, options?: { timeoutMs?: number; message?: string }): Promise<T>;
  screenshot(path: string): Promise<void>;
  errors(): string[];
  close(): Promise<void>;
}
export function launchControllerTest(options?: DriverOptions): Promise<ControllerTestDriver>;
export function withControllerTest<T>(options: DriverOptions, run: (driver: ControllerTestDriver) => T | Promise<T>): Promise<T>;
