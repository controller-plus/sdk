import test from "node:test";
import assert from "node:assert/strict";
import {
  FACE_IDS, PILL_ANGLE, padLayout, padViewport, padPoint, padTargets, hitPad,
  dpadDirections, menuDirections, stickVector, screenFit, labelCenter, shoulderHit, innerTrigger, traceBody, traceShoulder, bodyPolygon, bodyOutlineLength, BODY_MARGIN, PLASTIC_CLEARANCE,
} from "../web/gamepad-layout.mjs";

import { practicePadLayout, scanPadLayout } from "../web/practice-layout.mjs";
import {samplePath,inside as polygonInside,edgeDistance,pillPoints,circlePoints,rectPoints,boundedScreens,boundedInsets,screenInsets} from './layout-geometry.mjs';
import { padCaptionBoxes, padDisconnectLabelBox, centreNameSize, keyNameGap, menuNameGap, nameClearance, MIN_NAME_GAP } from '../web/gamepad-layout.mjs';

test('the full DISCONNECT label box clears every neighbouring key, well and LCD',()=>{
  for(const [width,height]of [[320,568],[390,844],[430,932],[768,1024]])for(const [w,h]of [[width,height],[height,width]])for(const complete of [true,false])for(const insets of [{},{left:47,right:47,bottom:21}]){
    const l=padLayout({complete,screen:screenFit(w,h,insets)}),[x,y,bw,bh]=padDisconnectLabelBox(l);
    assert.ok(x>=0&&y>=0&&x+bw<=l.width&&y+bh<=l.height,'label stays on the controller');
    const circles=[[l.menu,l.menuRadius],...l.faces.filter(Boolean).map(c=>[c,l.faceRadius]),...(l.hasDpad?[[l.dpad,l.recess]]:[]),...[l.leftStick,l.rightStick].filter(Boolean).map(c=>[c,l.well])];
    for(const [c,r]of circles){const dx=Math.max(x-c[0],c[0]-x-bw,0),dy=Math.max(y-c[1],c[1]-y-bh,0);assert.ok(Math.hypot(dx,dy)>=r+2,`${w}x${h}/${complete}: DISCONNECT clears neighbouring control`);}
    for(const c of [l.select,l.start])for(const [px,py]of pillPoints(c,l.pillLength,l.pillThickness,PILL_ANGLE))assert.ok(px<x-2||px>x+bw+2||py<y-2||py>y+bh+2,'label clears both keycaps');
    const [lx,ly,lw,lh]=l.lcd;assert.ok(x+bw<=lx||x>=lx+lw||y+bh<=ly||y>=ly+lh,'label clears LCD');
  }
});

test('compact geometry keeps every positional subset reachable, bounded and disjoint', () => {
  for(const [w,h]of [[667,375],[844,390],[932,430],[740,360],[1024,768],[1366,1024]])for(const insets of [{},{left:44,right:44,bottom:21}])for(const move of ['stick','dpad'])for(let mask=1;mask<16;mask++)for(const start of [false,true]){
    const buttons=FACE_IDS.filter((_,i)=>mask&(1<<i)).map(id=>({id,label:'WWWWMMMMWWWW'}));
    const l=padLayout({compact:{move,buttons,start},screen:screenFit(w,h,insets)}),targets=padTargets(l),polygon=samplePath(p=>traceBody(l,p));
    assert.equal(l.kind,'compact');assert.equal(l.faces.filter(Boolean).length,buttons.length);
    assert.equal(targets.some(t=>t.id==='menu.start'),start);assert.ok(!targets.some(t=>/shoulder|trigger|select|stick.right/.test(t.id)));
    for(const t of targets)assert.equal(hitPad(l,t.center)?.id,t.id,`${w} ${move} ${mask}: ${t.id}`);
    for(const c of l.faces.filter(Boolean))for(const p of circlePoints(c,l.faceRadius+12))assert.ok(polygonInside(polygon,p),'face recess stays on plastic');
    for(const p of circlePoints(l.dpad,l.recess))assert.ok(polygonInside(polygon,p),'move well stays on plastic');
    for(let i=0;i<targets.length;i++)for(const b of targets.slice(i+1)){
      const a=targets[i];let clear;
      if(a.radius&&b.radius)clear=Math.hypot(a.center[0]-b.center[0],a.center[1]-b.center[1])>=a.radius+b.radius;
      else if(a.radius||b.radius){const c=a.radius?a:b,r=(a.rect?a:b).rect;clear=Math.hypot(Math.max(r[0]-c.center[0],c.center[0]-r[0]-r[2],0),Math.max(r[1]-c.center[1],c.center[1]-r[1]-r[3],0))>=c.radius;}
      else {const r=a.rect,s=b.rect;clear=Math.min(r[0]+r[2],s[0]+s[2])<=Math.max(r[0],s[0])||Math.min(r[1]+r[3],s[1]+s[3])<=Math.max(r[1],s[1]);}
      assert.ok(clear,`${w} ${move} ${mask}: ${a.id} and ${b.id} targets never share an area`);
    }
    for(const p of polygon)assert.ok(p[0]>=0&&p[0]<=l.width&&p[1]>=0&&p[1]<=l.height);
  }
});

test('full and classic caption boxes keep clear of the controls and the screen edge',()=>{
  for(const [w,h]of [[667,375],[844,390],[932,430],[740,360],[1024,768],[1366,1024]])for(const complete of [true,false]){
    const l=padLayout({complete,screen:screenFit(w,h)});
    const circles=[...l.faces.filter(Boolean).map(c=>[c,l.faceRadius]),...(l.hasDpad?[[l.dpad,l.arm]]:[]),...[l.leftStick,l.rightStick].filter(Boolean).map(c=>[c,l.well])];
    for(const [id,[x,y,w,h]]of Object.entries(padCaptionBoxes(l))){
      assert.ok(x>=0&&y>=0&&x+w<=l.width&&y+h<=l.height,id);
      for(const [c,r]of circles){const dx=Math.max(x-c[0],c[0]-x-w,0),dy=Math.max(y-c[1],c[1]-y-h,0);assert.ok(Math.hypot(dx,dy)>=r,`${id} clears a control`);}
    }
  }
});

const EPSILON = 1e-9;
const configurations = [];
for (const complete of [false, true])
  for (const twoButtons of [false, true])
    for (const analog of [false, true])
      for (const triggerStyle of ["inner", "stacked"]) configurations.push({ complete, twoButtons, analog, triggerStyle });

