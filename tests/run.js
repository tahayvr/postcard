#!/usr/bin/env node
// Unit tests for the two JavaScript libraries. Run with `node tests/run.js`.
// The libraries are QML `.pragma library` files, so they are evaluated in a
// bare VM context rather than required as modules.
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");

function lib(name) {
    const file = path.join(__dirname, "..", "lib", name);
    const src = fs.readFileSync(file, "utf8").replace(/^\.pragma library\s*/, "");
    const ctx = vm.createContext({ Math, Date, RegExp, String, Number, Array, Object,
                                   JSON, parseInt, parseFloat, isNaN, isFinite });
    vm.runInContext(src, ctx, { filename: file });
    return ctx;
}

const Model = lib("Model.js");
const Redact = lib("Redact.js");
const Code = lib("Code.js");

let passed = 0, failed = 0;
function test(name, fn) {
    try { fn(); passed++; }
    catch (e) { failed++; console.log("FAIL  " + name + "\n      " + (e.stack || e).toString().split("\n").slice(0, 2).join("\n      ")); }
}
function eq(actual, expected, what) {
    if (JSON.stringify(actual) !== JSON.stringify(expected))
        throw new Error((what || "value") + ": expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
}
function ok(cond, what) { if (!cond) throw new Error(what || "expected truthy"); }
function near(a, b, tol, what) { if (Math.abs(a - b) > tol) throw new Error((what || "value") + ": " + a + " not within " + tol + " of " + b); }

// Whether an SVG path filled odd-even covers a point. Arcs are taken as
// their chords, which only matters right on a curve, so points are chosen
// clear of them.
function fillsAt(d, x, y) {
    const subpaths = [];
    let cur = null, px = 0, py = 0;
    const re = /([MLHVAZ])([^MLHVAZ]*)/g;
    let m;
    while ((m = re.exec(d))) {
        const n = m[2].trim().split(/[\s,]+/).filter(Boolean).map(Number);
        switch (m[1]) {
        case "M": cur = []; subpaths.push(cur); px = n[0]; py = n[1]; cur.push([px, py]); break;
        case "L": px = n[0]; py = n[1]; cur.push([px, py]); break;
        case "H": px = n[0]; cur.push([px, py]); break;
        case "V": py = n[0]; cur.push([px, py]); break;
        case "A": px = n[5]; py = n[6]; cur.push([px, py]); break;
        }
    }
    let crossings = 0;
    for (const poly of subpaths)
        for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
            const [xi, yi] = poly[i], [xj, yj] = poly[j];
            if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) crossings++;
        }
    return crossings % 2 === 1;
}

// ---------------------------------------------------------------- Model.js

const base = { shotWidth: 1000, shotHeight: 500, padding: 10, ratio: "auto", balance: true, frame: "none" };

test("auto ratio pads by a percentage of the longest edge", () => {
    const g = Model.frameGeometry(base);
    eq(g.pad, 100, "pad");
    eq([g.frameW, g.frameH], [1200, 700], "frame");
    eq([g.cardX, g.cardY], [100, 100], "card origin");
    eq([g.cardW, g.cardH, g.chromeH], [1000, 500, 0], "card size");
});

test("zero padding hugs the shot", () => {
    const g = Model.frameGeometry(Object.assign({}, base, { padding: 0 }));
    eq([g.frameW, g.frameH, g.cardX, g.cardY], [1000, 500, 0, 0]);
});

test("a fixed ratio widens or heightens the frame, never crops", () => {
    const sq = Model.frameGeometry(Object.assign({}, base, { ratio: "1:1", balance: false }));
    eq([sq.frameW, sq.frameH], [1200, 1200], "1:1 frame");
    eq(sq.cardX, 100, "horizontally centred");
    eq(sq.cardY, 350, "vertically centred");
    const wide = Model.frameGeometry({ shotWidth: 400, shotHeight: 800, padding: 0, ratio: "16:9", balance: false, frame: "none" });
    near(wide.frameW / wide.frameH, 16 / 9, 0.01, "16:9");
    ok(wide.frameW >= 400 && wide.frameH >= 800, "shot still fits");
});

test("optical balance lifts the card only when there is slack", () => {
    const centred = Model.frameGeometry(Object.assign({}, base, { ratio: "1:1", balance: false }));
    const lifted = Model.frameGeometry(Object.assign({}, base, { ratio: "1:1", balance: true }));
    ok(lifted.cardY < centred.cardY, "lifted above centre");
    ok(lifted.cardY > 0, "still inside the frame");
    const auto = Model.frameGeometry(base);
    eq(auto.cardY, 100, "no lift in auto ratio");
});

test("the title bar is inside the card and the frame", () => {
    const g = Model.frameGeometry(Object.assign({}, base, { frame: "titlebar" }));
    ok(g.chromeH >= 28 && g.chromeH <= 48, "chrome clamped");
    eq(g.cardH, 500 + g.chromeH, "card grows");
    eq(g.frameH, 700 + g.chromeH, "frame grows");
    eq(Model.frameGeometry(Object.assign({}, base, { frame: "none" })).chromeH, 0);
    eq(Model.chromeHeight({ shotHeight: 1000, frame: "dots" }), 0, "no window frame any more");
});

test("chrome scales with the shot but stays legible", () => {
    eq(Model.chromeHeight({ shotHeight: 100, frame: "titlebar" }), 28, "small shot");
    eq(Model.chromeHeight({ shotHeight: 4000, frame: "titlebar" }), 48, "huge shot");
    eq(Model.chromeHeight({ shotHeight: 1000, frame: "titlebar" }), 45, "proportional");
});

test("the inset grows the card around the shot", () => {
    const g = Model.frameGeometry(Object.assign({}, base, { inset: 5 }));
    eq(g.inset, 50, "5% of the longest edge");
    eq(g.cardW, 1000 + 100, "card widened both sides");
    eq(g.cardH, 500 + 100, "card heightened both sides");
    eq(g.shotW, 1000, "the shot itself is untouched");
    eq(g.shotH, 500, "the shot itself is untouched");
    // The title bar sits above the inset, not inside it.
    const t = Model.frameGeometry(Object.assign({}, base, { inset: 5, frame: "titlebar" }));
    eq(t.cardH, 500 + 100 + t.chromeH, "chrome adds on top of the inset");
    eq(Model.frameGeometry(base).inset, 0, "no inset by default");
    eq(Model.insetSize({ shotWidth: 0, shotHeight: 0, inset: 10 }), 0, "empty document");
    eq(Model.insetSize({ shotWidth: 800, shotHeight: 500 }), 0, "missing property");
});

test("the title bar tints itself from the card underneath", () => {
    const dark = Model.chromeTint("#1e222a");
    const light = Model.chromeTint("#eef1f4");
    ok(Model.luminance(Model.parseHex(dark)) > Model.luminance(Model.parseHex("#1e222a")),
       "lifted off a dark card");
    ok(Model.luminance(Model.parseHex(light)) < Model.luminance(Model.parseHex("#eef1f4")),
       "deepened on a light card");
    ok(Model.luminance(Model.parseHex(Model.chromeTint("#000000"))) > 20,
       "black still separates from the card");
    // The tint keeps the card's hue, which is the whole point of sampling it.
    const blue = Model.parseHex(Model.chromeTint("#204060"));
    ok(blue.b > blue.r, "hue survives the tint");
    eq(Model.chromeTint("not a color"), "", "garbage falls through to the caller");
    eq(Model.textOn("#eef1f4"), "#1b1b1b", "dark text on a light bar");
    eq(Model.textOn("#1e222a"), "#f0f0f0", "light text on a dark bar");
    eq(Model.textOn(""), "#e8e8e8", "a readable default with no color");
});

test("geometry survives an empty document", () => {
    const g = Model.frameGeometry({ shotWidth: 0, shotHeight: 0, padding: 5, ratio: "auto", balance: true, frame: "none" });
    ok(g.frameW >= 1 && g.frameH >= 1);
});

test("gradients and ratios resolve by key with a safe default", () => {
    eq(Model.gradientByKey("moss").stops[0], "#1f3d2b");
    eq(Model.gradientByKey("nope").key, Model.GRADIENTS[0].key);
    ok(Model.RATIOS.some(r => r.key === "auto" && r.r === 0));
});

test("annotations carry every role the delegates read", () => {
    const a = Model.newAnnotation("box", 3, 4);
    for (const k of ["uid", "kind", "x", "y", "w", "h", "color", "width", "text", "index", "strength"])
        ok(k in a, "missing role " + k);
    ok(a.uid.length >= 6 && a.uid !== Model.newAnnotation("box", 0, 0).uid, "unique ids");
});

test("a text label scales from the corner opposite the one in hand", () => {
    const t = { kind: "text", x: 10, y: 10, w: 0, h: 0, width: 4, fontSize: 30 };
    const big = Model.resizeAnnotation(t, "br", 210, 90, 100, 40);
    eq(big.fontSize, 60); eq(big.x, 10); eq(big.y, 10);
    const tl = Model.resizeAnnotation(t, "tl", 60, 30, 100, 40);
    eq(tl.fontSize, 15); eq(tl.x, 60); eq(tl.y, 30);
    eq(Model.resizeAnnotation(t, "br", 210, 50, 100, 40).fontSize, 56,
       "pulled sideways only, it still grows");
    eq(Model.resizeAnnotation(t, "br", 11, 11, 100, 40).fontSize, Model.MIN_TEXT_SIZE);
    eq(Model.textSize({ width: 4, fontSize: 0 }), 24, "an older label keeps its size");
    eq(Model.defaultTextSize(3840, 2160), 64);
    eq(Model.defaultTextSize(400, 300), 16);
});

test("a label's font is one of the two Omarchy ships", () => {
    eq(Model.textFamily("mono"), "JetBrainsMono Nerd Font");
    eq(Model.textFamily("sans"), "iA Writer Quattro S");
    eq(Model.textFamily(""), "JetBrainsMono Nerd Font", "a label from before fonts stays mono");
    eq(Model.newAnnotation("text", 0, 0).font, "");
});

test("a selection box takes whatever it touches", () => {
    const box = { kind: "box", x: 10, y: 10, w: 50, h: 50 };
    ok(Model.inSelectionBox(box, 50, 50, 100, 100), "overlapping a corner is enough");
    ok(!Model.inSelectionBox(box, 70, 70, 10, 10), "clear of it is not");
    ok(Model.inSelectionBox({ kind: "box", x: 60, y: 60, w: -50, h: -50 }, 0, 0, 12, 12),
       "drawn backwards, it is where it shows");
    ok(Model.inSelectionBox({ kind: "text", x: 30, y: 30, w: 0, h: 0 }, 25, 25, 10, 10),
       "a label is taken at its corner");
});

test("a pasted mark is a copy of its own, set off from the original", () => {
    const a = Model.newAnnotation("box", 10, 20);
    a.w = 5; a.h = 6; a.text = "x";
    const c = Model.duplicateAnnotation(a, 15, 15);
    ok(c.uid !== a.uid, "a uid of its own");
    eq(c.x, 25); eq(c.y, 35);
    eq([c.w, c.h], [5, 6], "the same size");
    eq(c.text, "x");
    eq(a.x, 10, "the original is untouched");
    eq(Model.pasteStep(800, 500), 12);
    eq(Model.pasteStep(3840, 2160), 48);
    eq(Model.plural(1, "mark"), "1 mark");
    eq(Model.plural(3, "mark"), "3 marks");
});

test("a watermark sits under the card's corner, or in it when there is no room", () => {
    const geo = { frameW: 1000, frameH: 800, cardX: 100, cardY: 100, cardW: 800, cardH: 500 };
    const m = Model.watermarkBox(geo, 100);
    eq(m.size, Math.round(800 * 0.022), "sized by the card");
    ok(!m.inside, "in the padding");
    eq(m.right, 900, "lined up with the card's right edge");
    eq(m.top, 600 + m.gap, "just under it");
    eq(Model.watermarkBox(geo, 200).size, Math.round(800 * 0.022 * 2), "scaled by the setting");
    const tight = Model.watermarkBox({ frameW: 800, frameH: 500, cardX: 0, cardY: 0, cardW: 800, cardH: 500 }, 100);
    ok(tight.inside, "no padding, so inside the card");
    eq(tight.right, 800 - tight.gap);
    eq(tight.top + tight.rowH + tight.gap, 500, "clear of the card's bottom edge");
    eq(Model.watermarkBox({ frameW: 10, frameH: 10, cardX: 0, cardY: 0, cardW: 10, cardH: 10 }, 50).size, 10,
       "never too small to read");
});

