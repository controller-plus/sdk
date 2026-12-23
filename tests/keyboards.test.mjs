import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as keyboards from "../src/keyboards.mjs";

const { LAYOUTS, layoutFor, keyRows, applyKey, textOf } = keyboards;
const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const split = (text) => Array.from(segmenter.segment(text), ({ segment }) => segment);
const cp = (...points) => String.fromCodePoint(...points);
const char = (text) => ({ kind: "char", text });
const press = (text, state = { text: "" }, options) => Array.from(text).reduce((s, c) => applyKey(s, char(c), options), state);
const keys = (id, options) => keyRows(id, options).rows.flat();
const find = (id, text, options) => keys(id, options).find((key) => key.kind === "char" && key.text === text);
const letters = (id) => new Set(["letters", "symbols"].flatMap((page) => keys(id, { charset: "letters", page }))
  .filter((key) => key.kind === "char").flatMap((key) => [key.text, ...(key.alt || [])]));

test("the module exports exactly the requested API and all 90 layouts", () => {
  assert.deepEqual(Object.keys(keyboards).sort(), ["LAYOUTS", "applyKey", "keyRows", "layoutFor", "textOf"].sort());
  const expected = "en tr de fr es pt it nl sv no da fi pl cs sk hu ro hr sl sr-Latn lt lv et is ga cy mt vi id ms tl sw ha yo az uz-Latn en-dvorak en-colemak en-workman en-qwertz en-azerty tr-x-f fr-CA de-CH cs-qwerty sk-qwerty af ca eu gl bs sq eo fo mi ku lb gd br ru uk be bg sr mk kk ky mn el he ar fa ur hy ka hi mr ne or bn ta te gu pa kn ml th ko ja zh".split(" ");
  assert.deepEqual(LAYOUTS.map(({ id }) => id).sort(), expected.sort());
  assert.equal(new Set(LAYOUTS.map(({ id }) => id)).size, LAYOUTS.length);
  assert(Object.isFrozen(LAYOUTS));
  for (const layout of LAYOUTS) {
    assert(Object.isFrozen(layout));
    assert(layout.name && layout.nativeName);
    assert.match(layout.script, /^[A-Z][a-z]{3}$/);
    assert(["ltr", "rtl"].includes(layout.direction));
  }
  assert.equal(LAYOUTS.find(({ id }) => id === "zh").needsCandidates, true);
  assert(LAYOUTS.filter(({ id }) => id !== "zh").every((layout) => !layout.needsCandidates));
});

test("every charset, page and shift has nonempty, aligned rows and single-grapheme characters", () => {
  for (const layout of LAYOUTS) for (const charset of ["letters", "text", "digits"]) {
    for (const page of ["letters", "symbols"]) for (const shift of [false, true]) {
      const label = `${layout.id}/${charset}/${page}/${shift}`;
      const result = keyRows(layout.id, { charset, page, shift });
      assert.equal(result.id, layout.id, label);
      assert.equal(result.direction, layout.direction, label);
      assert(result.rows.length > 0, label);
      assert.deepEqual(result.pages[0], "letters", label);
      assert(result.pages.every((p) => ["letters", "symbols"].includes(p)), label);
      const widths = [];
      for (const row of result.rows) {
        assert(row.length > 0, label);
        widths.push(row.reduce((sum, key) => sum + (key.width ?? 1), 0));
        for (const key of row) {
          assert(["char", "shift", "delete", "space", "enter", "page", "language"].includes(key.kind), label);
          if (key.kind === "char") {
            assert.deepEqual(Object.keys(key).sort(), key.alt ? ["alt", "kind", "text"] : ["kind", "text"], label);
            assert.equal(split(key.text).length, 1, `${label}: ${JSON.stringify(key.text)}`);
            assert(key.text.isWellFormed(), label);
            for (const alternate of key.alt || []) {
              assert.equal(split(alternate).length, 1, `${label}: alternate ${JSON.stringify(alternate)}`);
              assert(alternate.isWellFormed(), label);
            }
            if (charset === "letters" && !["゛", "゜"].includes(key.text)) assert(!/[\p{N}\p{P}\p{S}\s]/u.test(key.text), label);
          } else {
            assert.deepEqual(Object.keys(key).sort(), ["kind", "width"], label);
            assert(Number.isFinite(key.width) && key.width > 0, label);
          }
        }
      }
      assert(Math.max(...widths) - Math.min(...widths) <= 0.5, `${label}: ${widths}`);
      assert(result.rows.flat().some((key) => key.kind === "delete"), label);
      assert(result.rows.flat().some((key) => key.kind === "enter"), label);
      if (charset === "letters") assert(!result.rows.flat().some((key) => key.kind === "space"), label);
      if (charset === "text") {
        assert(result.rows.flat().some((key) => key.kind === "space"), label);
        assert(result.rows.flat().some((key) => key.kind === "page"), label);
      }
    }
  }
});