function near(actual, expected, message) {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= EPSILON,
    `${message}: expected ${expected}, got ${actual}`);
}

function nearPoint(actual, expected, message) {
  assert.equal(actual.length, 2, message);
  actual.forEach((value, index) => near(value, expected[index], `${message}, axis ${index}`));
}

function polar(center, radius, degrees) {
  const angle = degrees * Math.PI / 180;
  return [center[0] + radius * Math.cos(angle), center[1] + radius * Math.sin(angle)];
}

function rectanglePoint(target, x, y) {
  const angle = (target.angle || 0) * Math.PI / 180;
  return [target.center[0] + x * Math.cos(angle) - y * Math.sin(angle),
    target.center[1] + x * Math.sin(angle) + y * Math.cos(angle)];
}

function reachablePoint(target) {
  return target.kind === "shoulder"
    ? polar(target.center, (target.inner + target.outer) / 2, (target.a + target.b) / 2)
    : target.center;
}

// These points include every horizontal and vertical extremum of each target.
function targetExtrema(target) {
  if (target.kind === "shoulder") {
    const angles = [target.a, target.b,
      ...[0, 90, 180, 270].filter(angle => angle >= target.a && angle <= target.b)];
    return [target.inner, target.outer].flatMap(radius =>
      angles.map(angle => polar(target.center, radius, angle)));
  }
  if (target.radius) {
    const [x, y] = target.center, r = target.radius;
    return [[x - r, y], [x + r, y], [x, y - r], [x, y + r]];
  }
  return [-1, 1].flatMap(x => [-1, 1].map(y =>
    rectanglePoint(target, x * target.width / 2, y * target.height / 2)));
}

// Phones as Safari and Chrome report them in landscape: notched and island iPhones with their safe
// areas, and a home-button phone (iPhone SE) with none.
const SCREENS = [[844, 390], [932, 430], [667, 375], [874, 402], [915, 412]];
const INSETS = [{}, { left: 47, right: 47, bottom: 21 }, { left: 62, right: 62, bottom: 21 }];
const realistic = ([width, height], insets) => width / height > 2 || !insets.left;

test("the canvas fills the screen: 450 units tall, at least 940 wide, one scale", () => {
  for (const [width, height] of SCREENS) {
    const fit = screenFit(width, height);
    near(fit.size[0] / fit.size[1], width / height, `${width}x${height} keeps the screen's shape`);
    near(fit.scale * fit.size[1], height, `${width}x${height} fills the height`);
    near(fit.scale * fit.size[0], width, `${width}x${height} fills the width`);
    assert.ok(fit.size[1] >= 450 - EPSILON && fit.size[0] >= 940 - EPSILON);
    if (width / height >= 940 / 450) near(fit.size[1], 450, "wide phones are 450 units tall");
  }
  const notched = screenFit(844, 390, { left: 47, right: 47, bottom: 21 });
  near(notched.side, 47 / notched.scale, "the side keep-out is the safe area");
  near(notched.bottom, 21 / notched.scale, "the bottom keep-out is the home bar");
  assert.ok(notched.corner > 0, "screens with a safe area have rounded corners");
  assert.deepEqual([screenFit(844, 390).side, screenFit(844, 390).bottom, screenFit(844, 390).corner], [12, 8, 0]);
  assert.equal(screenFit(0, 0).scale, 0);
});

test("the classic pad matches the apps' numbers", () => {
  const screen = screenFit(874, 402), l = padLayout({ screen }), w = screen.size[0];
  const edge = screen.side + 10;
  assert.equal(l.kind, "classic");
  nearPoint(l.dpad, [edge + 140, 252], "D-pad by the left edge");
  nearPoint(l.face, [w - edge - 150, 252], "face buttons by the right edge");
  assert.deepEqual([l.arm, l.recess, l.spread, l.radius, l.dish], [112, 140, 92, 46, 150]);
  nearPoint(l.select, [w / 2 - 70, l.lcd[1] + l.lcd[3] + 44], "SELECT below the screen");
  nearPoint(l.start, [w / 2 + 70, l.lcd[1] + l.lcd[3] + 44], "START below the screen");
  nearPoint(l.menu, [w / 2, l.lcd[1] + l.lcd[3] + 38], "MENU between them, a little higher");
  near(l.lcd[0] + l.lcd[2] / 2, w / 2, "the screen is centred");
  assert.equal(l.bumperReach, l.dpad[0] + 96);
  assert.equal(l.hasDpad, true);
});

test("the bounded dual-stick pad retains control sizes and makes small lower-row shifts", () => {
  const screen = screenFit(874, 402), l = padLayout({ complete: true, screen }), w = screen.size[0], h = screen.size[1];
  const edge = screen.side + 10, top = Math.max(202, h * 0.45), low = Math.min(h - screen.bottom - 90, top + 160);
  assert.equal(l.kind, "complete");
  nearPoint(l.leftStick, [edge + 88, top], "left stick by the edge");
  nearPoint(l.face, [w - edge - 136, top], "face buttons by the edge");
  nearPoint(l.dpad, [edge + 88 + 160, low], "D-pad lower and inward");
  nearPoint(l.rightStick, [w - edge - 136 - 174, low], "right stick lower and inward");
  assert.deepEqual([l.arm, l.recess, l.well, l.cap, l.faceRadius, l.dish], [62, 80, 84, 52, 42, 132]);
  assert.equal(l.twoButtons, false, "the full pad always has four face buttons");
});

test("SELECT and START names stay clear of the D-pad and the right stick, also on safe-area screens", () => {
  const screens = [[874, 402, { left: 62, right: 62, bottom: 21 }], [932, 430, { left: 59, right: 59, bottom: 21 }], [844, 390, { left: 47, right: 47, bottom: 21 }], [915, 412, {}], [667, 375, {}], [800, 360, {}]];
  const a = PILL_ANGLE * Math.PI / 180;
  for (const [w, h, insets] of screens) {
    const l = padLayout({ complete: true, screen: screenFit(w, h, insets) });
    for (const [word, key, well, radius, half] of [["SELECT", l.select, l.dpad, l.recess, 21], ["START", l.start, l.rightStick, l.well, 17.1]]) {
      // The printed name's ink as measured at size 10 (bold rounded, 0.5 tracking): SELECT 41.9 x
      // 7.7 units, START 34.1 x 7.7, along the key's lean, at the gap the layout prints it at.
      const at = labelCenter(l, key, keyNameGap(l));
      let closest = Infinity;
      for (let i = -half; i <= half; i += .5) for (const j of [-3.9, 3.9]) {
        const p = [at[0] + i * Math.cos(a) - j * Math.sin(a), at[1] + i * Math.sin(a) + j * Math.cos(a)];
        closest = Math.min(closest, Math.hypot(p[0] - well[0], p[1] - well[1]));
      }
      assert.ok(closest - radius >= 4, `${word} clears its neighbour by ${(closest - radius).toFixed(1)} at ${w}x${h}`);
    }
  }
});

