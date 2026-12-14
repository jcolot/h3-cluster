// The parts of `node:assert/strict` that the tests use, for test/browser.html.

export class AssertionError extends Error {
  name = 'AssertionError';
}

const show = (x) => {
  try {
    const s = typeof x === 'bigint' ? `${x}n` : JSON.stringify(x, (_, v) => (typeof v === 'bigint' ? `${v}n` : v));
    return s === undefined ? String(x) : s.length > 300 ? `${s.slice(0, 300)}…` : s;
  } catch {
    return String(x);
  }
};

const fail = (message, fallback) => {
  if (message instanceof Error) throw message;
  throw new AssertionError(message ?? fallback);
};

/** Strict deep equality, like node's: same prototypes, same keys, `Object.is` for primitives. */
function equal(a, b, seen = new Map()) {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
  if (seen.get(a) === b) return true;
  seen.set(a, b);
  if (a instanceof Date) return Object.is(a.getTime(), b.getTime());
  if (a instanceof RegExp) return String(a) === String(b);
  if (ArrayBuffer.isView(a)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
    return true;
  }
  if (a instanceof Map) {
    if (a.size !== b.size) return false;
    for (const [k, v] of a) if (!b.has(k) || !equal(v, b.get(k), seen)) return false;
    return true;
  }
  if (a instanceof Set) {
    if (a.size !== b.size) return false;
    for (const v of a) if (!b.has(v)) return false;
    return true;
  }
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  if (Array.isArray(a) && a.length !== b.length) return false;
  for (const k of keys) if (!Object.hasOwn(b, k) || !equal(a[k], b[k], seen)) return false;
  return true;
}

function assert(value, message) {
  if (!value) fail(message, `expected a truthy value, got ${show(value)}`);
}

assert.ok = assert;
assert.equal = (actual, expected, message) => {
  if (!Object.is(actual, expected)) fail(message, `${show(actual)} !== ${show(expected)}`);
};
assert.notEqual = (actual, expected, message) => {
  if (Object.is(actual, expected)) fail(message, `${show(actual)} === ${show(expected)}`);
};
assert.deepEqual = (actual, expected, message) => {
  if (!equal(actual, expected)) fail(message, `not deep equal:\n${show(actual)}\n${show(expected)}`);
};
assert.notDeepEqual = (actual, expected, message) => {
  if (equal(actual, expected)) fail(message, `deep equal: ${show(actual)}`);
};
assert.throws = (fn, check, message) => {
  try {
    fn();
  } catch (e) {
    if (typeof check === 'function' && !(check.prototype instanceof Error || check === Error)) {
      if (check(e) !== true) fail(message, `the error did not pass the check: ${e}`);
    } else if (check instanceof RegExp && !check.test(String(e))) fail(message, `${e} does not match ${check}`);
    else if (typeof check === 'function' && !(e instanceof check)) fail(message, `${e} is not a ${check.name}`);
    return;
  }
  fail(typeof check === 'string' ? check : message, 'missing expected exception');
};
assert.AssertionError = AssertionError;

export default assert;
