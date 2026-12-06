import {describe, it, expect} from 'vitest';
import {htmlToMarkdown, header} from './markdown';

describe('htmlToMarkdown (Etherpad getHTML shapes)', () => {
  it('headings, bold, italic, strike, links', () => {
    const md = htmlToMarkdown('<h1>Title</h1>Some <strong>bold</strong>, <em>it</em> and <del>gone</del> <a href="https://x.example/">link</a><br><br>Next');
    expect(md).toContain('# Title');
    expect(md).toContain('**bold**');
    expect(md).toContain('*it*');
    expect(md).toContain('~~gone~~');
    expect(md).toContain('[link](https://x.example/)');
  });
  it('bullet and numbered lists, nested', () => {
    const md = htmlToMarkdown('<ul class="bullet"><li>a</li><ul class="bullet"><li>b</li></ul></ul><ol class="number"><li>one</li><li>two</li></ol>');
    expect(md).toMatch(/^- a$/m);
    expect(md).toMatch(/^1\. one$/m);
    expect(md).toMatch(/^2\. two$/m);
  });
  it('keeps underlined text as plain text and ends with one newline', () => {
    expect(htmlToMarkdown('<u>under</u>')).toBe('under\n');
  });
  it('one <br> is a hard line break, two are a paragraph (pad.openfab.be, 2026-12-06)', () => {
    // Before: the trailing-space cleanup removed the hard breaks, and these lines rendered as
    // one run-on paragraph in the backoffice preview.
    expect(htmlToMarkdown('<strong>User</strong><br>maker<br><strong>Password</strong><br>x<br>'))
        .toBe('**User**  \nmaker  \n**Password**  \nx\n');
    expect(htmlToMarkdown('a<br><br>b')).toBe('a\n\nb\n');
    expect(htmlToMarkdown('a<br><br><br><br>b')).toBe('a\n\nb\n');
  });
  it('passes Markdown typed in the pad through, unescaped (2026-12-06)', () => {
    // Before: "\# PRUSALINK" and "\*\*test\*\*" in the snapshot.
    expect(htmlToMarkdown('# PRUSALINK<br>**test** and _it_<br><br>1. one<br>2. two<br>- a'))
        .toBe('# PRUSALINK  \n**test** and _it_\n\n1. one  \n2. two  \n- a\n');
  });
  it('nests a list written as a sibling, the way Etherpad writes it (2026-12-06)', () => {
    // Before: "- a\n\n- b": the nesting was lost.
    expect(htmlToMarkdown('<ul class="bullet"><li>a</li><ul class="bullet"><li>b</li><li>c</li></ul><li>d</li></ul>'))
        .toBe('- a\n    - b\n    - c\n- d\n');
    // Numbers count items only (before: "two" became 3.).
    expect(htmlToMarkdown('<ol class="number"><li>one</li><ol class="number"><li>sub</li></ol><li>two</li></ol>'))
        .toBe('1. one\n    1. sub\n2. two\n');
  });
  it('gives plain lines for an indent list (Tab, no bullet)', () => {
    expect(htmlToMarkdown('<ul class="indent" style="list-style-type: none;"><li>x</li><li>y</li></ul>')).toBe('x  \ny\n');
  });
  it('does not pass HTML through', () => {
    expect(htmlToMarkdown('<script>alert(1)</script>text')).not.toMatch(/<script>/);
  });
});

describe('header', () => {
  const base = {source: 'https://pad.example/p/x', revision: 7, saved: '2026-12-04T16:00:00.000Z'};
  it('says where it came from and which revision, as YAML', () => {
    expect(header(base)).toBe('---\nsource: "https://pad.example/p/x"\nrevision: 7\nsaved: "2026-12-04T16:00:00.000Z"\n---\n');
  });
  it('writes saved-by only when given', () => {
    expect(header(base)).not.toContain('saved-by');
    expect(header({...base, savedBy: 'https://a.example/p#me'})).toContain('saved-by: "https://a.example/p#me"');
  });
  it('quotes a value that would break the YAML', () => {
    expect(header({...base, source: 'x"\nevil: yes'})).toContain('source: "x\\"\\nevil: yes"');
  });
});
