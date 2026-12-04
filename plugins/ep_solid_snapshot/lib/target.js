'use strict';
/**
 * THE ONE WRITE TARGET. "Nothing is ever written to a member's pod" is enforced here, in code,
 * rather than promised: the snapshotter only ever writes through `urlFor`, and `urlFor` refuses
 * anything that does not end up inside `<collective pod root>/<pads path>`.
 *
 * Checked on the final, parsed URL (not on the string we put together), so `..`, `%2e%2e`,
 * `\`, an absolute URL passed as a name, and a host swap are all caught the same way.
 */
const createTarget = ({podRoot, padsPath = 'pads/'}) => {
  const root = new URL(podRoot);
  if (!root.pathname.endsWith('/')) throw new Error('the pod root must be a container (end in "/")');
  if (!/^[A-Za-z0-9_-][A-Za-z0-9._-]*(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*\/$/.test(padsPath)) {
    throw new Error(`pads_path must be a relative folder path like "pads/", got "${padsPath}"`);
  }
  const container = new URL(padsPath, root).href;

  const assertInside = (url) => {
    const u = new URL(url);
    if (u.origin !== root.origin || !u.href.startsWith(container) || u.search || u.hash) {
      throw new Error(`refusing to write outside ${container}: ${url}`);
    }
    return u.href;
  };

  return {
    root: root.href,
    container,
    /** The address of `<slug>.md`, or a throw. */
    urlFor: (slug) => {
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(slug) || slug.includes('..')) throw new Error(`refusing the file name "${slug}"`);
      return assertInside(new URL(`${slug}.md`, container).href);
    },
    assertInside,
  };
};

module.exports = {createTarget};
