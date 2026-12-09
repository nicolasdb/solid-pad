#!/usr/bin/env node
/**
 * Skin audit: contrast and slot completeness of a solid-kit skin, and the skin's own slot
 * --border-control (WCAG 1.4.11).
 *
 * COPIED, NOT PACKAGED (solid-kit ADR 004; ADR 015 keeps the audit copied) from mapsofmaking/mom-home `scripts/audit.mjs` (the
 * `--skin` path; kit commit f880797): parsing, colour maths, `auditTokens`. Keep the two in step.
 * No dependencies: it reads the CSS as text, so it cannot drift from what ships.
 *
 *   npm run audit                       # the default skin of this image
 *   npm run audit -- <skin.css>         # a vertical's skin, e.g. design-system skins/kit/skin.css
 *
 * Also checks that the pad's mapping (skin/solid-pad/map.css) only names slots that exist.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const skinPath = process.argv[2] || join(root, "skin/solid-pad/styles/skin.css");

const failures = [];
const notes = [];

function report() {
  for (const note of notes) console.log(note);
  if (failures.length) {
    console.error(`\n${failures.length} problem(s):`);
    for (const f of failures) console.error(`  FAIL  ${f}`);
    process.exit(1);
  }
  console.log(`\naudit: ${notes.length} checks passed.`);
  process.exit(0);
}

/* ── parsing ──────────────────────────────────────────────────────────────── */

/** Body of the first block whose selector line matches `pattern`. */
function blockAfter(css, pattern) {
  const start = css.search(pattern);
  if (start === -1) return null;
  const open = css.indexOf("{", start);
  if (open === -1) return null;
  let depth = 0;
  for (let i = open; i < css.length; i++) {
    if (css[i] === "{") depth++;
    else if (css[i] === "}") {
      depth--;
      if (depth === 0) return css.slice(open + 1, i);
    }
  }
  return null;
}

/** Every block whose selector line matches `pattern` (a global regex), concatenated. */
function blocksAll(css, pattern) {
  const out = [];
  for (const m of css.matchAll(pattern)) {
    const body = blockAfter(css.slice(m.index), pattern.source.startsWith("^") ? new RegExp(pattern.source, "m") : pattern);
    if (body) out.push(body);
  }
  return out.join("\n");
}

/** `--name: value;` pairs in a block, comments stripped. */
function tokensIn(block) {
  const out = {};
  if (!block) return out;
  const clean = block.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const m of clean.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
    out[m[1]] = m[2].trim();
  }
  return out;
}

/* ── color maths ──────────────────────────────────────────────────────────── */

function parseColor(value) {
  // #abc is #aabbcc: expand it, or a short hex is skipped without a word.
  const short = value.match(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/i);
  if (short) value = `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`;
  const hex = value.match(/^#([0-9a-f]{6})$/i);
  if (hex) {
    const n = parseInt(hex[1], 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1 };
  }
  const rgba = value.match(
    /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,/\s]+([\d.]+))?\s*\)$/i
  );
  if (rgba) {
    return {
      r: +rgba[1],
      g: +rgba[2],
      b: +rgba[3],
      a: rgba[4] === undefined ? 1 : +rgba[4],
    };
  }
  return null;
}

/** Composites a possibly-translucent color over an opaque backdrop. */
function over(fg, bg) {
  if (fg.a >= 1) return fg;
  return {
    r: fg.r * fg.a + bg.r * (1 - fg.a),
    g: fg.g * fg.a + bg.g * (1 - fg.a),
    b: fg.b * fg.a + bg.b * (1 - fg.a),
    a: 1,
  };
}