test("the centre keys' names keep the new gap wherever the keys have room, and close it only as far as a notched phone needs", () => {
  // Kaan, 18 Dec 2026: flat printed names, size 11 (Two sticks: 10), 14 units below a pill's edge
  // (Two sticks: 12) and MENU's 13 (11), clear of the keys' new wells.
  for (const kind of [{}, { console: true }]) {
    const l = padLayout({ ...kind, screen: screenFit(874, 402) });
    assert.deepEqual([centreNameSize(l), keyNameGap(l), menuNameGap(l)], [11, 14, 13]);
  }
  for (const [w, h, insets] of [[915, 412, {}], [667, 375, {}], [800, 360, {}], [932, 430, { left: 59, right: 59, bottom: 21 }], [844, 390, { left: 47, right: 47, bottom: 21 }]]) {
    const l = padLayout({ complete: true, screen: screenFit(w, h, insets) });
    assert.deepEqual([centreNameSize(l), keyNameGap(l), menuNameGap(l)], [10, 12, 11], `${w}x${h}`);
  }
  // On a 6.3-inch notched phone the keys already stand at their closest spot and START's name would
  // meet the right stick's well 12 units down: it comes up only as far as keeps 4 units clear.
  const tight = padLayout({ complete: true, screen: screenFit(874, 402, { left: 62, right: 62, bottom: 21 }) });
  assert.ok(keyNameGap(tight) >= MIN_NAME_GAP && keyNameGap(tight) < 12, `gap ${keyNameGap(tight)}`);
  assert.ok(nameClearance(tight, tight.start, tight.rightStick, tight.well) >= 4);
  assert.ok(nameClearance({ ...tight, nameGap: keyNameGap(tight) + .5 }, tight.start, tight.rightStick, tight.well) < 4, "no more than it needs");
});

test("SELECT and START names sit straight below their keys, along the lean", () => {
  for (const complete of [false, true]) {
    const l = padLayout({ complete, screen: screenFit(874, 402) });
    for (const c of [l.select, l.start]) {
      const at = labelCenter(l, c, 11), a = PILL_ANGLE * Math.PI / 180;
      // In the key's own frame the name is straight below the key's centre.
      const dx = at[0] - c[0], dy = at[1] - c[1];
      near(dx * Math.cos(a) + dy * Math.sin(a), 0, "centred under the key");
      assert.ok(-dx * Math.sin(a) + dy * Math.cos(a) > l.pillThickness / 2, "below the key");
    }
  }
});

// Each control as drawn, for overlap checks: discs and (rotated) rectangles in design units.
function shapes(l) {
  const out = [];
  const disc = (name, c, r) => out.push({ name, inside: (p) => Math.hypot(p[0] - c[0], p[1] - c[1]) <= r, box: [c[0] - r, c[1] - r, c[0] + r, c[1] + r] });
  const rect = (name, c, w, h, angle = 0) => {
    const a = -angle * Math.PI / 180, R = Math.hypot(w, h) / 2;
    out.push({ name, inside: (p) => {
      const x = p[0] - c[0], y = p[1] - c[1], u = x * Math.cos(a) - y * Math.sin(a), v = x * Math.sin(a) + y * Math.cos(a);
      return Math.abs(u) <= w / 2 && Math.abs(v) <= h / 2;
    }, box: [c[0] - R, c[1] - R, c[0] + R, c[1] + R] });
  };
  if (l.hasDpad) disc("dpad", l.dpad, l.recess);
  disc("face dish", l.face, l.dish);
  for (const [i, c] of [l.leftStick, l.rightStick].entries()) if (c && !(i === 0 && !l.hasDpad && l.kind === "classic" && false)) disc(i ? "right stick" : "left stick", c, l.well);
  rect("screen", [l.lcd[0] + l.lcd[2] / 2, l.lcd[1] + l.lcd[3] / 2], l.lcd[2], l.lcd[3]);
  for(const [name,c]of [["select",l.select],["start",l.start]]) {
    rect(name,c,l.pillLength,l.pillThickness,PILL_ANGLE);
    out.at(-1).inside=p=>{const a=-PILL_ANGLE*Math.PI/180,dx=p[0]-c[0],dy=p[1]-c[1],x=dx*Math.cos(a)-dy*Math.sin(a),y=dx*Math.sin(a)+dy*Math.cos(a);return Math.hypot(Math.max(0,Math.abs(x)-(l.pillLength-l.pillThickness)/2),y)<=l.pillThickness/2;};
  }
  disc("menu", l.menu, l.menuRadius);
  if (l.kind === "complete" && l.triggerStyle === "inner") for (const left of [true, false]) { const t = innerTrigger(l, left); rect(left ? "L2" : "R2", t.center, t.length, t.thickness, t.angle);
    out.at(-1).inside=p=>{const a=-t.angle*Math.PI/180,dx=p[0]-t.center[0],dy=p[1]-t.center[1],x=dx*Math.cos(a)-dy*Math.sin(a),y=dx*Math.sin(a)+dy*Math.cos(a);return Math.hypot(Math.max(0,Math.abs(x)-(t.length-t.thickness)/2),y)<=t.thickness/2;}; }
  return out;
}
function overlaps(a, b) {
  const x0 = Math.max(a.box[0], b.box[0]), y0 = Math.max(a.box[1], b.box[1]), x1 = Math.min(a.box[2], b.box[2]), y1 = Math.min(a.box[3], b.box[3]);
  for (let x = x0; x <= x1; x += 1.5) for (let y = y0; y <= y1; y += 1.5) if (a.inside([x, y]) && b.inside([x, y])) return [x, y];
  return null;
}

