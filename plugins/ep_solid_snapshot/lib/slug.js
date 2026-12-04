'use strict';
const crypto = require('node:crypto');

/**
 * A pad id as a file name. Pad ids can hold spaces, `:`, `$`, dots and any Unicode; a file name
 * on the pod must not hold `/`, `..` or anything that changes the URL. An id that is already a
 * safe slug is used as is; anything else becomes a readable slug plus a short hash of the REAL id,
 * so "a b" and "a-b" never write the same file.
 */
const SAFE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/;

const slugOf = (padId) => {
  if (typeof padId !== 'string' || padId === '') throw new Error('empty pad id');
  if (SAFE.test(padId)) return padId;
  const readable = padId.normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'pad';
  const hash = crypto.createHash('sha256').update(padId).digest('hex').slice(0, 8);
  return `${readable}-${hash}`;
};

module.exports = {slugOf};