test("a watermark's ink suits what is under it", () => {
    eq(Model.watermarkInk(["#101010", "#202020"]), "#ffffff", "light on dark");
    eq(Model.watermarkInk(["#f0f0f0"]), "#1b1b1b", "dark on light");
    eq(Model.watermarkInk(["#ff000000"]) !== null, true, "a QML colour with alpha still reads");
    eq(Model.watermarkInk([]), null, "nothing known underneath");
    eq(Model.watermarkInk(["nope"]), null);
    for (const k of ["watermarkText", "watermarkLogo", "watermarkSize"])
        ok(Model.STYLE_KEYS.indexOf(k) !== -1, k + " is saved with a style");
    eq(Model.cleanStyle({ watermarkText: "@me", watermarkSize: "big" }).watermarkText, "@me");
    eq(Model.cleanStyle({ watermarkSize: "big" }).watermarkSize, 100, "a bad size falls back");
});

test("the command line help covers every call's options", () => {
    const top = Model.helpText("");
    for (const fn of ["capture", "edit", "add", "code", "pick", "set", "preset", "annotate", "crop",
                      "uncrop", "redact", "save", "saveAs", "copy", "copyText", "info", "help"])
        ok(new RegExp("\\n  " + fn + " ").test(top), "overview lists " + fn);
    const set = Model.helpText("set");
    for (const k of Object.keys(Model.SETTABLE)) ok(set.indexOf("  " + k + ": ") !== -1, "help set lists " + k);
    const ann = Model.helpText("annotate");
    for (const k of Model.ANNOTATION_KINDS) ok(ann.indexOf(k) !== -1, "help annotate names " + k);
    ok(Model.helpText("capture").indexOf("smart") !== -1);
    eq(Model.helpText("nonsense"), top, "an unknown topic is the overview");
    eq(Model.helpText("  SET "), set, "topics ignore case and spaces");
});

test("several shots lay out side by side or stacked", () => {
    const a = Object.assign(Model.newSlot("/p/a.png", 800, 400), { id: "a" });
    const b = Object.assign(Model.newSlot("/p/b.png", 300, 600), { id: "b" });
    eq(a.name, "a.png");
    const o = { dir: "row", gap: 5, match: true, align: "center", inset: 10, chrome: 0 };
    const L = Model.slotLayout([a, b], o);
    eq(L.items[0].h, 400, "matched to the shorter shot");
    eq(L.items[1].h, 400); eq(L.items[1].w, 200, "the taller one scaled down, not up");
    eq(L.items[0].scale, 1, "the shorter one stays 1:1");
    eq(L.items[1].x, 800 + 20 + 20, "after the first card's inset, the gap and its own inset");
    eq(L.w, 1040); eq(L.h, 400);

    const keep = Model.slotLayout([a, b], Object.assign({}, o, { match: false, align: "end" }));
    eq(keep.items[1].h, 600, "keeping sizes keeps them");
    eq(keep.items[0].y, 200, "aligned to the bottom");
    eq(keep.h, 600);

    const col = Model.slotLayout([a, b], Object.assign({}, o, { dir: "column", chrome: 30 }));
    eq(col.items[1].w, 300, "stacked, widths match");
    eq(col.items[0].w, 300); eq(col.items[0].h, 150);
    eq(col.items[1].y, 150 + 20 + 30 + 15, "each card has its own title bar");

    const one = Model.slotLayout([a], o);
    eq(one.w + "x" + one.h, "800x400", "one shot is its own size");
    ok(!Model.needsSheet([a]), "and needs no sheet");
    ok(Model.needsSheet([a, b]));
    ok(Model.needsSheet([Object.assign({}, a, { crop: { x: 0, y: 0, w: 10, h: 10 } })]), "a crop does");

    eq(Model.slotIndexAt(L, 50, 50), 0);
    eq(Model.slotIndexAt(L, 900, 50), 1);
    eq(Model.slotIndexAt(L, 810, 50), 0, "in a gap, the nearer shot");
});

test("marks follow their shot when the layout changes", () => {
    const a = Object.assign(Model.newSlot("/p/a.png", 800, 400), { id: "a" });
    const b = Object.assign(Model.newSlot("/p/b.png", 400, 400), { id: "b" });
    const o = { dir: "row", gap: 0, match: true, align: "start", inset: 0, chrome: 0 };
    const before = Model.slotLayout([a, b], o);
    const onB = Object.assign(Model.newAnnotation("box", 810, 10), { w: 50, h: 50 });
    const across = Object.assign(Model.newAnnotation("arrow", 700, 100), { w: 200, h: 0 });
    const label = Object.assign(Model.newAnnotation("text", 900, 300), { fontSize: 40 });

    const swapped = Model.slotLayout([b, a], o);
    let r = Model.remapAnnotations([onB, across, label], before, [a, b], swapped, [b, a]);
    eq(r.marks[0].x, 10, "a mark on the second shot moves with it to the front");
    eq(r.marks[1].x, 1100, "an arrow's tail stays on the shot it started on");
    eq(r.marks[1].x + r.marks[1].w, 100, "and its tip on the other");
    // A wrapping label whose width runs onto the next shot: the width is a
    // width, not a corner on that shot, so it comes back as it was.
    const wrap = Object.assign(Model.newAnnotation("text", 700, 50), { w: 200, fontSize: 20 });
    const wr = Model.remapAnnotations([wrap], before, [a, b], swapped, [b, a]).marks[0];
    eq([wr.x, wr.w], [1100, 200], "a wrapping label keeps its width");

    const alone = Model.slotLayout([a], o);
    r = Model.remapAnnotations([onB, across], before, [a, b], alone, [a]);
    eq(r.dropped, 2, "marks on a removed shot go, as does one that ended on it");

    const small = Object.assign({}, b, { h: 200, w: 200 });
    const mixed = Model.slotLayout([a, Object.assign({}, b, { w: 800, h: 800 })], o);
    eq(mixed.items[1].scale, 0.5);
    const bigB = Object.assign({}, b, { w: 800, h: 800 });
    const was = Model.slotLayout([a, bigB], o);
    const now = Model.slotLayout([a, bigB], Object.assign({}, o, { match: false }));
    r = Model.remapAnnotations([Object.assign(Model.newAnnotation("text", 810, 10), { fontSize: 20 })],
                               was, [a, bigB], now, [a, bigB]);
    eq(r.marks[0].x, 820, "unscaling a shot scales its marks' places");
    eq(r.marks[0].fontSize, 40, "and a label's size");

    const crop = Model.cropForSlot({ x: 100, y: 50, w: 200, h: 100 }, before.items[0], a);
    eq(JSON.stringify(crop), JSON.stringify({ x: 100, y: 50, w: 200, h: 100 }));
    const ac = Object.assign({}, a, { crop: crop });
    const cropped = Model.slotLayout([ac, b], o);
    const inside = Object.assign(Model.newAnnotation("box", 150, 60), { w: 20, h: 20 });
    const outside = Object.assign(Model.newAnnotation("box", 600, 300), { w: 20, h: 20 });
    r = Model.remapAnnotations([inside, outside], before, [a, b], cropped, [ac, b]);
    eq(r.dropped, 1, "a crop takes the marks only on what it cut away");
    ok(r.marks[0].x >= 0 && r.marks[0].x < cropped.items[0].w, "the rest move with the cut");
    eq(Model.cropForSlot({ x: 790, y: 0, w: 100, h: 100 }, before.items[0], a), null,
       "what is left on the shot is too small to crop to");
    eq(Model.cropForSlot({ x: 850, y: 0, w: 100, h: 100 }, before.items[1], b).x, 50,
       "a selection is read in its own shot's pixels");
});

test("several shots size their inset and title bar from the shots, not the sheet", () => {
    const a = Object.assign(Model.newSlot("/p/a.png", 1000, 500), { id: "a" });
    const b = Object.assign(Model.newSlot("/p/b.png", 1000, 500), { id: "b" });
    const L = Model.sheetLayout([a, b], { dir: "row", gap: 0, match: true, align: "start", inset: 10, frame: "titlebar" });
    eq(L.baseW + "x" + L.baseH, "1000x500");
    eq(L.inset, 100, "10% of a shot's longest edge");
    eq(L.chrome, Model.chromeHeight({ frame: "titlebar", shotHeight: 500 }));
    eq(L.items[1].x, 1000 + 200, "the second card clears the first one's inset and its own");
    const g = Model.frameGeometry({ shotWidth: L.w, shotHeight: L.h, baseWidth: L.baseW, baseHeight: L.baseH,
                                    padding: 0, inset: 10, ratio: "auto", balance: false, frame: "titlebar" });
    eq(g.inset, 100, "and the card agrees with the layout");
});

test("the sheet is composed from what goes into it", () => {
    const a = Object.assign(Model.newSlot("/p/a.png", 800, 400), { id: "a", crop: { x: 5, y: 6, w: 100, h: 50 } });
    const b = Object.assign(Model.newSlot("/p/b.png", 200, 100), { id: "b" });
    const L = Model.slotLayout([a, b], { dir: "row", gap: 0, match: true, align: "start", inset: 0, chrome: 0 });
    const args = Model.sheetArgs([a, b], L);
    eq(args.slice(0, 2).join(), L.w + "," + L.h);
    eq(args.slice(2, 11).join(), "/p/a.png,5,6,100,50,100,50,0,0");
    ok(Model.sheetName(args) !== Model.sheetName(args.concat("x")), "a different sheet, a different name");
    eq(Model.sheetName(args), Model.sheetName(args.slice()), "the same sheet, the same name");
    const outl = Model.spotlightOutlines(L, 3, 4);
    eq(outl.length, 2); eq(outl[1].x, 100);
    const path = Model.spotlightPathIn(outl, [{ x: 110, y: 10, w: 500, h: 20, shape: "rect" }]);
    ok(path.indexOf("M110,10") !== -1 || path.indexOf("M110") !== -1, "a spotlight is cut from its card");
    ok(path.indexOf("300") === -1, "and clamped to it, not run past its edge");
});

test("a code card takes at most CODE_MAX of the text, cut at a line", () => {
    eq(JSON.stringify(Model.clipCode("abc\ndef", 100)), JSON.stringify({ text: "abc\ndef", cut: false }));
    const long = "line\n".repeat(20);
    const c = Model.clipCode(long, 12);
    ok(c.cut);
    eq(c.text, "line\nline", "back to the last whole line");
    eq(Model.clipCode("x".repeat(30), 10).text, "x".repeat(10), "one long line is cut where it must be");
    eq(Model.clipCode(null, 10).text, "");
});

test("a copied annotation keeps every role and nothing else", () => {
    const a = Model.newAnnotation("text", 3, 4);
    a.fontSize = 9; a.text = "hi";
    const row = Object.assign({ objectName: "", extra: 1 }, a);
    const c = Model.plainAnnotation(row);
    eq(JSON.stringify(c), JSON.stringify(a));
});

test("grab size pads the stage to whole device pixels", () => {
    eq(Model.grabStep(1.6), 5);
    eq(Model.grabStep(1.25), 4);
    eq(Model.grabStep(1.5), 2);
    eq(Model.grabStep(2), 1);
    eq(Model.grabStep(0), 1, "bad dpr falls back to 1");
    eq(Model.grabSize(756.25, 393.75, 1.6), { w: 760, h: 395 }, "padded up to whole device pixels");
    eq(Model.grabSize(300, 175, 1.6), { w: 300, h: 175 }, "already whole");
    eq(Model.grabSize(1920, 1080, 2), { w: 1920, h: 1080 });
    eq(Model.grabSize(0.5, 0.5, 1.6), { w: 5, h: 5 }, "never zero");
});

test("clamp and stamp", () => {
    eq([Model.clamp(5, 0, 3), Model.clamp(-1, 0, 3), Model.clamp(2, 0, 3)], [3, 0, 2]);
    ok(/^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/.test(Model.stamp()), "stamp format");
    ok(Model.MAX_OUTPUT_SIDE >= 8192);
});

// --------------------------------------------------------------- Redact.js

// Builds the TSV tesseract --psm 11 emits, one word per token, all on one
// line unless a token is "\n".
function tsv(text, opts) {
    const conf = (opts && opts.conf) || 95;
    let rows = ["level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext"];
    let line = 1, x = 10, word = 1;
    for (const tok of text.split(" ")) {
        if (tok === "\n") { line++; x = 10; word = 1; continue; }
        const w = tok.length * 9;
        rows.push(["5", "1", "1", "1", String(line), String(word++), String(x), String(line * 30), String(w), "18", String(conf), tok].join("\t"));
        x += w + 9;
    }
    return rows.join("\n") + "\n";
}
const ALL = Redact.CLASSES.map(c => c.key);
function labels(found) { return Object.keys(found.counts).sort(); }