for (const [width, height] of SCREENS) {
  for (const insets of INSETS.filter((insets) => realistic([width, height], insets))) {
    for (const options of configurations) {
      const label = `${JSON.stringify(options)} on ${width}x${height} with ${JSON.stringify(insets)}`;
      test(`full screen, no overlaps, clear of the safe area: ${label}`, () => {
        const screen = screenFit(width, height, insets), l = padLayout({ ...options, screen }), [w, h] = screen.size;
        const list = shapes(l).filter((s) => !(options.analog && !options.complete && s.name === "left stick" && false));
        // A classic pad with a stick puts the stick where the D-pad would be: one control, not two.
        for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
          const hit = overlaps(list[i], list[j]);
          assert.equal(hit, null, `${list[i].name} overlaps ${list[j].name} at ${hit}`);
        }
        // Every control stays inside the screen and clear of the keep-outs.
        for (const s of list.filter((s) => s.name !== "L" && s.name !== "R")) {
          for (let x = s.box[0]; x <= s.box[2]; x += 2) for (let y = s.box[1]; y <= s.box[3]; y += 2) {
            if (!s.inside([x, y])) continue;
            assert.ok(x >= screen.side - EPSILON && x <= w - screen.side + EPSILON, `${s.name} clears the sides at ${x},${y}`);
            assert.ok(y >= 0 && y <= h - screen.bottom + EPSILON, `${s.name} clears the bottom at ${x},${y}`);
          }
        }
        // Every target is reachable from the screen.
        const viewport = padViewport(width, height, l);
        near(viewport.scale, screen.scale, "the pad fills its box");
        for (const target of padTargets(l)) {
          const point = target.center, bounds = { left: 31, top: 47, width, height };
          const client = [bounds.left + point[0] * viewport.scale, bounds.top + point[1] * viewport.scale];
          assert.equal(hitPad(l, padPoint(...client, bounds, viewport))?.id, target.id, `${label} reaches ${target.id}`);
          assert.ok(point[0] >= 0 && point[0] <= w && point[1] >= 0 && point[1] <= h, `${target.id} is on screen`);
        }
      });
    }
  }
}

for (const options of configurations) {
  test(`configuration and every target remain reachable: ${JSON.stringify(options)}`, () => {
    const l = padLayout({ ...options, screen: screenFit(874, 402) }), targets = padTargets(l);
    const twoButtons = options.twoButtons && !options.complete;
    const hasStick = options.complete || options.analog;
    assert.deepEqual(FACE_IDS, ["face.north", "face.east", "face.south", "face.west"]);
    assert.equal(l.twoButtons, twoButtons);
    assert.equal(l.hasDpad, options.complete || !options.analog);
    assert.equal(Boolean(l.leftStick), hasStick);
    assert.equal(Boolean(l.rightStick), options.complete);
    if (twoButtons) {
      nearPoint(l.faces[1], [l.face[0] + 62, l.face[1] - 40], "two-button east");
      nearPoint(l.faces[2], [l.face[0] - 62, l.face[1] + 40], "two-button south");
      near(l.faceRadius, 46 * 1.18, "two-button face radius");
    }
    const expected = [
      ...(twoButtons ? ["face.east", "face.south"] : FACE_IDS),
      "options", "menu.select", "menu.start", "shoulder.left", "shoulder.right",
      ...(l.hasDpad ? ["dpad"] : []),
      ...(hasStick ? ["stick.left"] : []),
      ...(options.complete ? ["stick.right",
        "trigger.left", "trigger.right"] : []),
    ];
    assert.deepEqual(targets.map(target => target.id).sort(), expected.sort());
    for (const target of targets) {
      assert.equal(hitPad(l, target.center)?.id, target.id, `${target.id} is reachable`);
      const kind = target.id === "options" ? "menu" : target.id === "dpad" ? "dpad"
        : ["stick.left", "stick.right"].includes(target.id) ? "stick"
          : target.id.startsWith("shoulder.") || (target.id.startsWith("trigger.") && l.triggerStyle === "stacked") ? "shoulder" : "button";
      assert.equal(target.kind, kind, `${target.id} dispatches the correct input kind`);
    }
    assert.equal(hitPad(l, [l.width / 2, l.height - 2]), null, "the bare shell is not a control");
  });
}

test("menu and pill touch rectangles are disjoint, with slop bounded by neighbours", () => {
  for (const complete of [false,true]) for(const size of SCREENS) {
    const l=padLayout({complete,screen:screenFit(...size)}),targets=padTargets(l);
    const small=targets.filter(t=>["options","menu.select","menu.start"].includes(t.id));
    for(const t of small){
      const [x,y,w,h]=t.rect;
      assert.ok(h*l.screen.scale>=44-1e-7,"vertical slop reaches 44px");
      assert.equal(hitPad(l,t.center)?.id,t.id);
      for(const other of small.filter(o=>o!==t)){
        const [a,b,c,d]=other.rect;
        assert.ok(Math.min(x+w,a+c)-Math.max(x,a)<=1e-8 || Math.min(y+h,b+d)-Math.max(y,b)<=1e-8,"no shared menu/pill area");
      }
    }
    for(const t of targets.filter(t=>t.kind==='stick')){
      assert.equal(hitPad(l,[t.center[0]+l.well*.62,t.center[1]+l.well*.67])?.id,t.id,'the old L3/R3 corner moves the stick');
      assert.ok(!targets.some(o=>o.id===t.id+'.press'),'clicks use the stick gesture, not a separate rectangle');
    }
  }
});

test("shoulder strips reach the edges and keep clear of the wells and face dish", () => {
  for (const options of configurations) for (const size of SCREENS) for (const insets of INSETS.filter(i=>realistic(size,i))) {
    const l=padLayout({...options,screen:screenFit(...size,insets)});
    for (const left of [true,false]) for (const trigger of l.triggers&&l.triggerStyle==="stacked"?[false,true]:[false]) {
      const id=`${trigger?"trigger":"shoulder"}.${left?"left":"right"}`;
      const [x,y,w,h]=shoulderHit(l,left,trigger),px=left?4:l.width-4,py=(Math.max(0,y)+y+h)/2;
      assert.equal(hitPad(l,[px,py])?.id,id,`${id} at the edge`);
      for(const [c,r] of [[l.face,l.dish],...[l.leftStick,l.rightStick].filter(Boolean).map(c=>[c,l.well])]) {
        const dx=Math.max(x-c[0],c[0]-x-w,0),dy=Math.max(y-c[1],c[1]-y-h,0);
        assert.ok(Math.hypot(dx,dy)>=r,`${id} clears dish/well on ${size}`);
      }
    }
  }
});