test("digits use a phone-style 3 by 4 pad in every layout", () => {
  for (const layout of LAYOUTS) {
    const result = keyRows(layout.id, { charset: "digits", shift: true, page: "symbols" });
    assert.deepEqual(result.rows.map((row) => row.map((key) => key.text || key.kind)), [
      ["1", "2", "3"], ["4", "5", "6"], ["7", "8", "9"], ["delete", "0", "enter"],
    ]);
    assert.deepEqual(result.pages, ["letters"]);
  }
});

test("common letter arrangements, language-specific letters, and alternates are reachable", () => {
  const firstRow = (id) => keyRows(id, { charset: "letters" }).rows[0].filter((key) => key.kind === "char").map((key) => key.text).join("");
  assert.equal(firstRow("en"), "qwertyuiop");
  assert.equal(firstRow("de"), "qwertzuiopü");
  assert.equal(firstRow("fr"), "azertyuiop");
  assert.equal(firstRow("tr"), "qwertyuıopğü");
  assert.equal(firstRow("ko"), "ㅂㅈㄷㄱㅅㅛㅕㅑㅐㅔ");
  const required = {
    tr: "ğüşıiöç", de: "äöüß", es: "ñ", pt: "ç", sv: "åäö", no: "åæø", da: "åæø", fi: "åäö",
    pl: "ąćęłńóśźż", cs: "áčďéěíňóřšťúůýž", sk: "áäčďéíĺľňóôŕšťúýž", hu: "áéíóöőúüű", ro: "ăâîșț",
    hr: "čćđšž", sl: "čšž", "sr-Latn": "čćđšž", lt: "ąčęėįšųūž", lv: "āčēģīķļņšūž", et: "õäöü", is: "áðéíóúýþæö",
    ga: "áéíóú", cy: "âêîôûŵŷ", mt: "ċġħż", ha: "ɓɗƙƴ", yo: "ẹọṣ", az: "əğüşıiöç", "uz-Latn": "ʻ",
    ru: "ёъыэ", uk: "ґєії", be: "ёўі", bg: "ъьщѝ", sr: "љњђћџј", mk: "ѓќѕљњџј", kk: "әіңғүұқөһ", ky: "ңөү", mn: "өү",
    ar: "ابتثجحخدذرزسشصضطظعغفقكلمنهوي", fa: "پچژگکی", ur: "ٹڈڑںھہے",
    hy: "աբգդեզէըթժիլխծկհձղճմյնշոչպջռսվտրցւփքօֆև",
    ka: "აბგდევზთიკლმნოპჟრსტუფქღყშჩცძწჭხჯჰ",
    th: "กขฃคฅฆงจฉชซฌญฎฏฐฑฒณดตถทธนบปผฝพฟภมยรลวศษสหฬอฮ",
  };
  for (const [id, alphabet] of Object.entries(required)) for (const letter of alphabet) assert(letters(id).has(letter), `${id}: missing ${letter}`);
  assert(find("vi", "a").alt.includes("ặ"));
  assert(find("vi", "o").alt.includes("ỡ"));
  assert(find("vi", "u").alt.includes("ự"));
  assert(find("yo", "e").alt.includes(cp(0x1eb9, 0x301)));
  assert(find("zh", "u").alt.includes("ǜ"));
});

test("text symbols include numbers and punctuation; letters mode excludes the symbol page", () => {
  const available = new Set(keys("en", { page: "symbols" }).map((key) => key.text));
  for (const text of "0123456789@.,'\"?!:;-_+/\\()[]{}") {
    assert(available.has(text), `Missing text symbol ${text}`);
  }
  assert.deepEqual(keyRows("en", { charset: "letters", page: "symbols" }).pages, ["letters"]);
  assert.equal(keyRows("en", { charset: "letters", page: "symbols" }).rows[0][0].text, "q");
  assert(keys("he").some((key) => key.text === ","));
  assert(keys("ar").some((key) => key.text === "،"));
});