function relativeLuminance({ r, g, b }) {
  const f = (c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

function contrast(fgValue, bgValue) {
  if (!fgValue || !bgValue) return null; // a missing token is reported by the completeness check
  const bg = parseColor(bgValue);
  const fgRaw = parseColor(fgValue);
  if (!bg || !fgRaw) return null;
  const fg = over(fgRaw, bg);
  const [hi, lo] = [relativeLuminance(fg), relativeLuminance(bg)].sort((a, b) => b - a);
  return (hi + 0.05) / (lo + 0.05);
}

const TEXT_TOKENS = ["--text-primary", "--text-secondary", "--text-tertiary"];
const SURFACES = ["--surface", "--surface-elevated", "--surface-recessed"];
const MIN = 4.5;
const MIN_AAA = 7;
const MIN_LINE = 3;

function checkContrast(label, tokens, min = MIN) {
  for (const text of TEXT_TOKENS) {
    for (const surface of SURFACES) {
      if (!tokens[text] || !tokens[surface]) continue;
      const ratio = contrast(tokens[text], tokens[surface]);
      if (ratio === null) {
        notes.push(`${label}: could not compute ${text} on ${surface}`);
        continue;
      }
      const line = `${label}: ${text} on ${surface} = ${ratio.toFixed(2)}:1`;
      if (ratio < min) failures.push(`${line} — below ${min}:1`);
      else notes.push(`  ok  ${line}`);
    }
  }

  // Accent carries button labels, so its contrast against its own text matters.
  if (tokens["--accent"] && tokens["--accent-contrast"]) {
    const ratio = contrast(tokens["--accent-contrast"], tokens["--accent"]);
    const line = `${label}: --accent-contrast on --accent = ${ratio.toFixed(2)}:1`;
    if (ratio < min) failures.push(`${line} — below ${min}:1`);
    else notes.push(`  ok  ${line}`);
  }
}

/* ── 1 and 2, for one stylesheet: contrast and slot completeness ─────────── */

const isColor = (v) => /^#[0-9a-f]{3,8}$/i.test(v) || /^rgba?\(/i.test(v);

/** Checks 1 and 2 on the token blocks of `css` (theme.css, or a skin). */
function auditTokens(css, file, opts = {}) {
  // Every bare :root block: a skin may keep its fonts in one and its colours in another.
  const light = tokensIn(blocksAll(css, /^:root\s*\{/gm));
  const darkAttr = tokensIn(blockAfter(css, /:root\[data-theme="dark"\]\s*\{/));
  const contrastAttr = tokensIn(
    blockAfter(css, /:root\[data-theme="contrast"\]\s*\{/)
  );
  const contrastMedia = tokensIn(
    blockAfter(css, /:root:not\(\[data-theme\]\)\s*\{/)
  );

  if (!Object.keys(light).length) failures.push("Could not parse the :root token block.");
  if (!Object.keys(darkAttr).length)
    failures.push('Could not parse the :root[data-theme="dark"] block.');
  if (!Object.keys(contrastAttr).length)
    failures.push('Could not parse the :root[data-theme="contrast"] block.');
  const hasContrastMedia = /@media\s*\(prefers-contrast:\s*more\)/.test(css);
  if (hasContrastMedia && !opts.skin) {
    failures.push(
      `${file} has a prefers-contrast: more block — the first-paint script resolves ` +
        `"same as this device" to [data-theme="contrast"], so each theme's values live once (ADR 008).`
    );
  } else if (hasContrastMedia && !Object.keys(contrastMedia).length) {
    failures.push("Could not parse the prefers-contrast: more block.");
  }

  /* ── 1. contrast ──────────────────────────────────────────────────────────── */

  checkContrast("light", light);
  checkContrast("dark ", { ...light, ...darkAttr });
  checkContrast("contrast", { ...light, ...contrastAttr }, MIN_AAA);

  // High contrast is the theme for people who cannot find a faint outline, so
  // its lines carry meaning: every border, and the status colors as text.
  const hc = { ...light, ...contrastAttr };
  for (const [token, min] of [
    ["--border", MIN_LINE],
    ["--border-subtle", MIN_LINE],
    ["--accent-line", MIN_LINE],
    ["--warn-line", MIN_LINE],
    ["--accent", MIN_AAA],
    ["--warn", MIN_AAA],
    ["--danger", MIN_AAA],
  ]) {
    for (const surface of SURFACES) {
      const ratio = contrast(hc[token], hc[surface]);
      if (ratio === null) continue;
      const line = `contrast: ${token} on ${surface} = ${ratio.toFixed(2)}:1`;
      if (ratio < min) failures.push(`${line} — below ${min}:1`);
      else notes.push(`  ok  ${line}`);
    }
  }

  /* ── 2. slot completeness ─────────────────────────────────────────────────── */

  const lightColors = Object.keys(light).filter((k) => isColor(light[k]));

  for (const [label, block] of [
    ['the :root[data-theme="dark"] block', darkAttr],
    ['the :root[data-theme="contrast"] block', contrastAttr],
    ...(hasContrastMedia ? [["the prefers-contrast: more block", contrastMedia]] : []),
  ]) {
    const missing = lightColors.filter((k) => !(k in block));
    if (missing.length) {
      failures.push(
        `${missing.length} color token(s) defined for light but missing from ${label}: ` +
          missing.join(", ")
      );
    }
  }

  // The two contrast blocks must agree, or the switch and the OS setting disagree.
  const disagreements = Object.keys(contrastMedia).filter(
    (k) => contrastAttr[k] !== undefined && contrastAttr[k] !== contrastMedia[k]
  );
  if (disagreements.length) {
    failures.push(
      `prefers-contrast block and [data-theme="contrast"] disagree on: ${disagreements.join(", ")}`
    );
  }

  // Light is the default for everyone (ADR 008). A dark media block would quietly
  // bring back following the OS, which is the decision that ADR reverses.
  if (/@media\s*\(prefers-color-scheme:\s*dark\)/.test(css)) {
    failures.push(
      `${file} has a prefers-color-scheme: dark block — dark is an explicit choice only, see ADR 008.`
    );
  }

  // A skin's own slot: input and choice-row outlines (WCAG 1.4.11).
  if (opts.skin) {
    const themes = [["light", light], ["dark ", { ...light, ...darkAttr }], ["contrast", hc]];
    for (const [label, tokens] of themes) {
      if (!tokens["--border-control"]) {
        failures.push(`${label}: --border-control is not defined`);
        continue;
      }
      for (const surface of ["--surface", "--surface-elevated"]) {
        const ratio = contrast(tokens["--border-control"], tokens[surface]);
        if (ratio === null) continue;
        const line = `${label}: --border-control on ${surface} = ${ratio.toFixed(2)}:1`;
        if (ratio < MIN_LINE) failures.push(`${line} — below ${MIN_LINE}:1`);
        else notes.push(`  ok  ${line}`);
      }
    }
  }
}


auditTokens(readFileSync(skinPath, "utf8"), skinPath, { skin: true });

// The mapping may only read slots the skin declares: a typo here would silently fall back to
// Etherpad's own colour.
const declared = new Set(Object.keys(tokensIn(blocksAll(readFileSync(skinPath, "utf8"), /^:root\s*\{/gm))));
const map = readFileSync(join(root, "skin/solid-pad/map.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
for (const m of map.matchAll(/var\((--[\w-]+)\)/g)) {
  if (!declared.has(m[1]) && !/^--(super-|dark|light|middle|text-color|text-soft|border-color|bg-)/.test(m[1])) {
    failures.push(`map.css reads ${m[1]}, which the skin does not declare`);
  }
}
report();