// Sample the very path the painter uses, rather than substitute a bounding rectangle for it.
function silhouette(l) {
  const contours=[];let points=[],at;
  const p={
    moveTo(x,y){points=[];contours.push(points);at=[x,y];points.push(at);},lineTo(x,y){at=[x,y];points.push(at);},closePath(){},
    arc(x,y,r,a,b){for(let d=a;d<b;d+=Math.PI/720)this.lineTo(x+r*Math.cos(d),y+r*Math.sin(d));this.lineTo(x+r*Math.cos(b),y+r*Math.sin(b));},
    bezierCurveTo(ax,ay,bx,by,x,y){const start=at;for(let i=1;i<=160;i++){const t=i/160,u=1-t;this.lineTo(u*u*u*start[0]+3*u*u*t*ax+3*u*t*t*bx+t*t*t*x,u*u*u*start[1]+3*u*u*t*ay+3*u*t*t*by+t*t*t*y);}},
    roundRect(x,y,w,h,r){this.moveTo(x+r,y);this.lineTo(x+w-r,y);this.arc(x+w-r,y+r,r,-Math.PI/2,0);this.lineTo(x+w,y+h-r);this.arc(x+w-r,y+h-r,r,0,Math.PI/2);this.lineTo(x+r,y+h);this.arc(x+r,y+h-r,r,Math.PI/2,Math.PI);this.lineTo(x,y+r);this.arc(x+r,y+r,r,Math.PI,Math.PI*1.5);}
  };
  traceBody(l,p);
  return ([x,y])=>contours.some(points=>{let inside=false;for(let i=0,j=points.length-1;i<points.length;j=i++){const [a,b]=points[i],[c,d]=points[j];if((b>y)!==(d>y)&&x<(c-a)*(y-b)/(d-b)+a)inside=!inside;}return inside;});
}
for(const size of [[874,402],[915,412],[667,375]])test(`controls stay on the silhouette and forgiving targets remain near it: ${size}`,()=>{
  for(const options of [...configurations,{console:true}]) {
    const l=padLayout({...options,screen:screenFit(...size,size[0]>800?INSETS[2]:{})}),inside=silhouette(l);
    for(const control of shapes(l))for(let x=control.box[0];x<=control.box[2];x+=5)for(let y=control.box[1];y<=control.box[3];y+=5)if(control.inside([x,y]))assert.ok(inside([x,y])||inside([x+.002,y+.002])||inside([x-.002,y-.002]),`${control.name} outside ${JSON.stringify(options)} at ${x},${y}`);
    for(const target of padTargets(l).filter(t=>!t.rect)) {
      const points=target.radius?Array.from({length:72},(_,i)=>polar(target.center,target.radius-0.002,i*5)):targetExtrema(target);
      for(const point of points)assert.ok(inside(point)||edgeDistance(bodyPolygon(l),point)<=14,`${target.id} touch target outside ${JSON.stringify(options)} at ${point}`);
    }
  }
});

const directions = [
  [0, [15]], [45, [15, 13]], [90, [13]], [135, [13, 14]],
  [180, [14]], [225, [14, 12]], [270, [12]], [315, [12, 15]],
];

test("dpad maps all eight directions and both sides of each octant boundary", () => {
  for (const complete of [false, true]) {
    const l = padLayout({ complete });
    for (const [angle, expected] of directions) {
      for (const offset of [-22.499, 0, 22.499]) {
        const point = polar(l.dpad, l.arm * 0.8, angle + offset);
        assert.deepEqual(dpadDirections(point, l.dpad, l.arm), expected,
          `${l.kind} direction ${angle + offset}`);
      }
    }
  }
});

test("dpad deadzone is radial and ends at 20% of arm length", () => {
  const center = [73, -41], arm = 100;
  assert.deepEqual(dpadDirections(center, center, arm), []);
  for (const [angle, expected] of directions) {
    assert.deepEqual(dpadDirections(polar(center, 19.999, angle), center, arm), [],
      `inside deadzone at ${angle} degrees`);
    assert.deepEqual(dpadDirections(polar(center, 20.001, angle), center, arm), expected,
      `outside deadzone at ${angle} degrees`);
  }
  for (const [offset, expected] of [
    [[20, 0], [15]], [[0, 20], [13]], [[-20, 0], [14]], [[0, -20], [12]],
  ]) {
    assert.deepEqual(dpadDirections([center[0] + offset[0], center[1] + offset[1]], center, arm),
      expected, "the exact deadzone boundary is active");
  }
});

test("stick keeps small motion and clamps radially without changing direction", () => {
  const center = [120, -80], travel = 40;
  const cases = [
    [[0, 0], [0, 0]], [[0.04, -0.04], [0.001, -0.001]],
    [[12, 16], [0.3, 0.4]], [[24, 32], [0.6, 0.8]],
    [[40, 0], [1, 0]], [[-80, 0], [-1, 0]], [[0, 40], [0, 1]], [[0, -80], [0, -1]],
  ];
  for (const x of [-1, 1])
    for (const y of [-1, 1])
      cases.push([[x * 120, y * 160], [x * 0.6, y * 0.8]]);
  for (const [offset, expected] of cases) {
    const point = [center[0] + offset[0], center[1] + offset[1]];
    const vector = stickVector(point, center, travel);
    nearPoint(vector, expected, `stick offset ${offset}`);
    assert.ok(Math.hypot(...vector) <= 1 + EPSILON, "the stick stays within the unit circle");
  }
});

test("padPoint removes bounds, viewport offset and scale without a turn", () => {
  const bounds = { left: 17, top: 29, width: 600, height: 300 };
  const viewport = { x: 14, y: 27, scale: 0.5 };
  nearPoint(padPoint(91, 96, bounds, viewport), [120, 80], "default turn");
  nearPoint(padPoint(17, 29, bounds, viewport, 0), [-28, -54], "top-left bounds");
  nearPoint(padPoint(617, 329, bounds, viewport, 0), [1172, 546], "bottom-right bounds");
});

