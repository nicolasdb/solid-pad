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
 * Lists: Etherpad writes a nested list as a SIBLING of the item it belongs to
 * (`<ul><li>a</li><ul><li>b</li></ul></ul>`, ExportHtml.ts), not inside it, so Turndown lost
 * the nesting and counted the inner list as an item (the next number skipped one). A list inside a
 * list is indented four spaces; items are numbered among <li> only; Etherpad's "indent" list
 * (the Tab key, no bullet) gives plain lines.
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
  const isList = (n) => n && (n.nodeName === 'UL' || n.nodeName === 'OL');
  const isIndent = (n) => n && n.nodeName === 'UL' && /(^|\s)indent(\s|$)/.test(n.getAttribute('class') || '');
  td.addRule('nestedList', {
    filter: (node) => isList(node) && isList(node.parentNode),
    replacement: (content, node) => {
      const body = content.replace(/^\n+|\n+$/g, '');
      return `${isIndent(node) ? body : body.replace(/^(?=.)/gm, '    ')}\n`;
    },
  });
  td.addRule('listItem', {
    filter: 'li',
    replacement: (content, node, options) => {
      const parent = node.parentNode;
      const text = content.replace(/^\n+/, '').replace(/\n+$/, '\n').replace(/\n(?=.)/gm, '\n    ');
      if (isIndent(parent)) return `${text.replace(/\n$/, '')}${HB}\n`;
      let prefix = `${options.bulletListMarker} `;
      if (parent.nodeName === 'OL') {
        let i = 0;
        for (let s = node.previousElementSibling; s; s = s.previousElementSibling) if (s.nodeName === 'LI') i++;
        const start = Number(parent.getAttribute('start')) || 1;
        prefix = `${start + i}. `;
      }
      return `${prefix}${text}${/\n$/.test(text) ? '' : '\n'}`;
    },
  });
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
      .replace(/ +\n\n/g, '\n\n') // no hard break before a paragraph break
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