test("language resolution handles regions, script precedence, aliases, extensions and fallback", () => {
  const examples = [
    ["en-US", "en"], ["en-dvorak", "en-dvorak"], ["en-unknown", "en"], ["tr-x-f", "tr-x-f"], ["fr-CA", "fr-CA"], ["fr-Latn-CA", "fr-CA"], ["fr-Arab-CA", "en"],
    ["de-CH-u-ca-iso8601", "de-CH"], ["de-x-CH", "de"], ["yue-HK", "zh"], ["mo-MD", "ro"], ["or-IN", "or"], ["ne-NP", "ne"], ["pt-BR", "pt"], ["pt-PT", "pt"], ["tr-TR", "tr"],
    ["sr", "sr"], ["sr-RS", "sr"], ["sr-Latn", "sr-Latn"], ["SR-lATN-rs", "sr-Latn"], ["sr-Cyrl-BA", "sr"],
    ["uz", "uz-Latn"], ["uz-Latn-UZ", "uz-Latn"], ["uz-Cyrl-UZ", "en"], ["az-Arab", "en"],
    ["zh-Hant", "zh"], ["zh-Hans-CN", "zh"], ["zh-TW", "zh"], ["zh-Latn", "zh"],
    ["ja-Hira-JP", "ja"], ["ja-Kana", "ja"], ["ko-Kore-KR", "ko"], ["hi-Deva-IN", "hi"], ["pa-Guru", "pa"], ["pa-Arab", "en"],
    ["nb-NO", "no"], ["nn-NO", "no"], ["fil-PH", "tl"], ["iw-IL", "he"], ["in-ID", "id"], ["sh", "sr-Latn"],
    ["en-US-u-nu-arab", "en"], ["sr-x-latn", "sr"], ["pt_BR", "pt"], [" de-DE ", "de"],
    ["xx", "en"], ["xx-Latn", "en"], ["en--US", "en"], ["", "en"], [null, "en"], [undefined, "en"], [42, "en"],
  ];
  for (const [tag, id] of examples) assert.equal(layoutFor(tag), id, String(tag));
  assert.equal(keyRows("unknown").id, "en");
  assert.equal(keyRows("pt-BR").id, "pt");
  for (const layout of LAYOUTS) assert.equal(layoutFor(layout.id), layout.id);
});

test("only the four RTL layouts report right-to-left direction on every page", () => {
  assert.deepEqual(LAYOUTS.filter((layout) => layout.direction === "rtl").map(({ id }) => id).sort(), ["ar", "fa", "he", "ur"]);
  for (const id of ["he", "ar", "fa", "ur"]) for (const charset of ["letters", "text", "digits"]) {
    for (const page of ["letters", "symbols"]) assert.equal(keyRows(id, { charset, page }).direction, "rtl");
  }
});

test("Hangul composes syllables, compounds and word boundaries", () => {
  const examples = [
    ["ㅎㅏㄴㄱㅡㄹ", "한글"], ["ㅇㅏㄴㄴㅕㅇㅎㅏㅅㅔㅇㅛ", "안녕하세요"],
    ["ㄷㅏㄹㄱ", "닭"], ["ㄷㅏㄹㄱㅏ", "달가"], ["ㄱㅏㅂㅅㅏ", "갑사"],
    ["ㅇㅏㄴㅈㅏ", "안자"], ["ㅇㅏㄴㅎㅏ", "안하"], ["ㄴㅓㄹㅂㅓ", "널버"],
    ["ㅇㅣㄹㄱㅇㅓ", "읽어"], ["ㅎㅏㄱㄱㅛ", "학교"], ["ㄱㅏㄴㅏ", "가나"],
    ["ㄲㅏ", "까"], ["ㄷㅏㄲㅏ", "다까"], ["ㅏ", "ㅏ"], ["ㅗㅏ", "ㅘ"],
    ["ㄱㅏ ㅎㅏ!", "가 하!"],
  ];
  for (const [input, expected] of examples) assert.equal(textOf(press(input)), expected, input);
  const current = press("ㅎㅏㄴㄱㅡㄹ");
  assert.equal(current.text, "한");
  assert.equal(textOf(current), "한글");
  assert.equal(textOf(JSON.parse(JSON.stringify(current))), "한글");
  assert.equal(textOf(press(cp(0x1112, 0x1161, 0x11ab))), "한");
});