test("every sensitive class carries both of its labels", () => {
    // The header's tool bar uses the short one; a class added without it
    // would leave a nameless chip there.
    for (const c of Redact.CLASSES) {
        ok(c.label && c.label.length > 0, c.key + " has a label");
        ok(c.short && c.short.length > 0 && c.short.length <= 8, c.key + " has a short label");
        ok(c.members.length > 0, c.key + " matches at least one pattern");
    }
});

test("luhn accepts real card numbers and rejects look-alikes", () => {
    ok(Redact.luhn("4111 1111 1111 1111"));
    ok(Redact.luhn("5500-0000-0000-0004"));
    ok(!Redact.luhn("4111 1111 1111 1112"));
    ok(!Redact.luhn("1234567812345678"));
    ok(!Redact.luhn("411111111111"), "too short");
});

test("ip guard skips versions, loopback and the unspecified address", () => {
    ok(Redact.plausibleIp("192.168.1.100"));
    ok(Redact.plausibleIp("10.0.0.1"));
    ok(!Redact.plausibleIp("1.2.3.4"), "version string");
    ok(!Redact.plausibleIp("127.0.0.1"));
    ok(!Redact.plausibleIp("0.0.0.0"));
    ok(!Redact.plausibleIp("300.1.1.1"), "octet out of range");
});

test("phone guard skips timestamps and dotted quads", () => {
    ok(Redact.plausiblePhone("+1 (555) 123-4567"));
    ok(Redact.plausiblePhone("020 7946 0958"));
    ok(!Redact.plausiblePhone("2026-09-19 06"), "date + hour");
    ok(!Redact.plausiblePhone("192.168.1.100"), "ip");
    ok(!Redact.plausiblePhone("12345678"), "too short");
});

test("entropy guard flags secrets, not hashes or prose", () => {
    ok(Redact.looksRandom("ghp_Ab3dE9fGh1JkLmN0pQrStUvWxYz2345678"));
    ok(!Redact.looksRandom("d41d8cd98f00b204e9800998ecf8427e"), "md5 hex is too regular");
    ok(!Redact.looksRandom("supercalifragilisticexpialidocious"), "no digits");
    ok(!Redact.looksRandom("abc"), "short");
});

test("an email is found and boxed to the word that holds it", () => {
    const found = Redact.findSensitive(tsv("Contact john.doe@example.com today"), ALL);
    eq(found.boxes.length, 1);
    eq(found.boxes[0].label, "email");
    const b = found.boxes[0];
    // second word starts at x = 10 + 7*9 + 9 = 82, width 20*9 = 180
    ok(b.x < 82 && b.x + b.w > 82 + 180, "box covers the word with padding");
    ok(b.y < 30 && b.y + b.h > 48, "box covers the line height");
});

test("a match inside a longer word is narrowed to its characters", () => {
    // One OCR word of 32 chars at x = 10, width 288: the email starts at char 12.
    const found = Redact.findSensitive(tsv("ADMIN_EMAIL=john.doe@example.com"), ALL);
    eq(found.boxes.length, 1);
    const b = found.boxes[0];
    ok(b.x > 10 + 288 * 0.3 && b.x < 10 + 288 * 0.4, "starts after the label, got x=" + b.x);
    ok(b.x + b.w > 10 + 288 - 8, "runs to the end of the word");
    // A misread character ends the pattern early; the box must still cover the whole word.
    const word = "KEY=sk-ant-api03-Zx9Qw2Lm8Np4Rt6\u00e9Yu1Io3Pa5Sd7Fg0Hj2Kl4Zx9Qw2";
    const cut = Redact.findSensitive(tsv(word), ALL);
    eq(cut.boxes.length, 1);
    ok(cut.boxes[0].x + cut.boxes[0].w > 10 + word.length * 9 - 8, "no visible tail after a misread");
});

test("a card number split across OCR words is boxed as one span", () => {
    const found = Redact.findSensitive(tsv("card 4111 1111 1111 1111 ok"), ALL);
    eq(found.boxes.length, 1, "one box, not one per word or one per pattern");
    eq(labels(found), ["card number"]);
    const b = found.boxes[0];
    // "card" is 36px wide, so the groups run from x = 55 to x = 226.
    ok(b.x < 55 && b.x + b.w > 226, "spans the four groups");
    eq(Redact.summarize(found.counts), "Hid 1 card number");
});

test("keys and tokens", () => {
    const key = "sk-ant-api03-Zx9Qw2Lm8Np4Rt6Yu1Io3Pa5Sd7Fg0Hj2Kl4Zx9Qw2Lm8Np4Rt6Yu";
    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c";
    const found = Redact.findSensitive(tsv("token " + key + " and " + jwt + " and AKIAIOSFODNN7EXAMPLE and ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123"), ALL);
    eq(found.boxes.length, 4, "four secrets, deduped across overlapping patterns");
    ok(found.counts["API key"] >= 1, "sk key labelled as API key");
    ok(found.counts["AWS key"] === 1);
    ok(found.counts["token"] >= 2, "jwt and github token");
});

test("a password in a url is boxed from the password on, the scheme and user stay", () => {
    // One OCR word at x = 10, 9px a character: the password starts at char 30.
    // The box runs to the end of the word like every other match, so the
    // host goes with it; a misread mid-password must not leave a tail.
    const url = "DATABASE_URL=postgres://admin:hunter2@db.internal:5432/prod";
    const found = Redact.findSensitive(tsv(url), ALL);
    eq(labels(found), ["password"]);
    const b = found.boxes[0];
    ok(b.x > 10 + 29 * 9 && b.x < 10 + 31 * 9, "starts at the password, got x=" + b.x);
    ok(b.x + b.w > 10 + url.length * 9 - 8, "runs to the end of the word");
    eq(Redact.findSensitive(tsv("see https://example.com/login for details"), ALL).boxes, [], "a url without credentials");
    // Without the class the email pattern still sees user@host; off both and nothing is left.
    eq(Redact.findSensitive(tsv(url), ALL.filter(k => k !== "secret" && k !== "email")).boxes, [], "off with keys and tokens");
});

