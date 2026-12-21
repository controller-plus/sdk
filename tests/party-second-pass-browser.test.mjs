// The seven older party games, second pass: each gained an action a player chooses to take. A
// scripted player takes it (and in places botches it) through the normal input path; the shared
// host scene draws each moment. Checks what the TV shows when the action is earned and when it is
// missed. CONTROLLER_PLUS_TOUR_CAPTURES=dir saves the pictures.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {mkdir, writeFile} from 'node:fs/promises';
import {findChrome, withControllerTest} from '../testing/index.mjs';
import {tourServer, show} from './legacy-tour-fixture.mjs';
import {TOURS} from './second-pass-fixture.mjs';

const chrome = await findChrome();
const captures = process.env.CONTROLLER_PLUS_TOUR_CAPTURES;
const only = process.env.CONTROLLER_PLUS_TOUR_ONLY?.split(',');
const words = labels => labels.map(l => l.text);
const has = (labels, text) => labels.some(l => typeof text === 'string' ? l.text === text : text.test(l.text));

// What each moment must show on the TV (exact words, or a pattern).
const EXPECT = {
  'midnight-table': {question: [/^Ada questioned \w+$/, '?'], result: [/^THE (VILLAGE|VAMPIRE) WINS$/]},
  'ink-heist': {lens: ['Ada', 'used the lens −6 s'], 'lens-guess': ['Ada guessed it!']},
  'signal-vault': {
    'scan-ready': ['SCAN a dial: its digit, for 1 alarm and 10 s', 'ALARMS', 'Wrong code −5 s · SCAN −10 s'],
    scanned: [/^SCAN \d$/, 'Ada scanned dial 4', /^> Ada scanned dial 4: it is \d\. Alarm \+1, −10 s\.$/],
    'scan-refused': ['> This lock has been scanned already.'],
    result: ['VAULT OPEN'],
  },
  'rally-court': {
    'star-ring': ['STARS'],
    star: ['★ Star! Fireball next'],
    fireball: ['Fireball!'],
    // The red-clay poster's end card prints its lines in capitals.
    result: [/^STARS ★ Ada \d+ · Mina \d+$/, /^BEST RALLY · \d+ SHOTS$/],
  },
  'orbit-crew': {
    parry: [/^(PERFECT PARRY|REACTOR SAVE!)$/],
    blast: [/^LINK BLAST x\d+$/],
    result: [/^All 3 waves cleared · \d+ perfect parries · \d+ link blasts$/],
  },
  'sky-slalom': {
    countdown: ['Small red ring beside it? Thread it for −2 s. Miss both: +3 s'],
    'dare-missed': ['MISSED +3 S'],
    'dare-ahead': ['−2 s'],
    'dare-through': ['RED RING −2 S!'],
    result: [/^Gold under \d:\d\d\.\d · missed ring \+3 s · balloon −1 s · red ring −2 s$/, /^\d red$/],
  },
  'bumper-circuit': {
    'apex-hint': ['Cut across the yellow apex of each bend at speed: three in a row fire a boost'],
    'apex-streak': [/^APEX x[3-9]$/],
    result: [/Ada: \d+ apexes, best x\d+/],
  },
};
// What the player's own phone LCD must say at a moment.
const LCD = {
  'midnight-table': {answer: /ASKED [A-Z]+ \| (AVOIDED YOUR EYES|ANSWERED CALMLY)/},
  'ink-heist': {lens: /LENS: [A-Z] IS LETTER \d/},
  'signal-vault': {scanned: /SCAN: DIAL 4 IS \d/},
  'rally-court': {star: /STAR! FIREBALL NEXT/, fireball: /FIREBALL!/},
  'orbit-crew': {parry: /PERFECT PARRY!|REACTOR SAVE!/, 'link-charging': /LINK \d+% HOLD ON/, blast: /LINK BLAST x\d+/},
  'sky-slalom': {'dare-ahead': /RED RING = -2S/, 'dare-through': /RED RING -2S!/, 'dare-missed': /MISSED \+3S/},
  'bumper-circuit': {'apex-streak': /APEX (x\d+ BOOST!|STREAK x\d+)/, 'apex-lost': /STREAK x\d+ LOST|APEX: CUT CLOSER/},
};

test('Party games second pass: each new action is reachable, earned and missed, and drawn on the TV', {skip: !chrome && 'Chrome is absent', timeout: 600000}, async () => {
  const server = await tourServer();
  try {
    await withControllerTest({chromePath: chrome, tmpRoot: process.env.CONTROLLER_PLUS_TEST_TMP}, async driver => {
      const tv = await driver.openPage(server.origin + '/', {width: 1280, height: 720});
      await tv.waitFor('!!window.tour');
      if (captures) await mkdir(captures, {recursive: true});
      const notes = {};
      for (const [id, tour] of Object.entries(TOURS)) {
        if (only && !only.includes(id)) continue;
        const seen = {};
        await tour(async (run, name, extra = {}) => {
          const labels = await show(tv, run);
          seen[name] = {labels, state: run.public, ...extra};
          if (captures) await tv.screenshot(path.join(captures, `${id}-${name}.png`));
          (notes[id] ||= {})[name] = {lcd: extra.lcd || null, phone: extra.phone || null};
        });
        for (const [name, texts] of Object.entries(EXPECT[id] || {})) {
          assert.ok(seen[name], `${id}: no ${name} moment`);
          for (const text of texts) assert.ok(has(seen[name].labels, text), `${id} ${name}: ${text} missing from ${JSON.stringify(words(seen[name].labels).slice(0, 50))}`);
        }
        for (const [name, pattern] of Object.entries(LCD[id] || {})) {
          assert.ok(seen[name]?.lcd, `${id} ${name}: no LCD recorded`);
          assert.match(seen[name].lcd.join(' | '), pattern, `${id} ${name}: phone LCD`);
        }
      }
      if (captures) await writeFile(path.join(captures, 'phone-lines.json'), JSON.stringify(notes, null, 1));
      assert.deepEqual(tv.errors(), []);
    });
  } finally {await server.close();}
});