test("Hangul delete removes one component at a time while a syllable is active", () => {
  let state = press("ㄷㅏㄹㄱ");
  for (const expected of ["달", "다", "ㄷ", "", ""]) {
    state = applyKey(state, { kind: "delete" });
    assert.equal(textOf(state), expected);
  }
  const compounds = [["ㅗㅏ", "과", "고"], ["ㅗㅐ", "괘", "고"], ["ㅗㅣ", "괴", "고"], ["ㅜㅓ", "궈", "구"], ["ㅜㅔ", "궤", "구"], ["ㅜㅣ", "귀", "구"], ["ㅡㅣ", "긔", "그"]];
  for (const [vowels, composed, partial] of compounds) {
    state = press(`ㄱ${vowels}`);
    assert.equal(textOf(state), composed);
    state = applyKey(state, { kind: "delete" });
    assert.equal(textOf(state), partial);
    assert.equal(textOf(applyKey(state, { kind: "delete" })), "ㄱ");
  }
  state = press("ㄷㅏㄹㄱㅏ");
  assert.equal(textOf(applyKey(state, { kind: "delete" })), "달ㄱ");
  state = applyKey(press("ㄷㅏㄹㄱ"), { kind: "enter" });
  assert.deepEqual(state, { text: "닭" });
  assert.equal(textOf(applyKey(state, { kind: "delete" })), "");
});

test("shift lasts for one letter and keyboard casing respects Turkish dotted and dotless i", () => {
  let state = applyKey({ text: "" }, { kind: "shift" });
  assert.equal(state.composing.shift, true);
  state = applyKey(state, char("a"));
  assert.equal(textOf(state), "A");
  assert(!state.composing?.shift);
  assert.equal(textOf(applyKey(state, char("b"))), "Ab");
  for (const id of ["tr", "az"]) {
    assert(find(id, "İ", { shift: true }));
    assert(find(id, "I", { shift: true }));
    for (const [lower, expected] of [["i", "İ"], ["ı", "I"]]) {
      state = applyKey({ text: "" }, { kind: "shift" });
      state = applyKey(state, find(id, lower));
      assert.equal(textOf(state), expected);
      assert(!state.composing?.shift);
      state = applyKey(state, find(id, lower));
      assert.equal(textOf(state), expected + lower);
    }
  }
  assert(find("de", "ẞ", { shift: true }));
  state = applyKey({ text: "" }, { kind: "shift" });
  state = applyKey(state, char("1"));
  assert.equal(state.composing.shift, true);
  assert.equal(textOf(applyKey(state, char("a"))), "1A");
  state = applyKey({ text: "" }, { kind: "shift" });
  assert.deepEqual(applyKey(state, { kind: "shift" }), { text: "" });
  state = applyKey({ text: "" }, { kind: "shift" });
  state = applyKey(state, find("ko", "ㄱ"));
  assert(!state.composing?.shift);
  assert.equal(textOf(applyKey(state, char("ㅏ"))), "까");
});

test("kana pages retain the sound grid and provide katakana, voicing, and small kana", () => {
  const hira = keyRows("ja", { charset: "letters" });
  const kata = keyRows("ja", { charset: "letters", page: "symbols" });
  assert.deepEqual(hira.pages, ["letters", "symbols"]);
  assert.equal(hira.rows[0].map((key) => key.text).join(""), "あいうえお");
  assert.equal(kata.rows[0].map((key) => key.text).join(""), "アイウエオ");
  assert.deepEqual([0, 2, 4].map((column) => hira.rows[7][column].text), ["や", "ゆ", "よ"]);
  assert.deepEqual([0, 4].map((column) => hira.rows[9][column].text), ["わ", "を"]);
  assert.deepEqual([0, 2, 4].map((column) => kata.rows[7][column].text), ["ヤ", "ユ", "ヨ"]);
  assert(hira.rows.flat().some((key) => key.kind === "page"));
  const modifier = find("ja", "゛");
  assert(modifier);
  for (const [initial, cycle] of [["か", "がか"], ["は", "ばぱは"], ["つ", "っづつ"], ["や", "ゃや"], ["ハ", "バパハ"], ["ツ", "ッヅツ"]]) {
    let state = { text: initial };
    for (const expected of cycle) {
      state = applyKey(state, modifier);
      assert.equal(textOf(state), expected);
    }
  }
  assert.equal(textOf(applyKey({ text: "は" }, char("゜"))), "ぱ");
  assert.equal(textOf(applyKey({ text: "ぱ" }, char("゜"))), "は");
  assert.equal(textOf(applyKey({ text: "な" }, modifier)), "な");
  assert.equal(textOf(applyKey({ text: "" }, modifier)), "");
  assert.equal(textOf(applyKey({ text: cp(0x306f, 0x3099) }, modifier)), "ぱ");
  assert.equal(textOf(applyKey({ text: "前か" }, modifier, { maxLength: 2 })), "前が");
});

