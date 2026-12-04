'use strict';
/**
 * Pad HTML → Markdown, and the file's header.
 *
 * Turndown over Etherpad's own `getHTML` (the plan's default: no extra moving part). Etherpad
 * writes lists as `<ul class="bullet">`, numbered lists as `<ol class="number">`, a line break
 * as `<br>` and underline as `<u>`; there is no Markdown for underline, so its text is kept plain.
 * Strike-through becomes `~~`.
 */
const TurndownService = require('turndown');

const makeService = () => {
  const td = new TurndownService({headingStyle: 'atx', bulletListMarker: '-', codeBlockStyle: 'fenced', emDelimiter: '*', strongDelimiter: '**'});
  td.addRule('strike', {filter: ['del', 's', 'strike'], replacement: (content) => (content.trim() ? `~~${content}~~` : content)});
  return td;
};

const htmlToMarkdown = (html) => `${makeService().turndown(String(html)).replace(/[ \t]+$/gm, '').replace(/^(\s*)(-|\d+\.)[ \t]{2,}/gm, '$1$2 ').replace(/\n{3,}/g, '\n\n').trim()}\n`;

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