test("padPoint handles 90 and -90 degree turns using non-square screen bounds", () => {
  const bounds = { left: 17, top: 29, width: 300, height: 600 };
  const viewport = { x: 14, y: 27, scale: 0.5 };
  for (const [turn, client, expected] of [
    [90, [250, 103], [120, 80]], [-90, [84, 555], [120, 80]],
    [90, [317, 29], [-28, -54]], [-90, [17, 629], [-28, -54]],
    [90, [17, 629], [1172, 546]], [-90, [317, 29], [1172, 546]],
  ]) {
    nearPoint(padPoint(...client, bounds, viewport, turn), expected, `turn ${turn}, client ${client}`);
  }
});


const boundedConfigs=[{complete:true,triggerStyle:"inner"},{complete:true,triggerStyle:"stacked"},
  ...[{}, {analog:true}, {twoButtons:true}].flatMap(c=>["inner","stacked"].map(triggerStyle=>({...c,triggerStyle}))),{console:true}];
for(const size of boundedScreens)for(const insets of screenInsets(size))test(`bounded hardware and plastic clearance: ${size}, safe ${!!insets.left}`,()=>{
  for(const options of boundedConfigs){
    const l=padLayout({...options,screen:screenFit(...size,insets)}),pts=samplePath(p=>traceBody(l,p));
    const prefix=`${JSON.stringify(options)} on ${size}, safe ${!!insets.left}`;
    const bounds=l.bounds;
    for(const outline of [pts,...(l.kind==="console"?[]:[true,false].flatMap(left=>
      (l.triggers&&l.triggerStyle==="stacked"?[false,true]:[false]).map(trigger=>samplePath(p=>traceShoulder(l,p,left,trigger)))))]){
      for(const [x,y]of outline){assert.ok(x>=bounds.left-1e-6&&x<=bounds.right+1e-6&&y>=BODY_MARGIN-1e-6&&y<=bounds.bottom+1e-6,`${prefix}: outline outside at ${x},${y}`);}
    }
    assert.ok(bodyOutlineLength(l)>l.width*1.5,`${prefix}: effects follow a complete outline`);
    const controls=[['face dish',circlePoints(l.face,l.dish)],['menu',circlePoints(l.menu,l.menuRadius)],
      ...(l.hasDpad?[["D-pad",circlePoints(l.dpad,l.recess)]]:[]),
      ...[l.leftStick,l.rightStick].flatMap((c,i)=>c?[[`stick ${i}`,circlePoints(c,l.well)]]:[]),
      ['LCD',rectPoints({x:l.lcd[0],y:l.lcd[1],w:l.lcd[2],h:l.lcd[3]},18)],
      ...[['select',l.select],['start',l.start]].map(([id,c])=>[id,pillPoints(c,l.pillLength,l.pillThickness,PILL_ANGLE)])];
    // The paired face recesses can extend a little beyond the circular dish.
    for(const [a,b]of l.twoButtons?[[l.faces[2],l.faces[1]]]:[[l.faces[3],l.faces[0]],[l.faces[2],l.faces[1]]]){
      const c=[(a[0]+b[0])/2,(a[1]+b[1])/2],d=Math.hypot(b[0]-a[0],b[1]-a[1]),angle=Math.atan2(b[1]-a[1],b[0]-a[0])*180/Math.PI;
      controls.push(['face recess',pillPoints(c,d+l.faceRadius*2.5,l.faceRadius*2.5,angle)]);
    }
    if(l.triggers&&l.triggerStyle==="inner")for(const left of [true,false]){
      const t=innerTrigger(l,left);controls.push([left?'L2 recess':'R2 recess',pillPoints(t.center,t.length+12,t.thickness+12,t.angle)]);
    }
    for(const [name,points]of controls)for(const point of points){
      assert.ok(polygonInside(pts,point),`${prefix}: ${name} outside at ${point}`);
      assert.ok(edgeDistance(pts,point)>=PLASTIC_CLEARANCE-.08,`${prefix}: ${name} has less than 6 units of plastic at ${point}`);
    }
    const list=shapes(l);
    for(let i=0;i<list.length;i++)for(let j=i+1;j<list.length;j++)assert.equal(overlaps(list[i],list[j]),null,`${prefix}: ${list[i].name} / ${list[j].name}`);
    for(const target of padTargets(l))assert.equal(hitPad(l,target.center)?.id,target.id,`${prefix}: reachable ${target.id}`);
  }
});

test('direction targets reach 44px and share no rectangular area',async()=>{
  const {dpadTargets}=await import('../web/gamepad-layout.mjs');
  for(const complete of [false,true])for(const size of SCREENS){
    const l=padLayout({complete,screen:screenFit(...size)}),targets=dpadTargets(l);
    for(let i=0;i<targets.length;i++){
      const a=targets[i];assert.ok(a.width*l.screen.scale>=44-1e-7&&a.height*l.screen.scale>=44-1e-7);
      for(const b of targets.slice(i+1))assert.ok(Math.abs(a.center[0]-b.center[0])>=(a.width+b.width)/2-1e-7||Math.abs(a.center[1]-b.center[1])>=(a.height+b.height)/2-1e-7);
      assert.equal(hitPad(l,a.center)?.kind,'dpad');
    }
  }
});
test('key slop grows to 44px and stops at neighbouring keys',async()=>{
  const {touchRects}=await import('../web/touch-layout.mjs');
  const keys=[[10,10,30,30],[60,10,30,30],[10,60,80,30]],hits=touchRects(keys,44,[0,0,100,100],8);
  for(let i=0;i<hits.length;i++){
    const [x,y,w,h]=hits[i];assert.ok(w>=44&&h>=44);
    for(const [a,b,c,d]of hits.slice(i+1))assert.ok(Math.min(x+w,a+c)<=Math.max(x,a)||Math.min(y+h,b+d)<=Math.max(y,b));
  }
  const packed=touchRects([[0,0,30,30],[34,0,30,30]],44,[0,0,64,44]);
  assert.ok(packed.every(r=>r[2]<44),'crowded keys remain constrained instead of sharing slop');
});

test('slop does not waste an asymmetric gap when both neighbours can reach 44px',async()=>{
  const {touchRects}=await import('../web/touch-layout.mjs');
  const hits=touchRects([[190,42,40,40],[248,50,60,24]],62,[0,0,940,460]);
  assert.ok(hits.every(r=>r[2]>=62&&r[3]>=62));
  assert.ok(hits[0][0]+hits[0][2]<=hits[1][0]);
});

