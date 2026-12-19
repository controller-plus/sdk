import type {
  ControllerTestDriver, TestPhone, TestPage, TouchControl, ControllerSettings,
  OrientationSample, Seat, ControllerPlusPageTest,
} from '@controller-plus/sdk/testing';

declare const driver: ControllerTestDriver;
declare const phone: TestPhone;
declare const page: TestPage;
declare const api: ControllerPlusPageTest;
const setting: ControllerSettings['mode'] = 'flight';
const sample: OrientationSample = { alpha: 0, beta: 20, gamma: -70 };
const named: Promise<TestPhone> = driver.openPhone('http://localhost/join', { name: 'Ada', orientation: 'landscape', width: 874, height: 402 });
driver.openPhone('http://localhost/join', { askName: true });
const control: Promise<TouchControl> = phone.control('throttle');
const point: Promise<[number, number] | undefined> = control.then(c => c.track?.start);
const numeric: Promise<number> = phone.evaluate<number>('1 + 1');
const version: Promise<{ product: string }> = phone.send<{ product: string }>('Browser.getVersion');
const metrics: Promise<unknown> = page.send('Page.getLayoutMetrics', {});
const seat: Promise<Seat> = phone.reconnect();
phone.disconnect(); phone.release(); phone.slide('throttle', .82);
phone.setSetting('mode', setting); phone.setSetting('tilt', true);
phone.setSetting('game-sounds', false); phone.setSetting('button-haptics', '2');
phone.orientation(sample);
api.disconnect(); api.reconnect(); api.setSetting('labels', 'standard'); api.orientation(sample);
window.controllerPlusTest?.setSetting('effects', true);
// @ts-expect-error Phone names are strings.
driver.openPhone('http://localhost/join', { name: 3 });
// @ts-expect-error Settings retain each option's value type.
phone.setSetting('tilt', 'on');
// @ts-expect-error Unknown settings are rejected.
phone.setSetting('missing', true);
// @ts-expect-error Modes use the browser's existing enum.
api.setSetting('mode', 'racing');
// @ts-expect-error Orientation requires gamma too.
phone.orientation({ beta: 0 });
// @ts-expect-error Values are numeric.
phone.slide('throttle', '1');
void named; void point; void numeric; void version; void metrics; void seat;