test("Indic vowels and dependent signs are reachable and attach only to the matching script", () => {
  const scripts = [
    ["hi", "क", "आ", 0x93e], ["mr", "क", "आ", 0x93e], ["bn", "ক", "আ", 0x9be],
    ["ta", "க", "ஆ", 0xbbe], ["te", "క", "ఆ", 0xc3e], ["gu", "ક", "આ", 0xabe],
    ["pa", "ਕ", "ਆ", 0xa3e], ["kn", "ಕ", "ಆ", 0xcbe], ["ml", "ക", "ആ", 0xd3e],
  ];
  for (const [id, consonant, vowel, signPoint] of scripts) {
    assert(find(id, consonant, { charset: "letters" }), id);
    const vowelKey = find(id, vowel, { charset: "letters", page: "symbols" });
    const sign = cp(signPoint);
    assert(vowelKey?.alt.includes(sign), id);
    assert.equal(textOf(applyKey({ text: consonant }, char(sign), { maxLength: 1 })), consonant + sign, id);
    for (const text of ["", "a", "1", " ", "가"]) assert.equal(textOf(applyKey({ text }, char(sign))), text, id);
    assert(keys(id, { charset: "letters" }).some((key) => key.kind === "page"), id);
  }
  const conjunct = cp(0x915, 0x94d, 0x937);
  assert.equal(textOf(press(conjunct, { text: "" }, { maxLength: 1 })), conjunct);
  assert.equal(textOf(applyKey({ text: conjunct }, char(cp(0x93f)), { maxLength: 1 })), conjunct + cp(0x93f));
  assert.equal(textOf(applyKey({ text: cp(0x915, 0x93e) }, char(cp(0x93f)))), cp(0x915, 0x93f));
  assert.equal(textOf(applyKey({ text: "आ" }, char(cp(0x93e)))), "आ");
  assert.equal(textOf(applyKey({ text: "आ" }, char(cp(0x902)))), cp(0x906, 0x902));
  assert.equal(textOf(applyKey({ text: "क" }, char(cp(0x9be)))), "क");
});

test("delete removes whole graphemes including emoji, conjuncts, flags, accents and joiners", () => {
  const clusters = [
    cp(0x1f44d, 0x1f3fd), cp(0x915, 0x94d, 0x937), cp(0x1f1f9, 0x1f1f7),
    cp(0x65, 0x301), cp(0x1f469, 0x200d, 0x1f4bb), cp(0x31, 0xfe0f, 0x20e3),
  ];
  for (const cluster of clusters) {
    assert.equal(split(cluster).length, 1);
    assert.equal(textOf(applyKey({ text: `a${cluster}` }, { kind: "delete" })), "a");
    assert.equal(textOf(applyKey({ text: cluster }, { kind: "delete" })), "");
  }
});

test("maxLength counts visible graphemes, including the pending Hangul syllable", () => {
  const emoji = cp(0x1f44d, 0x1f3fd);
  let state = applyKey({ text: "" }, char(emoji), { maxLength: 1 });
  assert.equal(textOf(state), emoji);
  assert.equal(textOf(applyKey(state, char("a"), { maxLength: 1 })), emoji);
  assert.equal(textOf(applyKey(state, { kind: "space" }, { maxLength: 1 })), emoji);
  assert.equal(textOf(applyKey(state, { kind: "delete" }, { maxLength: 0 })), "");
  assert.equal(textOf(applyKey({ text: "" }, char("a"), { maxLength: 0 })), "");
  state = press("ㄷㅏㄹㄱ", { text: "" }, { maxLength: 1 });
  assert.equal(textOf(state), "닭");
  assert.deepEqual(applyKey(state, char("ㅏ"), { maxLength: 1 }), state);
  assert.equal(textOf(applyKey(state, { kind: "delete" }, { maxLength: 1 })), "달");
  assert.equal(textOf(press("a".repeat(49))).length, 48);
  assert.equal(textOf(applyKey({ text: "ab" }, char("c"), { maxLength: 1 })), "ab");
  assert.equal(textOf(applyKey({ text: "ab" }, { kind: "delete" }, { maxLength: 1 })), "a");
  state = applyKey({ text: "a" }, { kind: "shift" });
  assert.equal(applyKey(state, char("b"), { maxLength: 1 }).composing.shift, true);
});

