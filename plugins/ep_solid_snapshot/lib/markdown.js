'use strict';
/**
 * Pad HTML → Markdown, and the file's header.
 *
 * Turndown over Etherpad's own `getHTML` (the plan's default: no extra moving part). Etherpad
 * writes lists as `<ul class="bullet">`, numbered lists as `<ol class="number">`, a line break
 * as `<br>` and underline as `<u>`; there is no Markdown for underline, so its text is kept plain.
 * Strike-through becomes `~~`.
 *
 * Typed Markdown passes through: Turndown's escaping is off. Etherpad never interprets what is
 * typed (no plugin does, ep_markdown says so), and collectives type Markdown by hand, so a line
 * typed "# Title" or "**bold**" in the pad is a heading or bold in the snapshot (2026-12-06,
 * asked on pad.openfab.be). Before, it came out escaped ("\# Title"). The cost: text that looks
 * like Markdown by accident is read as Markdown.
 *
 * Lines: a pad is a list of lines, not of paragraphs. One `<br>` is a hard line break (two
 * trailing spaces, CommonMark); two or more in a row are a paragraph break. Before 2026-12-06
 * the trailing-space cleanup also removed Turndown's hard breaks, so "User / maker / Password"
 * on separate pad lines rendered as one run-on paragraph (pad.openfab.be).
 */
const HB = '\uE000'; // marks a <br> until the cleanup is done (a private-use character)
const TurndownService = require('turndown');

const makeService = () => {
  const td = new TurndownService({headingStyle: 'atx', bulletListMarker: '-', codeBlockStyle: 'fenced', emDelimiter: '*', strongDelimiter: '**'});
  td.escape = (text) => text;
  td.addRule('br', {filter: 'br', replacement: () => `${HB}\n`});
  td.addRule('strike', {filter: ['del', 's', 'strike'], replacement: (content) => (content.trim() ? `~~${content}~~` : content)});
  return td;
};

const htmlToMarkdown = (html) => {
  const md = makeService().turndown(String(html))
      .replace(/[ \t]+$/gm, '')
      .replace(/^(\s*)(-|\d+\.)[ \t]{2,}/gm, '$1$2 ')
      .replace(/\uE000\n(?:[ \t]*\uE000\n)+/g, '\n\n') // two or more <br>: a new paragraph
      .replace(/\uE000\n(?=\s*$)/g, '\n') // a <br> that ends the pad: nothing
      .replace(/\uE000\n/g, '  \n') // one <br>: a hard line break
      .replace(/\uE000/g, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  return `${md}\n`;
};

const q = (v) => JSON.stringify(String(v)); // a JSON string is a valid YAML double-quoted scalar

/**
 * The header, in the style of the `gdoc-to-solid-md` skill: where it came from and which
 * revision. `saved-by` is OFF unless asked (it publishes a contributor's identity).
 */
const header = ({source, revision, saved, savedBy}) => [
  '---',
  `source: ${q(source)}`,
  `revision: ${Number(revision)}`,
  `saved: ${q(saved)}`,
  ...(savedBy ? [`saved-by: ${q(savedBy)}`] : []),
  '---',
  '',
].join('\n');

module.exports = {htmlToMarkdown, header};