test("menus: four directions, and a thumb rocking up and down never presses left or right", () => {
  const center = [100, 100], arm = 50, at = (deg) => polar(center, 30, deg);
  const source = {}, pressed = new Set();
  for (const deg of [-90, -100, -120, -140, -160, 180, 160, 140, 120, 100, 90])
    for (const d of menuDirections(dpadDirections(at(deg), center, arm, { fourWay: true }), source)) pressed.add(d);
  assert.deepEqual([...pressed].sort(), [12, 13], "rocking from up to down left of centre crosses the left side");
  assert.deepEqual(menuDirections(dpadDirections(at(140), center, arm, { fourWay: true }), {}), [14], "a fresh finger changes a setting, even near the diagonal");
  assert.deepEqual(dpadDirections(at(-135), center, arm), [14, 12], "play keeps its diagonals");
  assert.equal(dpadDirections(at(-135), center, arm, { fourWay: true }).length, 1);
});

// Kaan, 11 November 2026: the body curves inward only a little, like a real pad, never into a deep
// dip or a pinched waist; and on a tablet it keeps a real pad's proportions instead of stretching
// its grips to the screen's height.
import { padScreenFit, PAD_MIN_ASPECT, TOP_DIP, WAIST_RISE, MOST_DIP, MOST_RISE, shoulderFlap } from "../web/gamepad-layout.mjs";
import { partsLayout } from "../web/gamepad-parts.mjs";
const SHAPE_LAYOUTS = [{}, {complete: true}, {complete: true, triggerStyle: "stacked"}, {analog: true}, {twoButtons: true},
  {parts: {left: "buttons-9", right: "buttons-9", shoulders: "lr-triggers"}}, {parts: {left: "stick-buttons", right: "stick-dpad", shoulders: "lr-triggers"}},
  {parts: {left: "dpad", right: "buttons-6", shoulders: "none"}}, {parts: {left: "dpad", right: "dpad", shoulders: "lr"}}];
const TABLETS = [[1376, 1032, {bottom: 20}], [1194, 834, {bottom: 20}], [1133, 744, {bottom: 20}], [1024, 768, {}], [1280, 800, {}], [1200, 800, {}], [1180, 820, {bottom: 20}]];

test('the edges between the grips curve inward gently: a shallow dip on top, a shallow arch below', () => {
  for (const [w, h] of [...boundedScreens, ...TABLETS]) for (const insets of [{}, {left: 47, right: 47, bottom: 21}]) for (const options of SHAPE_LAYOUTS) {
    const l = padLayout({...options, screen: padScreenFit(w, h, insets)}), [left, right] = l.grips, b = l.bounds, mid = l.width / 2;
    const where = `${w}x${h} ${JSON.stringify(options)} ${JSON.stringify(insets)}`;
    // A third of the old dip at most (14 units on a phone), a quarter of the old waist (62).
    assert.ok(l.topDip - left.peak[1] <= 14 / 3, `${where}: the top dips ${l.topDip - left.peak[1]}`);
    assert.ok(l.topDip >= left.peak[1], `${where}: the top never bulges up`);
    assert.ok(b.bottom - l.waist <= 62 / 4, `${where}: the waist rises ${b.bottom - l.waist}`);
    // The outline between the grips: never above the peaks' line plus the dip, never below the
    // bounds, and its slope stays gentle everywhere (no notch walls).
    const pts = samplePath(p => traceBody(l, p), 256);
    const between = (from, to) => pts.filter(([x]) => x > Math.min(from, to) + 1 && x < Math.max(from, to) - 1);
    const top = between(left.peak[0], right.peak[0]).filter(([, y]) => y < (left.side[1] + b.bottom) / 2);
    const bottom = between(left.base[0], right.base[0]).filter(([, y]) => y > (left.side[1] + b.bottom) / 2);
    for (const [, y] of top) assert.ok(y >= left.peak[1] - 1e-6 && y <= l.topDip + 1e-6, `${where}: top edge at ${y}`);
    for (const [, y] of bottom) assert.ok(y <= b.bottom + 1e-6 && y >= l.waist - 1e-6, `${where}: bottom edge at ${y}`);
    for (const edge of [top, bottom]) {
      const sorted = [...edge].sort((p, q) => p[0] - q[0]);
      for (let i = 1; i < sorted.length; i++) { const dx = sorted[i][0] - sorted[i - 1][0]; if (dx > .5) assert.ok(Math.abs(sorted[i][1] - sorted[i - 1][1]) / dx < .12, `${where}: steep edge near x=${sorted[i][0]}`); }
    }
    assert.ok(Math.abs(l.topDip - left.peak[1] - Math.min(MOST_DIP, Math.abs(right.peak[0] - left.peak[0]) * TOP_DIP)) < 1e-9 && Math.abs(mid - (left.peak[0] + right.peak[0]) / 2) < 120, where);
    assert.ok(b.bottom - l.waist >= Math.min(Math.abs(right.base[0] - left.base[0]) * WAIST_RISE, MOST_RISE) - 2.5, `${where}: the arch is still there`);
  }
});

test('on a tablet the pad keeps a real gamepad proportion, fills the width and sits centred', () => {
  for (const [w, h, insets] of TABLETS) for (const options of SHAPE_LAYOUTS) {
    const fit = padScreenFit(w, h, insets), l = padLayout({...options, screen: fit}), v = padViewport(w, h, l);
    const where = `${w}x${h} ${JSON.stringify(options)}`;
    assert.ok(Math.abs(fit.size[0] / fit.size[1] - PAD_MIN_ASPECT) < 1e-9, `${where}: a 16:9 canvas`);
    assert.ok(Math.abs(fit.size[0] * v.scale - w) < 1e-6, `${where}: fills the width`);
    assert.ok(v.y > 0 && Math.abs(v.y * 2 + fit.size[1] * v.scale - h) < 1e-6, `${where}: centred`);
    // The body with its shoulders: between about 1.55 and 2.1 wide per unit of height.
    const pts = samplePath(p => traceBody(l, p)), xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    const flaps = l.shoulderRow === "none" ? [] : [true, false].map(left => shoulderFlap(l, left).top);
    const aspect = (Math.max(...xs) - Math.min(...xs)) / (Math.max(...ys) - Math.min(...ys, ...flaps));
    assert.ok(aspect >= 1.55 && aspect <= 2.1, `${where}: body ${aspect.toFixed(2)} wide per unit of height`);
    // A taller tablet only adds empty glass: the pad is the 16:9 phone's pad, scaled.
    const phone = padLayout({...options, screen: padScreenFit(16 * 50, 9 * 50)});
    assert.deepEqual([l.lcd, l.select, l.start, l.grips], [phone.lcd, phone.select, phone.start, phone.grips], `${where}: same pad as a 16:9 phone`);
  }
  // The home indicator falls in the glass below the centred pad: no bottom keep-out there.
  assert.equal(padScreenFit(1376, 1032, {bottom: 20}).bottom, 8);
  // The console menu still fills the screen; its height goes to its own screen.
  const menu = padScreenFit(1376, 1032, {}, true);
  assert.ok(Math.abs(menu.size[1] - 940 * 1032 / 1376) < 1e-9 && menu.offset === 0);
});