test("no pattern escapes a slash", () => {
    // The Qt engine reports \/ as \\/ in RegExp.source, and findSensitive
    // rebuilds each pattern from .source to add the g flag, so an escaped
    // slash silently never matches there. [/] survives both engines.
    for (const p of Redact.PATTERNS) {
        ok(!/\\\//.test(p.re.source), p.key + " escapes a slash");
        if (p.skip) ok(!/\\\//.test(p.skip.source), p.key + ": skip escapes a slash");
    }
});

test("plain prose, versions, timestamps and hashes are left alone", () => {
    const found = Redact.findSensitive(tsv("Built v1.2.3.4 at 2026-09-19 06:09:00 commit d41d8cd98f00b204e9800998ecf8427e on 127.0.0.1 with 12 items"), ALL);
    eq(found.boxes, [], "no false positives");
    eq(Redact.summarize(found.counts), "Nothing sensitive found");
});

test("ip and phone", () => {
    const found = Redact.findSensitive(tsv("host 192.168.1.100 tel +1 (555) 123-4567"), ALL);
    eq(labels(found), ["IP address", "phone"]);
    eq(found.boxes.length, 2);
});

test("switching a class off suppresses it, and nothing else picks it up", () => {
    const noNet = Redact.findSensitive(tsv("host 192.168.1.100 tel +1 (555) 123-4567"), ALL.filter(k => k !== "net"));
    eq(labels(noNet), ["phone"], "ip gone, not re-flagged as a phone");
    const noSecrets = Redact.findSensitive(tsv("mail a@b.io key ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123"), ["email"]);
    eq(labels(noSecrets), ["email"]);
    eq(Redact.findSensitive(tsv("mail a@b.io"), []).boxes, []);
});

test("low-confidence words are ignored unless long enough to be a secret", () => {
    eq(Redact.findSensitive(tsv("mail a@b.io", { conf: 20 }), ALL).boxes, []);
    const found = Redact.findSensitive(tsv("KEY=sk-ant-api03-Zx9Qw2Lm8Np4Rt6Yu1Io3Pa5Sd7Fg0Hj2Kl4Zx9Qw2", { conf: 4 }), ALL);
    eq(labels(found), ["API key"]);
});

test("matches never cross OCR lines", () => {
    // Each half is harmless on its own; joined they would form a card number.
    const found = Redact.findSensitive(tsv("4111 1111 \n 1111 1111"), ALL);
    eq(found.boxes, []);
});

test("summary reads like a sentence", () => {
    eq(Redact.summarize({ email: 2, token: 1 }), "Hid 2 emails and 1 token");
    eq(Redact.summarize({ email: 1, token: 1, "IP address": 3 }), "Hid 1 email, 1 token and 3 IP addresss");
});

test("dedupe keeps the larger box and drops the one it swallows", () => {
    const kept = Redact.dedupe([
        { x: 0, y: 0, w: 100, h: 20, label: "token" },
        { x: 10, y: 2, w: 40, h: 16, label: "email" },
        { x: 200, y: 0, w: 50, h: 20, label: "phone" }
    ]);
    eq(kept.map(b => b.label), ["token", "phone"]);
});

// ----------------------------------------------------------------- Code.js

const pal = Code.defaultPalette("#eeeeee");
const ESC = "\x1b[";

test("truecolor runs become font tags, spaces and newlines survive", () => {
    const html = Code.ansiToHtml(ESC + "38;2;255;0;0mfn" + ESC + "0m main()\n  x\n", pal);
    eq(html, '<font color="#ff0000">fn</font>&nbsp;main()<br>&nbsp;&nbsp;x');
});

test("line numbers are tinted half way to the background, code is not", () => {
    eq(Code.gutterColor("#ffffff", "#000000"), "#737373");
    eq(Code.gutterColor("#e6e6e6", "#1e222a"), "#787a7f");
    eq(Code.gutterColor("nope", "#000000"), "", "bad input tints nothing");
    const html = Code.ansiToHtml("   1 fn main()\n   2     x\n     y", pal, "#737373");
    eq(html, '<font color="#737373">&nbsp;&nbsp;&nbsp;1&nbsp;</font>fn&nbsp;main()<br>'
           + '<font color="#737373">&nbsp;&nbsp;&nbsp;2&nbsp;</font>&nbsp;&nbsp;&nbsp;&nbsp;x<br>'
           + '&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;y', "a wrapped continuation keeps its plain gutter");
    eq(Code.ansiToHtml("   1 fn", pal, ""), "&nbsp;&nbsp;&nbsp;1&nbsp;fn", "no color, no tint");
});

test("16-color codes go through the palette, 256-color through the cube", () => {
    const html = Code.ansiToHtml(ESC + "35mkw" + ESC + "0m " + ESC + "38;5;238mnum" + ESC + "0m " + ESC + "38;5;196mr", pal);
    eq(html, '<font color="' + pal.colors[5] + '">kw</font>&nbsp;<font color="#444444">num</font>&nbsp;<font color="#ff0000">r</font>');
    eq(Code.color256(15, pal), pal.colors[15]);
    eq(Code.color256(16, pal), "#000000");
    eq(Code.color256(231, pal), "#ffffff");
});

test("bold, italic and underline nest and reset", () => {
    eq(Code.ansiToHtml(ESC + "1m" + ESC + "3ma" + ESC + "23mb" + ESC + "0mc", pal), "<b><i>a</i></b><b>b</b>c");
    eq(Code.ansiToHtml(ESC + "4mu" + ESC + "24mv", pal), "<u>u</u>v");
});

test("html is escaped and tabs expand", () => {
    eq(Code.ansiToHtml("<a & b>\tc", pal), "&lt;a&nbsp;&amp;&nbsp;b&gt;&nbsp;&nbsp;&nbsp;&nbsp;c");
});

test("non-SGR escapes are dropped and trailing newlines trimmed", () => {
    eq(Code.ansiToHtml(ESC + "Kx" + ESC + "2Jy\n\n", pal), "xy");
    eq(Code.lineCount("a\nb\n\n"), 2);
    eq(Code.lineCount(""), 0);
});

test("the omarchy palette comes from colors.toml with sensible fallbacks", () => {
    const p = Code.paletteFromTheme("background=#111C18\nforeground=#C1C497\nred=#FF5345\nmuted=#53685B\nbright_red=#DB9F9C\n", "#ffffff");
    eq([p.bg, p.fg, p.colors[0], p.colors[1], p.colors[7], p.colors[8], p.colors[9]],
       ["#111c18", "#c1c497", "#111c18", "#ff5345", "#c1c497", "#53685b", "#db9f9c"]);
    eq(p.colors[2], Code.XTERM[2], "missing color falls back to xterm");
    eq(Code.paletteFromTheme("", "#abcdef").fg, "#abcdef");
});

test("language guessing", () => {
    const cases = {
        rs:   "pub fn main() {\n    let mut x = 1;\n}",
        go:   "package main\n\nfunc main() {\n\tx := 1\n}",
        py:   "import os\n\ndef main():\n    print(os.getcwd())",
        js:   "const x = require('fs');\nexport default () => x;",
        ts:   "interface User { name: string }\nconst u: User = { name: 'a' };",
        json: "{\"a\": [1, 2], \"b\": null}",
        sh:   "#!/bin/bash\nfor f in *; do echo \"$f\"; done",
        c:    "#include <stdio.h>\nint main(void) { return 0; }",
        cpp:  "#include <iostream>\nint main() { std::cout << 1; }",
        sql:  "SELECT id, name FROM users WHERE id = 1;",
        yaml: "name: postcard\nversion: 1\nkinds:\n  - overlay",
        toml: "[package]\nname = \"postcard\"",
        css:  ".card { color: red; margin: 0; }",
        html: "<div class=\"x\"><span>hi</span></div>",
        md:   "# Title\n\nSome text\n\n```sh\nls\n```",
        lua:  "local function f(x)\n  return x\nend",
        java: "public class A { public static void main(String[] a) { System.out.println(1); } }",
        cs:   "using System;\nnamespace X { public class A { } }",
        txt:  "Just a sentence with nothing in particular."
    };
    for (const k in cases) eq(Code.guessLanguage(cases[k]), k, "guess for " + k);
});

test("a gradient always yields the same number of stops", () => {
    const n = Model.GRADIENT_STOPS;

    // Two colors: the pair, then the tail repeating the last one at the end,
    // which renders the same as a two-stop gradient.
    const two = Model.gradientStops(Model.gradientByKey("dusk").stops);
    eq(two.length, n, "padded to the slot count");
    eq(two[0].at, 0); eq(two[0].color, "#3b2f5e");
    eq(two[1].at, 1); eq(two[1].color, "#7b5ea7");
    ok(two.slice(2).every(s => s.at === 1 && s.color === "#7b5ea7"), "tail repeats");

    // Three and four colors spread evenly across the whole run.
    const three = Model.gradientStops(Model.gradientByKey("aurora").stops);
    eq(three.length, n);
    eq(three[1].at, 0.5, "middle color sits halfway");
    eq(three[2].color, "#9fe0a8", "and the last one lands at the end");
    const four = Model.gradientStops(Model.gradientByKey("nebula").stops);
    eq(Math.round(four[1].at * 100) / 100, 0.33);
    eq(Math.round(four[2].at * 100) / 100, 0.67);

    // A hand-placed stop keeps its position, and is clamped into range.
    const hand = Model.gradientStops([{ at: 0, color: "#000000" },
                                      { at: 0.2, color: "#ff0000" },
                                      { at: 4, color: "#ffffff" }]);
    eq(hand[1].at, 0.2, "kept where it was put");
    eq(hand[2].at, 1, "and clamped");

    // Degenerate input still fills every slot, or the stage's bindings break.
    eq(Model.gradientStops([]).length, n, "nothing at all");
    eq(Model.gradientStops(["#123456"]).length, n, "a single color");
    eq(Model.gradientStops(["#123456"])[0].at, 0);
    ok(Model.gradientStops(["#123456"]).every(s => s.color === "#123456"));

    const linear = Model.GRADIENTS.filter(g => !Model.gradientIsMesh(g));
    ok(linear.some(g => g.stops.length > 2), "some presets turn through a color");
    ok(linear.every(g => g.stops.length <= n), "and none exceeds the slots");
    eq(Model.gradientStopCount("aurora"), 3);
    eq(Model.gradientStopCount("dusk"), 2);
});

test("auto shades one color instead of pairing two dominants", () => {
    const lum = h => Model.luminance(Model.parseHex(h));
    const spread = (a, b) => {
        const p = Model.parseHex(a), q = Model.parseHex(b);
        return Math.round(Math.hypot(p.r - q.r, p.g - q.g, p.b - q.b));
    };

    const dark = Model.autoGradient("#1e1e24");
    eq(dark.length, 2, "two stops");
    ok(lum(dark[0]) < lum(dark[1]), "a dark source lifts rather than darkens");
    ok(lum(dark[1]) < 140, "and stays on the dark side of the range");

    const light = Model.autoGradient("#eceef0");
    ok(lum(light[0]) > lum(light[1]), "a light source darkens rather than lifts");
    ok(lum(light[1]) > 120, "and stays on the light side");

    // The whole point: the hue survives, because both stops come from the
    // same color. Pairing two dominants used to drag a blue backdrop through
    // olive on its way to a green one.
    const blue = Model.autoGradient("#203141").map(Model.parseHex);
    ok(blue.every(c => c.b > c.g && c.g > c.r), "a blue source stays blue");

    // And the ramp is about as long as a preset's, so it bands no worse.
    const preset = Model.gradientByKey("dusk").stops;
    const near = spread(preset[0], preset[1]);
    for (const src of ["#1e1e24", "#203141", "#eceef0", "#8a6d3b"]) {
        const g = Model.autoGradient(src);
        ok(Math.abs(spread(g[0], g[1]) - near) < 45,
           src + " spreads like a preset (" + spread(g[0], g[1]) + " vs " + near + ")");
    }

    eq(Model.autoGradient("not a color").length, 0, "garbage yields nothing");
});

test("a multipoint preset places its colors around the frame", () => {
    const mesh = Model.GRADIENTS.filter(Model.gradientIsMesh);
    ok(mesh.length >= 10, "there are multipoint presets");
    ok(mesh.every(g => g.base && !g.stops), "each has a base and no ramp");
    ok(mesh.every(g => Model.meshPoints(g).length >= 3), "and at least three points");

    // A ramp is not a mesh and a mesh is not a ramp; nothing carries both.
    ok(!Model.gradientIsMesh(Model.gradientByKey("dusk")), "dusk is a ramp");
    ok(Model.gradientIsMesh(Model.gradientByKey("bloom")), "bloom is a mesh");
    eq(Model.gradientStopCount("bloom"), 0, "a mesh has no stops to count");
    eq(Model.meshPoints(Model.gradientByKey("dusk")).length, 0, "and a ramp has no points");

    const p = Model.meshPoints(Model.gradientByKey("bloom"))[0];
    eq(p.x, 0.18); eq(p.y, 0.2); eq(p.color, "#6d4bd6");
    ok(p.r > 0, "with a radius to fade over");

    // Points are kept near the frame and given a usable radius, so a bad
    // preset cannot push a fill somewhere it will never be seen.
    const odd = Model.meshPoints({ points: [
        { x: 9, y: -9, r: 0, color: "#ffffff" },
        { x: 0.5, y: 0.5, color: "#000000" },
        { x: 0.5, y: 0.5 }
    ] });
    eq(odd.length, 2, "a point without a color is dropped");
    eq(odd[0].x, 1.5, "x clamped");
    eq(odd[0].y, -0.5, "y clamped");
    ok(odd[0].r > 0, "radius floored");
    ok(odd[1].r > 0, "a missing radius still gets one");
});

test("a number reads against the badge it sits on", () => {
    eq(Model.textOn("#ffffff"), "#1b1b1b", "dark on white");
    eq(Model.textOn("#ffbd2e"), "#1b1b1b", "and on a light amber");
    eq(Model.textOn("#111111"), "#f0f0f0", "light on black");
    eq(Model.textOn("#b0577f"), "#f0f0f0", "and on a mid plum");
    // A QML colour arrives with its alpha in front when it is not opaque.
    eq(Model.textOn("#ccffffff"), "#1b1b1b", "the alpha is not part of the colour");
    eq(Model.textOn(""), "#e8e8e8", "and nothing readable falls back");
});

test("a press picks the mark it lands on, not the box around it", () => {
    const box = { kind: "box", x: 10, y: 10, w: 100, h: 50, width: 4 };
    ok(Model.hitAnnotation(box, 10, 35, 6), "on the left edge");
    ok(Model.hitAnnotation(box, 60, 12, 6), "on the top edge");
    ok(!Model.hitAnnotation(box, 60, 35, 6), "but not in the hollow middle");
    ok(!Model.hitAnnotation(box, 200, 35, 6), "nor outside it");

    const ell = { kind: "ellipse", x: 0, y: 0, w: 100, h: 100, width: 4 };
    ok(Model.hitAnnotation(ell, 0, 50, 6), "on the ring");
    ok(!Model.hitAnnotation(ell, 50, 50, 6), "not in the middle");
    ok(!Model.hitAnnotation(ell, 4, 4, 6), "nor in the corner of its box");

    // A text label has no size of its own: the delegate is as big as the
    // text, and passes that in. Without it only the very corner was clickable.
    const label = { kind: "text", x: 10, y: 10, w: 0, h: 0, width: 4 };
    ok(Model.hitAnnotation(label, 60, 20, 6, 120, 30), "over the text");
    ok(!Model.hitAnnotation(label, 60, 20, 6), "and nowhere near it without the size");
    ok(!Model.hitAnnotation(label, 200, 20, 6, 120, 30), "past the end of the text");

    // The filled kinds are their whole box, which is what they look like.
    ok(Model.hitAnnotation({ kind: "highlight", x: 0, y: 0, w: 80, h: 20, width: 4 }, 40, 10, 6));
    ok(Model.hitAnnotation({ kind: "redact", x: 0, y: 0, w: 80, h: 20, width: 4 }, 40, 10, 6));

    const arrow = { kind: "arrow", x: 0, y: 0, w: 100, h: 0, width: 4, style: "straight" };
    ok(Model.hitAnnotation(arrow, 50, 0, 6), "on the shaft");
    ok(Model.hitAnnotation(arrow, 98, 2, 6), "and at the head");
    ok(!Model.hitAnnotation(arrow, 50, 30, 6), "not well off it");

    // A curved arrow is where it is drawn, not on the chord it spans.
    const bent = { kind: "arrow", x: 0, y: 0, w: 100, h: 0, width: 4, style: "curved" };
    ok(!Model.hitAnnotation(bent, 50, 0, 6), "the chord is bare");
    ok(Model.hitAnnotation(bent, 50, -11, 6), "the curve is where the bow is");
});

test("a selected mark is pulled about by its handles", () => {
    const box = { kind: "box", x: 10, y: 10, w: 100, h: 50, width: 4 };
    const h = Model.resizeHandles(box);
    eq(h.length, 8, "four corners and four sides");
    eq(h[0].key, "tl"); eq(h[0].x, 10); eq(h[0].y, 10);
    eq(h[2].key, "br"); eq(h[2].x, 110); eq(h[2].y, 60);

    // Drawn backwards, the handles are still the corners of what is seen.
    const back = Model.resizeHandles({ kind: "box", x: 110, y: 60, w: -100, h: -50, width: 4 });
    eq(back[0].x, 10); eq(back[0].y, 10);

    // An arrow is held by its ends, which are not corners of a box.
    const ends = Model.resizeHandles({ kind: "arrow", x: 10, y: 10, w: -60, h: 40, width: 4 });
    eq(ends.length, 2);
    eq(ends[0].key, "tail"); eq(ends[0].x, 10); eq(ends[0].y, 10);
    eq(ends[1].key, "tip"); eq(ends[1].x, -50); eq(ends[1].y, 50);

    eq(Model.resizeHandles({ kind: "text", x: 0, y: 0, w: 0, h: 0 }).length, 0,
       "a text label has no handles until it is shown");
    const label = Model.resizeHandles({ kind: "text", x: 5, y: 5, w: 0, h: 0 }, 100, 40);
    eq(label.length, 4, "corners only, so the text keeps its shape");
    eq(label[2].key, "br"); eq(label[2].x, 105); eq(label[2].y, 45);

    // The corner opposite the one in hand stays put.
    const br = Model.resizeAnnotation(box, "br", 200, 100);
    eq(br.x, 10); eq(br.y, 10); eq(br.w, 190); eq(br.h, 90);
    const tl = Model.resizeAnnotation(box, "tl", 0, 0);
    eq(tl.x, 0); eq(tl.y, 0); eq(tl.w, 110); eq(tl.h, 60);

    // Pulled past that corner it turns inside out rather than going negative.
    const past = Model.resizeAnnotation(box, "tl", 200, 100);
    eq(past.x, 110); eq(past.y, 60); eq(past.w, 90); eq(past.h, 40);

    // Never smaller than something that can be grabbed again.
    const tiny = Model.resizeAnnotation(box, "br", 11, 11);
    eq(tiny.w, 8); eq(tiny.h, 8);

    // A step badge is a circle, so its sides stay equal.
    const step = Model.resizeAnnotation({ kind: "step", x: 0, y: 0, w: 30, h: 30, width: 4 },
                                        "br", 90, 40);
    eq(step.w, 90); eq(step.h, 90);

    // A side sits at the middle of its edge and moves that edge alone, the
    // other axis untouched however the pointer strays.
    eq(h[4].key, "t"); eq(h[4].x, 60); eq(h[4].y, 10);
    eq(h[5].key, "r"); eq(h[5].x, 110); eq(h[5].y, 35);
    const top = Model.resizeAnnotation(box, "t", 500, 0);
    eq(top.x, 10); eq(top.y, 0); eq(top.w, 100); eq(top.h, 60);
    const right = Model.resizeAnnotation(box, "r", 200, -80);
    eq(right.x, 10); eq(right.y, 10); eq(right.w, 190); eq(right.h, 50);
    const bottom = Model.resizeAnnotation(box, "b", 0, 100);
    eq(bottom.y, 10); eq(bottom.h, 90); eq(bottom.w, 100);
    const left = Model.resizeAnnotation(box, "l", 150, 0);
    eq(left.x, 110); eq(left.w, 40, "pulled past the right edge it turns over");
    eq(Model.resizeAnnotation(box, "t", 0, 58).h, 8, "and never below a grabbable size");

    for (const kind of ["box", "ellipse", "highlight", "redact", "spotlight"])
        eq(Model.resizeHandles({ kind, x: 0, y: 0, w: 50, h: 50, width: 4 }).length, 8, kind);
    eq(Model.resizeHandles({ kind: "step", x: 0, y: 0, w: 30, h: 30, width: 4 }).length, 4,
       "a step badge would stop being round, so corners only");

    // An arrow end moves on its own; the other stays where it was.
    const tail = Model.resizeAnnotation({ kind: "arrow", x: 0, y: 0, w: 100, h: 50 }, "tail", 20, 10);
    eq(tail.x, 20); eq(tail.y, 10); eq(tail.w, 80); eq(tail.h, 40);
    const tip = Model.resizeAnnotation({ kind: "arrow", x: 0, y: 0, w: 100, h: 50 }, "tip", 20, 10);
    eq(tip.x, 0); eq(tip.y, 0); eq(tip.w, 20); eq(tip.h, 10);
});

test("a crop takes the marks that were only on what it cuts away", () => {
    const inside = { kind: "box", x: 10, y: 10, w: 50, h: 50 };
    ok(Model.overlapsRect(inside, 0, 0, 100, 100));
    ok(!Model.overlapsRect({ kind: "box", x: 200, y: 10, w: 50, h: 50 }, 0, 0, 100, 100),
       "past the right edge");
    ok(!Model.overlapsRect({ kind: "box", x: 10, y: -80, w: 50, h: 50 }, 0, 0, 100, 100),
       "and above the top");
    ok(Model.overlapsRect({ kind: "box", x: 80, y: 10, w: 50, h: 50 }, 0, 0, 100, 100),
       "half in is still in");
    ok(Model.overlapsRect({ kind: "text", x: 40, y: 40, w: 0, h: 0 }, 0, 0, 100, 100),
       "a text label has no size of its own but is somewhere");
    ok(!Model.overlapsRect({ kind: "box", x: 10, y: 10, w: -50, h: -50 }, 20, 20, 100, 100),
       "measured as it is seen, not as it was drawn");
});

test("a crop selection is squared up against the picture", () => {
    // Drawn up and to the left, and running off two edges of a 400x200 shot.
    const r = Model.cropRect(300, 150, -500, -400, 400, 200);
    eq(r.x, 0); eq(r.y, 0); eq(r.w, 300); eq(r.h, 150);

    const inside = Model.cropRect(50, 20, 100, 60, 400, 200);
    eq(inside.x, 50); eq(inside.w, 100); eq(inside.h, 60);

    // Off the far edge, and rounded to whole pixels.
    const over = Model.cropRect(350.4, 180.6, 120, 90, 400, 200);
    eq(over.x, 350); eq(over.w, 50); eq(over.y, 181); eq(over.h, 19);

    ok(!Model.cropUsable(Model.cropRect(10, 10, 4, 400, 400, 200)), "a stray click is not a crop");
    ok(!Model.cropUsable(null));
    // A QML rect arrives spelling its size width/height rather than w/h.
    ok(Model.cropUsable({ x: 0, y: 0, width: 100, height: 60 }), "a QML rect is measured too");
    eq(Model.cropInSource({ x: 1, y: 2, width: 30, height: 40 }, 0, 0).w, 30);
    ok(Model.cropUsable(inside));

    // A second crop is measured against the file, not against the first cut.
    eq(Model.cropInSource({ x: 10, y: 5, w: 100, h: 50 }, 40, 20).x, 50);
    eq(Model.cropInSource({ x: 10, y: 5, w: 100, h: 50 }, 40, 20).y, 25);
    eq(Model.cropInSource({ x: 10, y: 5, w: 100, h: 50 }, 40, 20).w, 100);
});

test("an arrow is drawn from its style", () => {
    const head = 10;
    // Flat run to the right: the straight shaft sits on the line, stops short
    // of the head, and the head points the way it was drawn.
    const s = Model.arrowShape(100, 0, "straight", head);
    eq(s.tailY, 0); eq(s.tipX, 100);
    eq(s.cy, 0, "no bow");
    eq(Math.round(s.angEnd * 100) / 100, 0, "the head points along the run");
    eq(s.sx, 0, "the tail is where it was drawn");
    ok(s.ex < 100 && s.ex > 90, "the shaft stops short of the head");
    ok(s.headEnd && !s.headStart);

    // Drawn up and to the left, the tip is the far corner, not the origin.
    const back = Model.arrowShape(-100, -40, "straight", head);
    eq(back.tailX, 100); eq(back.tailY, 40);
    eq(back.tipX, 0); eq(back.tipY, 0);

    // A curve leaves the chord: its control point is off to one side, and
    // both ends aim at it rather than at each other.
    const c = Model.arrowShape(100, 0, "curved", head);
    eq(c.cx, 50, "still half way along");
    eq(c.cy, -22, "and a fifth of the run to one side");
    ok(c.angEnd > 0.3, "so the head turns with the curve");
    ok(c.ey < 0, "and the shaft ends above the chord");

    // A line has no head at all, so nothing is trimmed off it.
    const line = Model.arrowShape(100, 0, "line", head);
    ok(!line.headEnd && !line.headStart);
    eq(line.sx, 0); eq(line.ex, 100, "the shaft runs the whole way");

    // Two heads, and the shaft short at both ends.
    const two = Model.arrowShape(100, 0, "double", head);
    ok(two.headEnd && two.headStart);
    ok(two.sx > 0 && two.ex < 100, "trimmed at both ends");
    eq(Math.round(Math.abs(two.angStart) * 100) / 100, 3.14, "the tail head points back");

    // An unknown style, and an annotation made before styles existed, are
    // both the plain arrow.
    eq(Model.arrowShape(100, 0, "", head).headEnd, true);
    eq(Model.arrowShape(100, 0, undefined, head).cy, 0);
    eq(Model.newAnnotation("arrow", 0, 0).style, "", "an arrow starts without one");
});

test("a curved arrow is bent by the handle half way along it", () => {
    const head = 10;
    const a = Object.assign(Model.newAnnotation("arrow", 100, 100), { w: 200, h: 0, style: "curved" });
    eq(a.bend, Model.ARROW_BOW, "a new arrow bows as curves always have");
    eq(Model.arrowShape(200, 0, "curved", head, -0.5).cy, 100, "a bend to the other side");
    eq(Model.arrowShape(200, 0, "curved", head, 9).cy, -200, "held to the most a curve can take");
    eq(Model.arrowShape(200, 0, "straight", head, 0.5).cy, 0, "and only a curve bends");

    const keys = hs => hs.map(h => h.key).join();
    eq(keys(Model.resizeHandles(a)), "tail,tip,bend");
    eq(keys(Model.resizeHandles(Object.assign({}, a, { style: "straight" }))), "tail,tip", "a straight arrow has its ends only");

    // The handle sits on the curve, half way from the chord to the control point.
    const mid = Model.resizeHandles(a)[2];
    eq([mid.x, mid.y], [200, 100 - 200 * Model.ARROW_BOW / 2]);
    eq(Model.resizeAnnotation(a, "bend", mid.x, mid.y).bend, Model.ARROW_BOW, "put back where it was, it changes nothing");
    eq(Model.resizeAnnotation(a, "bend", 260, 160).bend, -0.6, "pulled below, it bows below; along the line counts for nothing");
    eq(Model.resizeAnnotation(a, "bend", 200, 100).bend, 0, "on the chord it is straight");
    eq(Model.resizeAnnotation(a, "bend", 200, -1000).bend, Model.ARROW_BOW_MAX);
    eq(Model.resizeAnnotation(Object.assign({}, a, { w: 0 }), "bend", 0, 0), {}, "an arrow with no length has nothing to bend");

    // The whole curve takes a press, however far it bows out of its box.
    const far = Object.assign({}, a, { bend: -1 });
    ok(Model.hitAnnotation(far, 200, 200, 6), "at the far point of the bow");
    ok(!Model.hitAnnotation(far, 200, 100, 6), "but not on the chord it left");
    eq(Model.arrowBulge(far), 100);
    eq(Model.arrowBend({}), Model.ARROW_BOW, "a row from before bends had one bends as before");
});

test("the spotlight dim is one path with a hole per spotlight", () => {
    const holes = Model.spotlightHoles([
        { kind: "box", x: 0, y: 0, w: 10, h: 10 },
        { kind: "spotlight", x: 30, y: 40, w: 20, h: 20 },
        { kind: "spotlight", x: 90, y: 90, w: -20, h: -20 }
    ], 5, "rect");
    eq(holes.length, 2, "only spotlights punch holes");
    eq(holes[0].x, 35, "moved past the inset");
    eq(holes[1].x, 75, "a hole drawn up and to the left is normalised");
    eq(holes[1].w, 20);

    // Two subpaths: the picture, then the hole. Odd-even fills between them.
    const one = Model.spotlightPath(100, 100, 0, 0, [{ x: 20, y: 20, w: 30, h: 30 }]);
    eq(one.split("M").length - 1, 2, "one hole, two subpaths");
    ok(one.indexOf("M20,20H50V50H20V20Z") !== -1, "the hole is where it was put");
    eq(Model.spotlightPath(100, 100, 0, 0, []).split("M").length - 1, 1, "no spotlight, no hole");

    // A hole hanging off the picture is clamped: past the outline the odd-even
    // rule would fill it in rather than punch it out.
    const over = Model.spotlightPath(100, 100, 0, 0, [{ x: -40, y: -40, w: 80, h: 80 }]);
    ok(over.indexOf("M0,0H40V40H0V0Z") !== -1, "clamped to the picture");
    eq(Model.spotlightPath(100, 100, 0, 0, [{ x: 200, y: 0, w: 20, h: 20 }]).split("M").length - 1, 1,
       "a hole entirely outside is dropped");

    // Reaching into a rounded corner, the hole is clipped to the card, so
    // nothing outside the card is filled in: in the very corner, nor a few
    // pixels along from it, which a hole taking the corner's radius only
    // when it started exactly at the corner left as a dark wedge.
    const hole = (p) => p.split("M").slice(2).join("M");   // subpath 1 is the picture
    ok(!fillsAt(Model.spotlightPath(100, 100, 12, 8, [{ x: 0, y: 0, w: 50, h: 50 }]), 1, 1),
       "the very corner, outside the card, is left alone");
    const along = Model.spotlightPath(100, 100, 30, 30, [{ x: 5, y: 0, w: 50, h: 50 }]);
    ok(!fillsAt(along, 6, 3), "nor a hole starting a little along the top");
    ok(!fillsAt(along, 40, 20), "the hole is lit");
    ok(fillsAt(along, 70, 70), "and the rest dimmed");
    ok(!fillsAt(Model.spotlightPath(100, 100, 30, 30, [{ x: 0, y: 0, w: 20, h: 20, shape: "ellipse" }]), 4, 4),
       "nor a small ellipse in the corner");
    ok(hole(Model.spotlightPath(100, 100, 12, 8, [{ x: 20, y: 20, w: 50, h: 50 }]))
        .indexOf("A") === -1, "a hole away from the corners stays square");

    // Overlapping holes stay lit where they overlap, however many.
    const two = Model.spotlightPath(100, 100, 0, 0, [{ x: 10, y: 10, w: 40, h: 40 }, { x: 30, y: 30, w: 40, h: 40 }]);
    ok(!fillsAt(two, 40, 40), "lit where two overlap");
    ok(!fillsAt(two, 20, 20) && !fillsAt(two, 60, 60), "and in each alone");
    ok(fillsAt(two, 85, 15), "dimmed outside both");
    const three = Model.spotlightPath(100, 100, 0, 0, [{ x: 10, y: 10, w: 40, h: 40 }, { x: 30, y: 30, w: 40, h: 40 },
                                                       { x: 20, y: 20, w: 40, h: 40 }]);
    ok(!fillsAt(three, 40, 40), "lit where three overlap");
    ok(!fillsAt(three, 25, 45) && !fillsAt(three, 55, 35), "and where two of the three do");

    // An ellipse closes on itself, so the fill has an inside to leave alone.
    const oval = Model.spotlightPath(100, 100, 0, 0, [{ x: 0, y: 0, w: 100, h: 60, shape: "ellipse" }]);
    ok(oval.indexOf("M0,30A50,30 0 0 1 100,30A50,30 0 0 1 0,30Z") !== -1, "two half arcs");

    // A rounded hole's corners follow its shorter side.
    const rounded = hole(Model.spotlightPath(100, 100, 0, 0, [{ x: 20, y: 20, w: 50, h: 30, shape: "rounded" }]));
    eq("M" + rounded, "M26,20H64A6,6 0 0 1 70,26V44A6,6 0 0 1 64,50H26A6,6 0 0 1 20,44V26A6,6 0 0 1 26,20Z",
       "a fifth of 30 on every corner");
    ok(!fillsAt(Model.spotlightPath(100, 100, 12, 0, [{ x: 0, y: 0, w: 50, h: 30, shape: "rounded" }]), 1, 1),
       "a rounded hole in a sharper card corner is clipped to the card too");

    // The ring follows the holes alone, not the picture's outline.
    const cards = [{ x: 0, y: 0, w: 100, h: 100, top: 0, bottom: 0 }];
    eq(Model.spotlightHolesPath(cards, [{ x: 20, y: 20, w: 30, h: 30 }]), "M20,20H50V50H20V20Z");
    eq(Model.spotlightHolesPath(cards, [{ x: 20, y: 20, w: 30, h: 30 }], 1), "M21,21H49V49H21V21Z",
       "inset by half its stroke, so it stays inside the hole");
    eq(Model.spotlightHolesPath(cards, []), "", "no spotlight, no ring");
    eq(Model.spotRingWidth(1920, 1080), 4);
    eq(Model.spotRingWidth(300, 200), 2, "never thinner than 2px");

    // The lens is handed the hole's own corners and the card to clip to.
    const boxes = Model.spotlightHoleBoxes([{ x: 0, y: 0, w: 100, h: 100, top: 12, bottom: 0 }],
        [{ x: 0, y: 0, w: 50, h: 30, shape: "rounded" }, { x: 40, y: 40, w: 20, h: 20, shape: "ellipse" }]);
    eq([boxes[0].tl, boxes[0].tr, boxes[0].br, boxes[0].bl], [6, 6, 6, 6], "its own corners");
    eq([boxes[0].clipped, boxes[1].clipped], [true, false], "clipped only where it reaches a rounded corner");
    eq(boxes[0].card.top, 12);
    eq(boxes[1].shape, "ellipse");
});

test("a magnifying spotlight shows the middle of its box at whole pixels", () => {
    eq(Model.spotZoom(3), 3);
    eq(Model.spotZoom("4"), 4, "as the command line sends it");
    eq(Model.spotZoom(7), 1, "anything else is off");
    eq(Model.spotZoom(1), 1);
    eq(Model.spotLensArea(100, 100, 80, 40, 2), { x: 120, y: 110, w: 40, h: 20 }, "a quarter of the box, centred");
    eq(Model.spotLensArea(0, 0, 100, 50, 3), { x: 34, y: 17, w: 33, h: 17 }, "rounded to whole pixels");
    // The lens is exactly zoom times what it shows, so every block is the
    // same size, centred on the hole and starting on a whole pixel.
    const box = { x: 10.4, y: 20, w: 101, h: 40 };
    const area = Model.spotLensArea(box.x, box.y, box.w, box.h, 2);
    const lens = Model.spotLensBox(box, area, 2, 0);
    eq([lens.w, lens.h], [area.w * 2, area.h * 2], "zoom times the area, whatever the box");
    ok(Number.isInteger(lens.x) && Number.isInteger(lens.y), "on a whole pixel");
    near(lens.x + lens.w / 2, box.x + box.w / 2, 1.5, "centred on the hole");
    eq(Model.TOOLS.indexOf("magnify"), -1, "the magnifier is no tool any more");
    ok(Model.TOOLS.indexOf("crop") !== -1 && Model.TOOLS.indexOf("select") !== -1);
});

test("every export format saves under its own extension", () => {
    eq(Model.exportExtension("png"), "png");
    eq(Model.exportExtension("jpg"), "jpg");
    eq(Model.exportExtension("webp"), "webp");
    eq(Model.exportExtension("tiff"), "png", "an unknown format is saved as the PNG it was rendered as");
    eq(Model.withExtension("/home/a/shot.png", "webp"), "/home/a/shot.webp");
});

test("settings come back off disk as the kind of value they should be", () => {
    eq(Model.cleanSettings(null).saveCopies, true, "no file keeps today's behaviour");
    eq(Model.cleanSettings({ saveCopies: false }).saveCopies, false);
    eq(Model.cleanSettings({ saveCopies: "no" }).saveCopies, true, "a damaged value falls back");
    eq(Model.cleanSettings(null).captureCopies, false, "a capture is not copied unless asked");
    eq(Model.cleanSettings({ captureCopies: true }).captureCopies, true);
    eq(Model.cleanSettings(null).copyCloses, false, "Copy leaves the editor open unless asked");
    eq(Model.cleanSettings({ copyCloses: true }).copyCloses, true);
    eq(Object.keys(Model.cleanSettings({ stray: 1 })).join(), "saveCopies,captureCopies,copyCloses", "nothing unknown is kept");
});

test("settings come back off disk at this version", () => {
    const read = o => { const m = Model.migrateConfig("settings", o); return Object.assign(m, { settings: Model.cleanSettings(m.data) }); };
    const V = Model.CONFIG_FILES.settings.version;
    const old = read({ saveCopies: false });
    eq(old.from, 0, "a file without a version is the first layout");
    eq(old.settings.saveCopies, false, "and keeps what it said");
    ok(!old.tooNew);
    const newer = read({ version: V + 1, saveCopies: false });
    ok(newer.tooNew, "a newer file is flagged, so it is not written over");
    eq(newer.settings.saveCopies, false, "but still read");
    eq(read(null).settings.saveCopies, true, "no file is the defaults");
    eq(read({ version: "2" }).from, 0, "a version that is not a number is not trusted");
    const file = Model.configFile("settings", Model.cleanSettings({ saveCopies: false, stray: 1 }));
    eq(Object.keys(file).join(), "version,saveCopies,captureCopies,copyCloses", "version first, and nothing unknown");
});

test("every config file is versioned the same way", () => {
    for (const kind of ["settings", "colors", "presets", "recent"]) {
        const spec = Model.CONFIG_FILES[kind];
        eq(spec.migrations.length, spec.version, kind + ": a step for every version before this one");
        const m = Model.migrateConfig(kind, { a: 1 });
        eq(m.from, 0, kind);
        eq(m.data.a, 1, kind + " keeps what it had");
        ok(Model.migrateConfig(kind, { version: spec.version + 1 }).tooNew, kind + " from a newer build");
        const f = Model.configFile(kind, { version: 0, a: 1 });
        eq(Object.keys(f).join(), "version,a", kind + ": version first, not the stale one");
        eq(f.version, spec.version);
    }
    const colors = { customColors: ["#112233"], gradients: [] };
    const back = Model.migrateConfig("colors", colors);
    back.data.customColors.push("#000000");
    eq(colors.customColors.length, 1, "migrating does not touch what was read");
});

test("a chosen save path is given the extension the format needs", () => {
    // magick reads the encoder off the extension, so a typed name without
    // one, or with the other format's, has to be corrected.
    eq(Model.withExtension("/home/a/shot", "png"), "/home/a/shot.png");
    eq(Model.withExtension("/home/a/shot.png", "png"), "/home/a/shot.png");
    eq(Model.withExtension("/home/a/shot.PNG", "png"), "/home/a/shot.PNG", "already right, whatever the case");
    eq(Model.withExtension("/home/a/shot.png", "jpg"), "/home/a/shot.jpg", "the other format is replaced");
    eq(Model.withExtension("/home/a/shot.jpeg", "jpg"), "/home/a/shot.jpeg", "jpeg is a jpg");
    eq(Model.withExtension("/home/a/v1.2 notes", "png"), "/home/a/v1.2 notes.png", "a dot in the name is not an extension");
    eq(Model.withExtension("/home/a.b/shot", "png"), "/home/a.b/shot.png", "nor one in a directory");
});

test("themes resolve, and anything unlisted is an installed Omarchy theme", () => {
    eq(Code.themeByKey("dracula").bat, "Dracula");
    eq(Code.themeByKey("").key, "omarchy", "no key falls back");
    eq(Code.languageLabel("rs"), "Rust");

    // The system themes arrive at runtime from bin/postcard-themes, keyed by
    // their directory name, so an unknown key is one of those rather than
    // an error: it renders as bat's ansi output through that theme's palette.
    const t = Code.themeByKey("tokyo-night");
    eq(t.bat, "ansi", "rendered through the ansi mapping");
    eq(t.system, true, "flagged so the overlay fetches its palette");
    eq(t.bg, "", "colors come from the palette, not the table");
    eq(t.label, "Tokyo Night", "directory name becomes a readable label");
    eq(Code.themeByKey("catppuccin-latte").label, "Catppuccin Latte");
    eq(Code.themeByKey("nord").system, true, "bat's Nord no longer shadows Omarchy's");
});

test("a capture is immediate unless it asks for a delay", () => {
    for (const mode of ["region", "windows", "fullscreen", "smart", "last"])
        eq(Model.captureRequest(mode), { mode, seconds: 0 });
    eq(Model.captureRequest("unknown").mode, "region", "an unknown mode is a region");
    eq(Model.captureRequest("").mode, "region");
});

test("a delay arrives either beside the mode or inside it as JSON", () => {
    for (const seconds of [0, 3, 5, 10, 60]) {
        eq(Model.captureRequest("windows", seconds), { mode: "windows", seconds }, "summon");
        eq(Model.captureRequest(JSON.stringify({ mode: "fullscreen", delay: seconds })),
           { mode: "fullscreen", seconds }, "call");
    }
    eq(Model.captureRequest(' {"delay":5}'), { mode: "region", seconds: 5 }, "leading space, no mode");
});

test("a delay that is not 0 to 60 whole seconds is refused, not rounded", () => {
    for (const delay of [-1, 61, 1.5, NaN, Infinity, "5", null, true, {}, []])
        eq(Model.captureRequest("fullscreen", delay), { error: "bad delay" }, JSON.stringify(delay));
    eq(Model.captureRequest('{"mode":"fullscreen","delay":"5"}'), { error: "bad delay" });
    eq(Model.captureRequest('{"mode":'), { error: "bad json" });
});

test("hex is read however it is typed, and refused when it is not hex", () => {
    eq(Model.normaliseHex("#ABC"), "#aabbcc");
    eq(Model.normaliseHex(" 1e222a "), "#1e222a");
    eq(Model.normaliseHex("#1E222A"), "#1e222a");
    for (const bad of ["", "#12345", "#ggg", "red", "#1e222a00", null])
        eq(Model.normaliseHex(bad), "", String(bad));
});

test("hsv and hex go round trip", () => {
    for (const hex of ["#000000", "#ffffff", "#ff0000", "#00ff00", "#0000ff", "#1e222a", "#b0577f", "#e3c391"]) {
        const c = Model.hexToHsv(hex);
        eq(Model.hsvToHex(c.h, c.s, c.v), hex, hex);
    }
    eq(Model.hsvToHex(360, 1, 1), "#ff0000", "hue wraps");
    eq(Model.hexToHsv("#808080", 210).h, 210, "a gray keeps the hue it was given");
    eq(Model.hexToHsv("nonsense", 40), { h: 40, s: 0, v: 0 });
});

test("recent custom colors are newest first, unique and few", () => {
    let list = Model.rememberColor([], "#AABBCC");
    eq(list, ["#aabbcc"]);
    list = Model.rememberColor(list, "#112233");
    eq(list, ["#112233", "#aabbcc"]);
    eq(Model.rememberColor(list, "#aabbcc"), ["#aabbcc", "#112233"], "a repeat moves to the front");
    eq(Model.rememberColor(list, "#445566", true), ["#445566", "#aabbcc"],
       "within one visit a new choice replaces the last");
    eq(Model.rememberColor(list, "nope"), list, "nothing that is not a color");
    let many = [];
    for (let i = 0; i < 12; i++) many = Model.rememberColor(many, "#0000" + (10 + i));
    eq(many.length, Model.CUSTOM_COLORS_KEPT);
    eq(many[0], "#000021");
});

test("a custom color can be forgotten however it is spelled", () => {
    eq(Model.forgetColor(["#aabbcc", "#112233"], "#AABBCC"), ["#112233"]);
    eq(Model.forgetColor(["#aabbcc"], "#445566"), ["#aabbcc"], "one not there changes nothing");
    eq(Model.forgetColor(null, "#aabbcc"), []);
});

test("the custom gradient is read from the document, and falls back safely", () => {
    const g = Model.gradientFor("custom", ["#111111", "#222222", "#333333"], 90);
    eq(g.key, "custom"); eq(g.angle, 90); eq(g.stops, ["#111111", "#222222", "#333333"]);
    eq(Model.gradientFor("custom", ["#111111"], undefined).stops, Model.CUSTOM_STOPS,
       "one stop is no gradient");
    eq(Model.gradientFor("custom", [], NaN).angle, Model.CUSTOM_ANGLE);
    eq(Model.gradientFor("custom", ["#1", "#2", "#3", "#4", "#5"], 0).stops.length, Model.CUSTOM_MAX_STOPS);
    eq(Model.gradientFor("ember", null, 0).key, "ember", "a preset is untouched");
    eq(Model.gradientStops(Model.gradientFor("custom", ["#111111", "#222222"], 0).stops).length,
       Model.GRADIENT_STOPS, "and fills the stage's fixed slots");
});

test("saved gradients are edited in place, new ones go first", () => {
    let list = Model.saveGradient([], { id: "a", stops: ["#111111", "#222222"], angle: 90 });
    list = Model.saveGradient(list, { id: "b", stops: ["#333333", "#444444"], angle: 45 });
    eq(list.map(g => g.id), ["b", "a"], "newest first");
    list = Model.saveGradient(list, { id: "a", stops: ["#555555", "#666666", "#777777"], angle: 10 });
    eq(list.map(g => g.id), ["b", "a"], "an edit keeps its place");
    eq(list[1].stops, ["#555555", "#666666", "#777777"]);
    eq(Model.forgetGradient(list, "b").map(g => g.id), ["a"]);
    eq(Model.saveGradient(list, { id: "c", stops: ["#111111"] }), list, "one stop is not saved");
    let many = [];
    for (let i = 0; i < 20; i++) many = Model.saveGradient(many, { id: "g" + i, stops: ["#000000", "#ffffff"], angle: 0 });
    eq(many.length, Model.USER_GRADIENTS_KEPT);
});

test("a saved gradient read back off disk is cleaned up", () => {
    const g = Model.cleanGradient({ id: 7, stops: ["#ABC", "nope", "#112233", "#1", "#223344", "#334455", "#445566"], angle: 400.4 });
    eq(g.id, "7");
    eq(g.stops, ["#aabbcc", "#112233", "#223344", "#334455"], "bad stops dropped, four kept");
    eq(g.angle, 359);
    eq(Model.cleanGradient({ stops: ["#aabbcc", "nope"] }), null);
    eq(Model.cleanGradient("nope"), null);
    ok(Model.cleanGradient({ stops: ["#000000", "#ffffff"] }).id.length > 0, "an id is made up if missing");
});

test("a new gradient starts from the one on show", () => {
    eq(Model.gradientSeed("ember", [], 0), { stops: ["#7a2e2e", "#e0764a"], angle: 120 });
    eq(Model.gradientSeed("custom", ["#010101", "#020202", "#030303"], 33),
       { stops: ["#010101", "#020202", "#030303"], angle: 33 });
    eq(Model.gradientSeed("bloom", [], 0), { stops: Model.CUSTOM_STOPS, angle: Model.CUSTOM_ANGLE },
       "a mesh has no stops to start from");
});

test("marks are kept inside the whole picture", () => {
    const geo = { cardX: 40, cardY: 30, inset: 10, chromeH: 20, frameW: 900, frameH: 700 };
    eq(Model.pictureArea(geo), { x: -50, y: -60, w: 900, h: 700 }, "starting over the padding and title bar");
    const area = { x: -50, y: -60, w: 900, h: 700 };
    eq(Model.clampToArea(-80, 900, area), { x: -50, y: 640 });

    // Several marks move as one and stop at the first edge.
    const boxes = [{ x: 0, y: 0, w: 100, h: 100 }, { x: 700, y: 300, w: 100, h: 100 }];
    eq(Model.fitMove(boxes, 100, 0, area), { dx: 50, dy: 0 }, "the right one reaches the edge");
    eq(Model.fitMove(boxes, -100, -100, area), { dx: -50, dy: -60 }, "the left one reaches the corner");
    eq(Model.fitMove(boxes.concat([{ x: 0, y: 0, w: 2000, h: 50 }]), 30, 0, area), { dx: 30, dy: 0 },
       "one wider than the picture holds nothing back across it");
    eq(Model.fitMove([{ x: -100, y: 0, w: 50, h: 50 }], -10, 0, area).dx, 0, "one already outside goes no further");
    eq(Model.fitMove([{ x: -100, y: 0, w: 50, h: 50 }], 30, 0, area).dx, 30, "but may come back");

    eq(Model.keepInside({ x: 820, y: 0, w: 60, h: 20 }, area), { dx: -30, dy: 0 }, "a label that grew past the edge slides back");
    eq(Model.keepInside({ x: 0, y: 0, w: 1000, h: 20 }, area).dx, 0, "unless it cannot fit");

    // How much of each mark counts.
    eq(Model.markBounds({ kind: "box", x: 10, y: 10, w: -20, h: 30 }), { x: -10, y: 10, w: 20, h: 30 });
    eq(Model.markBounds({ kind: "text", x: 5, y: 5, w: 0, h: 0 }, 80, 24), { x: 5, y: 5, w: 80, h: 24 }, "a label as drawn");
    const curve = { kind: "arrow", style: "curved", x: 0, y: 100, w: 200, h: 0, bend: 0.5 };
    eq(Model.markBounds(curve), { x: 0, y: 50, w: 200, h: 50 }, "a curve with its bulge");
    eq(Model.markBounds(Object.assign({}, curve, { style: "straight" })).h, 0, "a straight arrow, the box between its ends");

    // A curve eases off just enough to fit.
    const tight = { x: -50, y: 80, w: 900, h: 700 };
    const eased = Model.bendInside(curve, tight);
    ok(eased > 0 && eased < 0.5, "flattened, not straightened");
    const r = Model.arrowBounds(curve, eased);
    ok(r.y >= tight.y - 0.01 && r.y < tight.y + 1, "to just inside the top");
    eq(Model.bendInside(curve, area), 0.5, "and left alone where it fits");
    eq(Model.bendInside(Object.assign({}, curve, { bend: -0.5 }), tight), -0.5, "a bend the other way had room");
});

test("a style is the look of the card, not the marks or the tools", () => {
    const doc = Object.assign({}, Model.DEFAULT_STYLE, {
        padding: 8, bgSolid: "#ABCDEF", inkColor: "#ff0000", tool: "arrow", frameTitle: "x"
    });
    const s = Model.styleOf(doc);
    eq(s.padding, 8);
    eq(s.bgSolid, "#abcdef", "a color comes out as its hex");
    ok(!("inkColor" in s) && !("tool" in s) && !("frameTitle" in s), "tools and content stay out");
    eq(Object.keys(s).sort(), Model.STYLE_KEYS.slice().sort());
    ok(Model.sameStyle(Model.DEFAULT_STYLE, Object.assign({}, Model.DEFAULT_STYLE, { inkColor: "#000000" })),
       "a change of ink is not a change of style");
    ok(!Model.sameStyle(Model.DEFAULT_STYLE, Object.assign({}, Model.DEFAULT_STYLE, { radius: 4 })));
});

test("a preset read back off disk keeps only what makes sense", () => {
    const s = Model.cleanStyle({ padding: 12, radius: "big", bgSolid: "nope", bgMode: "solid",
                                 bgCustomStops: ["#111111"], format: "jpg", surprise: 1 });
    eq(s.padding, 12);
    eq(s.radius, Model.DEFAULT_STYLE.radius, "a number that is not a number is ignored");
    eq(s.bgSolid, Model.DEFAULT_STYLE.bgSolid);
    eq(s.bgMode, "solid");
    eq(s.bgCustomStops, Model.CUSTOM_STOPS, "one stop is not a gradient");
    ok(!("surprise" in s));
    eq(Model.cleanStyle({}).shadow, Model.DEFAULT_STYLE.shadow, "a setting it predates gets the default");
    eq(Model.cleanPreset({ name: "   " }), null, "a preset needs a name");
    eq(Model.cleanPreset({ id: "default", name: "Mine" }), null, "and cannot take the built-in's place");
    eq(Model.cleanPreset({ name: "  Social   post " }).name, "Social post");
});

test("presets keep their order, and are found by id or by name", () => {
    let list = Model.savePreset([], { id: "a", name: "Docs", style: { padding: 2 } });
    list = Model.savePreset(list, { id: "b", name: "Social", style: { padding: 9 } });
    list = Model.savePreset(list, { id: "a", name: "Docs", style: { padding: 3 } });
    eq(list.map(p => p.id), ["a", "b"], "an edit stays where it is");
    eq(list[0].style.padding, 3);
    eq(Model.findPreset(list, "social").id, "b", "by name, any case");
    const spaced = Model.savePreset([], { id: "s", name: "Social Post" });
    for (const typed of ["social-post", "Social_Post", "social\\u0020post", "SOCIAL--POST"])
        eq(Model.findPreset(spaced, typed) && Model.findPreset(spaced, typed).id, "s", typed);
    eq(Model.findPreset(list, "a").name, "Docs", "by id");
    eq(Model.findPreset(list, "Default").id, Model.DEFAULT_PRESET);
    eq(Model.findPreset(list, "nope"), null);
    eq(Model.forgetPreset(list, "a").map(p => p.id), ["b"]);
});

test("a hidden area is pixelated unless it says solid", () => {
    eq(Model.redactStyle({ style: "solid" }), "solid");
    eq(Model.redactStyle({ style: "" }), "pixelate", "rows from before it");
    eq(Model.redactStyle({ style: "curved" }), "pixelate", "an arrow's style means nothing here");
    eq(Model.redactStyle(null), "pixelate");
    ok(Model.REDACT_STYLES.map(s => s.key).indexOf("solid") !== -1);
    ok("redactStyle" in Model.SETTABLE, "settable");
});

test("a box is filled, rounded, or hollow with a hint of rounding", () => {
    const a = Model.newAnnotation("box", 0, 0);
    eq(a.fill, false); eq(a.corner, -1, "follows the stroke until given corners");
    eq(Model.boxRadius(a, 4), 6, "the look every box had: 1.5 strokes");
    eq(Model.boxRadius({ corner: 0, w: 50, h: 50 }, 4), 0, "square when asked");
    eq(Model.boxRadius({ corner: 20, w: 50, h: 50 }, 4), 20);
    eq(Model.boxRadius({ corner: 40, w: 50, h: 50 }, 4), 25, "never past half the shorter side");
    eq(Model.boxRadius({ w: 50, h: 50 }, 4), 6, "a row with no corner role at all");
    // A filled shape is hit anywhere inside it.
    ok(Model.hitAnnotation({ kind: "box", x: 10, y: 10, w: 100, h: 50, width: 4, fill: true }, 60, 35, 6));
    ok(Model.hitAnnotation({ kind: "ellipse", x: 0, y: 0, w: 100, h: 100, width: 4, fill: true }, 50, 50, 6));
    ok(!Model.hitAnnotation({ kind: "ellipse", x: 0, y: 0, w: 100, h: 100, width: 4, fill: true }, 4, 4, 6),
       "but not in the corner of its box");
    for (const k of ["shapeFill", "shapeCorner"]) ok(k in Model.SETTABLE, k + " settable");
});

test("shift squares a drag and holds an arrow to 45 degrees", () => {
    eq(Model.constrainDrag("box", 100, 40), { w: 40, h: 40 }, "the smaller extent");
    eq(Model.constrainDrag("box", -100, 40), { w: -40, h: 40 }, "drawn leftwards");
    eq(Model.constrainDrag("ellipse", 30, -90), { w: 30, h: -30 });
    const flat = Model.constrainDrag("arrow", 100, 10);
    near(flat.h, 0, 0.01, "nearly flat snaps flat"); near(flat.w, 100.5, 0.01, "keeping its length");
    const diag = Model.constrainDrag("arrow", 100, 80);
    near(diag.w, diag.h, 0.01, "nearly diagonal snaps to 45");
    const up = Model.constrainDrag("arrow", 5, -100);
    near(up.w, 0, 0.01); near(up.h, -100.1, 0.1);
    eq(Model.constrainDrag("arrow", 0, 0), { w: 0, h: 0 }, "nothing yet is nothing");
    for (const k of ["box", "ellipse", "spotlight", "highlight", "redact"]) ok(Model.drawsFromCentre(k), k);
    ok(!Model.drawsFromCentre("arrow") && !Model.drawsFromCentre("text"));
});

test("alt draws from the middle out, and stops at the picture", () => {
    eq(Model.centredDrag(100, 100, 30, 20), { x: 70, y: 80, w: 60, h: 40 });
    eq(Model.centredDrag(100, 100, -30, -20), { x: 70, y: 80, w: 60, h: 40 }, "whichever way the pointer went");
    const area = { x: 0, y: 0, w: 400, h: 300 };
    eq(Model.centredDrag(20, 100, 50, 50, area), { x: 0, y: 50, w: 40, h: 100 }, "cut to the nearer edge on the left");
    eq(Model.centredDrag(390, 290, 50, 50, area), { x: 380, y: 280, w: 20, h: 20 }, "and the far corner");
    eq(Model.centredDrag(10, 100, 40, 40, area, true), { x: 0, y: 90, w: 20, h: 20 },
       "with Shift too it stays square near an edge");
});

test("shift on a corner keeps the proportions", () => {
    const fixed = { x: 0, y: 0 }, taken = { x: 100, y: 50 };
    eq(Model.aspectLockedPoint(fixed, taken, { x: 200, y: 60 }), { x: 200, y: 100 }, "the wider pull wins");
    eq(Model.aspectLockedPoint(fixed, taken, { x: 110, y: 150 }), { x: 300, y: 150 }, "or the taller");
    eq(Model.aspectLockedPoint(fixed, taken, { x: -200, y: 60 }), { x: -200, y: 100 }, "pulled through the fixed corner");
    eq(Model.aspectLockedPoint(fixed, { x: 100, y: 0 }, { x: 7, y: 9 }), { x: 7, y: 9 }, "a flat mark has no proportions");
    eq(Model.oppositeCorner({ x: 10, y: 20, w: 100, h: 50 }, "br"), { x: 10, y: 20 });
    eq(Model.oppositeCorner({ x: 10, y: 20, w: 100, h: 50 }, "tl"), { x: 110, y: 70 });
    eq(Model.oppositeCorner({ x: 110, y: 70, w: -100, h: -50 }, "tr"), { x: 10, y: 70 }, "drawn backwards, as seen");
});

test("copies land beside the originals, inside the picture", () => {
    const area = { x: 0, y: 0, w: 400, h: 300 };
    eq(Model.copyOffset([{ x: 10, y: 10, w: 50, h: 50 }], 20, area), { dx: 20, dy: 20 }, "room: down and right");
    eq(Model.copyOffset([{ x: 340, y: 10, w: 50, h: 50 }], 20, area), { dx: -20, dy: 20 }, "at the right edge: left instead");
    eq(Model.copyOffset([{ x: 340, y: 240, w: 50, h: 50 }], 20, area), { dx: -20, dy: -20 }, "in the corner: up and left");
    eq(Model.copyOffset([{ x: 345, y: 10, w: 50, h: 50 }], 20, area).dx, -20, "even a little room is less than the step");
    eq(Model.copyOffset([{ x: 0, y: 0, w: 500, h: 50 }], 20, area).dx, 20, "a mark wider than the picture goes where it likes");
});

test("a label sits on an outline, a pill or nothing, and may wrap", () => {
    eq(Model.textStyle({ textStyle: "pill" }), "pill");
    eq(Model.textStyle({ textStyle: "" }), "outline", "rows from before it");
    eq(Model.textStyle({ textStyle: "glow" }), "outline");
    eq(Model.newAnnotation("text", 0, 0).textStyle, "");
    ok("textStyle" in Model.SETTABLE);
    // A wrapping label has a right-side handle for its width; a line has not.
    const line = { kind: "text", x: 5, y: 5, w: 0, h: 0, fontSize: 20 };
    const wrap = { kind: "text", x: 5, y: 5, w: 120, h: 0, fontSize: 20 };
    eq(Model.resizeHandles(line, 100, 40).map(h => h.key), ["tl", "tr", "br", "bl"]);
    eq(Model.resizeHandles(wrap, 120, 60).map(h => h.key), ["tl", "tr", "br", "bl", "r"]);
    eq(Model.sideHandles(line), []); eq(Model.sideHandles(wrap), ["r"]);
    eq(Model.sideHandles({ kind: "box" }), ["t", "r", "b", "l"]);
    eq(Model.resizeAnnotation(wrap, "r", 205, 30, 120, 60), { w: 200 }, "the side sets the wrap width");
    eq(Model.resizeAnnotation(wrap, "r", 6, 30, 120, 60), { w: Model.MIN_TEXT_WRAP }, "never narrower than a word");
    const bigger = Model.resizeAnnotation(wrap, "br", 245, 125, 120, 60);
    eq(bigger.fontSize, 40); eq(bigger.w, 240, "the width scales with the text");
    ok(!("w" in Model.resizeAnnotation(line, "br", 205, 85, 100, 40)), "a line has no width to scale");
});

test("a recent card is written whole and read back clean", () => {
    const doc = Object.assign({}, Model.DEFAULT_STYLE, {
        kind: "shot", shotName: "a.png", frameTitle: "A", codeText: "", codeLang: "auto",
        layoutDir: "column", slotGap: 6, matchSizes: false, slotAlign: "end",
        autoPalette: ["#112233"], shotPalette: ["#445566"], shotEdge: "#778899",
        activePreset: "default", textSize: 24, padding: 12,
        snapshot: () => JSON.stringify([Object.assign(Model.newAnnotation("box", 1, 2), { w: 30, h: 40 })])
    });
    const slots = [Model.newSlot("/state/r1/0-a.png", 800, 600)];
    const d = Model.recentDocument(doc, "r1", slots);
    eq(d.id, "r1"); eq(d.kind, "shot"); eq(d.title, "0-a.png");
    eq(d.layout, { dir: "column", gap: 6, match: false, align: "end" });
    eq(d.style.padding, 12); eq(d.marks.length, 1); eq(d.palette.edge, "#778899");
    ok(d.stamp > 0);

    const back = Model.cleanRecent(JSON.parse(JSON.stringify(d)));
    eq(back.slots[0].source, "/state/r1/0-a.png"); eq(back.slots[0].w, 800);
    eq(back.marks[0].kind, "box"); eq(back.marks[0].w, 30);
    eq(back.marks[0].corner, -1, "a role the row lacked gets its default");
    eq(back.layout.dir, "column"); eq(back.textSize, 24);
    eq(Model.cleanRecent({ id: "x", kind: "shot", slots: [] }), null, "a shot card with no shots is nothing");
    eq(Model.cleanRecent({ id: "x", kind: "code", codeText: "" }), null, "nor a code card with no code");
    eq(Model.cleanRecent({ id: "c", kind: "code", codeText: "fn main() {}" }).codeLang, "auto");
    eq(Model.cleanRecent({ id: "x", kind: "shot", slots: [{ source: "/p", w: 10, h: 10 }],
                           marks: [{ kind: "nope" }, { kind: "arrow", x: 1, y: 2, w: 3, h: 4 }] }).marks.length, 1,
       "an unknown kind is dropped");
    eq(Model.cleanRecent({ id: "x", kind: "shot", slots: [{ source: "/p", w: 10, h: 10, crop: { x: 0, y: 0, w: 4, h: 4 } }] })
       .slots[0].crop, null, "a crop too small to be one is dropped");
    eq(Model.recentSourceName("ab12", "/tmp/x/shot.png"), "ab12-shot.png");
    const list = [{ id: "a" }, { id: "b" }];
    eq(Model.findRecent(list, "b").id, "b"); eq(Model.findRecent(list, "2").id, "b", "by place, 1 is the newest");
    eq(Model.findRecent(list, "3"), null); eq(Model.findRecent(list, ""), null);
    eq(Model.RECENT_KEPT, 5);
    ok("recent" in Model.CONFIG_FILES, "versioned like the other files");
});

test("the view zooms about the pointer and scrolls no further than the picture", () => {
    // A 1600x900 stage fitted at 0.5 into an 840x490 viewport with a 20px
    // margin, which it fills exactly, as Editor.qml's fit arranges.
    eq(Model.zoomMax(0.5), 8, "one shot pixel is four screen pixels at most");
    eq(Model.zoomMax(1), 4); eq(Model.zoomMax(5), 1, "never below 1");
    near(Model.zoomStep(1, 1, 8), 1.25, 1e-9); near(Model.zoomStep(1.25, -1, 8), 1, 1e-9, "snaps back to exactly 1");
    eq(Model.zoomStep(1, -1, 8), 1, "no zoom below the fit"); eq(Model.zoomStep(7.9, 1, 8), 8, "nor above the top");
    near(Model.zoomWheel(1, 120, 8), 1.25, 1e-9, "a notch is a step");
    near(Model.zoomWheel(1, 240, 8), 1.5625, 1e-9, "two notches are two");
    near(Model.zoomWheel(1.25, -120, 8), 1, 1e-9);

    let c = Model.viewContent(840, 490, 1600, 900, 0.5, 20);
    eq([c.w, c.h, c.x, c.y], [840, 490, 20, 20], "a fitted stage fills the view");
    c = Model.viewContent(840, 490, 1600, 900, 2, 20);
    eq([c.w, c.h, c.x, c.y], [3240, 1840, 20, 20], "a zoomed one keeps the margin around it");
    c = Model.viewContent(840, 490, 1600, 450, 0.5, 20);
    eq([c.w, c.h, c.x, c.y], [840, 490, 20, 132.5], "and stays centred the way it still fits");

    // (300, 200) in the view is stage (560, 360) at 0.5; at 2 that point is
    // 1120 + 20 into the content, so the view scrolls to 840 to keep it at 300.
    let s = Model.zoomAbout(840, 490, 1600, 900, 20, 0.5, 2, 300, 200, 0, 0);
    eq([s.x, s.y], [840, 540]);
    s = Model.zoomAbout(840, 490, 1600, 900, 20, 2, 0.5, 300, 200, 840, 540);
    eq([s.x, s.y], [0, 0], "and back again");
    s = Model.zoomAbout(840, 490, 1600, 900, 20, 0.5, 2, 830, 480, 0, 0);
    eq([s.x, s.y], [2400, 1350], "the far corner lands the scroll at the end");
    s = Model.zoomAbout(840, 490, 1600, 900, 20, 0.5, 2, 835, 485, 0, 0);
    eq([s.x, s.y], [2400, 1350], "and no further");
    eq(Model.clampScroll(-5, 99, { w: 1000, h: 500 }, 800, 450), { x: 0, y: 50 });
    eq(Model.clampScroll(5, 5, { w: 800, h: 450 }, 800, 450), { x: 0, y: 0 }, "nothing to scroll when it fits");
});

test("the README's Keys table is the keys the About panel lists", () => {
    const readme = fs.readFileSync(path.join(__dirname, "..", "README.md"), "utf8");
    const table = readme.split("### Keys")[1].split("\n###")[0];
    const rows = table.split("\n").filter(l => l.startsWith("|")).slice(2)
        .map(l => l.slice(1, -1).split("|").map(c => c.trim()));
    eq(rows, Model.KEYS.map(k => k.slice(0, 2)));
});

console.log(passed + " passed, " + failed + " failed");
process.exit(failed ? 1 : 0);