test("editing is immutable, serializable, and commits composition on UI boundary keys", () => {
  const state = press("ㄷㅏㄹㄱ");
  Object.freeze(state.composing.hangul);
  Object.freeze(state.composing);
  Object.freeze(state);
  const before = JSON.stringify(state);
  for (const key of [char("ㅏ"), { kind: "delete" }, { kind: "shift" }, { kind: "space" }, { kind: "enter" }, { kind: "page" }, { kind: "language" }, { kind: "unknown" }, null]) {
    const next = applyKey(state, key);
    assert.notEqual(next, state);
    assert.equal(JSON.stringify(state), before);
    assert.deepEqual(JSON.parse(JSON.stringify(next)), next);
  }
  for (const kind of ["enter", "page", "language"]) assert.deepEqual(applyKey(state, { kind }), { text: "닭" });
  assert.equal(textOf(applyKey(state, { kind: "space" })), "닭 ");
  const rows = keyRows("en");
  rows.rows[0][0].text = "changed";
  assert.equal(keyRows("en").rows[0][0].text, "q");
  const a = find("en", "a");
  a.alt.push("changed");
  assert(!find("en", "a").alt.includes("changed"));
  assert.equal(textOf(applyKey({ text: "ok" }, char(cp(0xd800)))), "ok");
  assert.equal(textOf(applyKey({ text: "" }, char(""))), "");
});

test("without Intl.Segmenter, editing uses the documented code-point fallback", () => {
  const url = new URL("../src/keyboards.mjs", import.meta.url).href;
  const script = `
    import assert from 'node:assert/strict';
    Intl.Segmenter = undefined;
    const { LAYOUTS, keyRows, applyKey, textOf } = await import(${JSON.stringify(url)});
    for (const layout of LAYOUTS) assert(keyRows(layout.id).rows.length);
    const emoji = String.fromCodePoint(0x1f44d, 0x1f3fd);
    assert.equal(textOf(applyKey({text: emoji}, {kind:'delete'})), String.fromCodePoint(0x1f44d));
    assert.equal(textOf(applyKey({text: ''}, {kind:'char', text: emoji}, {maxLength: 1})), '');
    assert.equal(textOf(applyKey({text: ''}, {kind:'char', text: emoji}, {maxLength: 2})), emoji);
  `;
  execFileSync(process.execPath, ["--input-type=module", "-e", script], { timeout: 10000, stdio: "pipe" });
});

test("desktop layout choices keep their letters, diacritics and writing direction", () => {
  const ids = "en af ar az bg bn ca cs da de el es-419 es et fa fi fil fr-CA fr gu he hi hr hu id it ja kk kn ko lt lv ml mr ms nb ne nl or pa pl pt-BR pt-PT ro ru sk sl sr sv sw ta te th tr uk ur uz vi zh-Hans zh-Hant-HK zh-Hant".split(" ");
  for (const tag of ids) if (tag !== "en") assert.notEqual(layoutFor(tag), "en", tag);
  for (const id of ["en-dvorak", "en-colemak", "en-workman", "en-qwertz", "en-azerty"]) {
    const alphabet = keys(id, {charset:"letters"}).filter(k => k.kind === "char").map(k => k.text);
    assert.equal(alphabet.sort().join(""), "abcdefghijklmnopqrstuvwxyz");
  }
  for (const [id, chars] of [["ca","çà·ï"], ["af","ëïê"], ["ne","खकष"], ["or","କରଳ"]]) {
    for (const c of chars) assert.ok(letters(id).has(c), c);
  }
  const f = keys("tr-x-f", {charset:"letters",shift:true}).map(k => k.text);
  assert.ok(f.includes("İ") && f.includes("I"));
  for (const sample of ["କା","କ୍ଷ", "कि","के"]) {
    const state = Array.from(sample).reduce((s,text) => applyKey(s,{kind:"char",text}),{text:""});
    assert.equal(textOf(state).normalize(), sample.normalize());
  }
});