test('phones (16:9 and wider) keep the fit they had: the full screen, no offset', () => {
  for (const [w, h] of boundedScreens.filter(([w, h]) => w / h >= PAD_MIN_ASPECT)) for (const insets of [{}, {left: 47, right: 47, bottom: 21}]) {
    const old = screenFit(w, h, insets), fit = padScreenFit(w, h, insets);
    assert.deepEqual(fit, {...old, offset: 0}, `${w}x${h}`);
    assert.ok(Math.abs(old.scale - h / old.size[1]) < 1e-9, `${w}x${h}: fills the height`);
  }
  assert.equal(partsLayout({left: "dpad", right: "buttons-4", shoulders: "lr"}, {screen: padScreenFit(1376, 1032)}).screen.size[1].toFixed(2), "528.75");
});

test("the scan cartridge clears both shoulder rows and the display without moving the keys", () => {
  const screens = [...boundedScreens, ...TABLETS, [568,240], [568,320], [667,331], [740,360], [844,390], [932,430]];
  const layouts = SHAPE_LAYOUTS.filter(l => !l.parts);
  for (const size of screens) for (const insets of screenInsets(size)) for (const layout of layouts) {
    const screen = padScreenFit(size[0], size[1], insets);
    const options = { ...layout, screen }, { home: k, ...pad } = scanPadLayout(options);
    assert.deepEqual(pad, padLayout(options), "display, keys and labels keep their normal positions and sizes");
    assert.ok(Math.abs(k.x + k.w / 2 - pad.width / 2) < 1e-9);
    assert.equal(k.y, Math.max(10, pad.topDip - 42));
    assert.ok(Math.abs(k.y + k.h - pad.topDip - 10) < 1e-9);
    assert.ok(k.y + k.h + 5 < pad.lcd[1], "even when pressed");
    assert.ok(k.hitHeight >= 40 && k.hitHeight < screen.offset + pad.lcd[1] * screen.scale);
    let width = 172;
    for (const trigger of pad.triggers && pad.triggerStyle === "stacked" ? [false, true] : [false]) {
      const left = shoulderFlap(pad, true, trigger).innerX, right = shoulderFlap(pad, false, trigger).innerX;
      assert.ok(k.x > left && k.x + k.w < right);
      width = Math.min(width, right - left - 24);
    }
    assert.equal(k.w, width);
  }
});

test("both Practice layouts leave the glass and brand free", () => {
  for (const [w,h,side,bottom,dpr] of [[568,320,0,0,2],[667,375,0,0,3],[812,375,59,21,3],[874,402,0,0,3],[1024,768,0,0,2]]) {
    const screen = padScreenFit(w, h, { left: side, bottom });
    for (const sticks of [false,true]) {
      const l = practicePadLayout(screen, dpr, sticks), f = l.bezel;
      assert.equal(Math.round(l.glass.w * screen.scale * dpr), 192 * l.z);
      assert.ok(l.dpad[0] + l.recess < f.x && l.menu[1] > f.y + f.h + l.menuRadius);
      assert.ok(l.brand[1] - 10 > l.menu[1] + 40 && l.brand[1] + 10 < l.bounds.bottom);
      assert.equal(padTargets(l).some(t => t.kind === "shoulder"), false);
      for (const [i,c] of l.faces.entries()) if (c) {
        assert.ok(c[0] - l.faceRadius >= f.x + f.w && c[0] + l.faceRadius < l.bounds.right);
        assert.equal(hitPad(l,c)?.id, FACE_IDS[i]);
        if (sticks) assert.ok(c[1] + l.faceRadius < l.rightStick[1] - l.well);
      }
      // Kaan, 31 December 2026: not crammed at 45 degrees. A tall diamond (60 to 70 degrees) with
      // room for a thumb between any two keys, and touch areas far larger than the keys that never meet.
      const keys = l.faces.filter(Boolean), touch = padTargets(l).filter(t => FACE_IDS.includes(t.id));
      for (const [i,a] of keys.entries()) for (const b of keys.slice(i+1)) assert.ok(Math.hypot(a[0]-b[0], a[1]-b[1]) >= 2*l.faceRadius + 24);
      for (const [i,a] of touch.entries()) {
        assert.ok(a.radius >= l.faceRadius * 1.3 - 1e-6);
        for (const b of touch.slice(i+1)) assert.ok(Math.hypot(a.center[0]-b.center[0], a.center[1]-b.center[1]) > a.radius + b.radius);
      }
      if (!sticks) {
        const [north,east,south,west] = l.faces, lean = (a, b) => Math.atan2(Math.abs(a[1]-b[1]), Math.abs(a[0]-b[0])) * 180 / Math.PI;
        for (const side of [[north,east],[east,south],[south,west],[west,north]]) assert.ok(lean(...side) >= 60 && lean(...side) <= 70, lean(...side));
        // The oval dish holds both grooves, leaves plastic beside the picture's frame and inside the
        // outline, and mirrors the D-pad's well: as wide, and as far from the edge.
        const half = l.dish + l.rise - l.spread, groove = l.faceRadius * 1.25;
        assert.ok(l.spread + groove <= l.dish && l.rise + groove <= half);
        assert.ok(l.face[0] - l.dish >= f.x + f.w + 1.5, `${l.face[0] - l.dish - f.x - f.w}`);
        assert.ok(l.face[1] - half > l.bounds.top + 40 && l.face[1] + half < l.bounds.bottom - 24);
        assert.equal(l.dish, l.recess);
        assert.ok(Math.abs(l.bounds.right - l.face[0] - (l.dpad[0] - l.bounds.left)) < 1e-6);
      }
    }
  }
});
