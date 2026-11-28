// Diff Blitz — a fast drop-in for makefun-diff 1.0.0.
//
// run(input) returns exactly the patch makefun-diff 1.0.0 returns for
// { old, new }: the same lines, the same Myers edit script (common prefix,
// then common suffix, then the greedy search that keeps, on each diagonal,
// the path furthest into the old text and breaks ties toward the deletion),
// and the same hunks with 3 lines of context.
//
// Speed comes from three changes over the reference shape:
//   1. every distinct line is interned once to a small integer, so the
//      search compares ints instead of strings;
//   2. the search keeps its diagonals in one flat Int32Array trace
//      (diagonal k of depth d lives at d*d + k + d), with no per-step
//      allocation at all;
//   3. the script is rebuilt by walking that trace backwards instead of
//      carrying a linked list of path components through the search.

const FORMAT = 'makefun-diff/1';
const CONTEXT = 3;
const KEEP = '=';
const DELETE = '-';
const INSERT = '+';

/** A text's lines, each with its "\n" (the last one without, when the text does not end in one). */
function splitLines(text) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  const lines = new Array(parts.length);
  let n = 0;
  for (let i = 0; i < last; i++) lines[n++] = parts[i] + '\n';
  if (parts[last] !== '') lines[n++] = parts[last];
  lines.length = n;
  return lines;
}

/** The integer id of each line, sharing one id table for both texts. */
function intern(lines, table) {
  const ids = new Int32Array(lines.length);
  for (let i = 0; i < lines.length; i++) {
    const s = lines[i];
    let id = table.get(s);
    if (id === undefined) {
      id = table.size;
      table.set(s, id);
    }
    ids[i] = id;
  }
  return ids;
}

/**
 * The edit script of the middle slices A (old) into B (new) as runs
 * [{ kind, count }] in order, following the header's rule exactly.
 * Returns [] when both slices are empty.
 */
function myersRuns(A, B) {
  const N = A.length;
  const M = B.length;
  if (N === 0 && M === 0) return [];

  // trace: depth d occupies d*d .. d*d + 2d; a dead diagonal stores -1.
  // It starts roomy (a case's search runs thousands deep) so growing it
  // copies little.
  let cap = 1 << 20;
  let trace = new Int32Array(cap);
  const ensure = (d) => {
    const need = (d + 1) * (d + 1);
    if (need <= cap) return;
    let next = cap;
    while (next < need) next *= 2;
    const grown = new Int32Array(next);
    grown.set(trace.subarray(0, cap));
    trace = grown;
    cap = next;
  };

  // Depth 0: the snake from (0, 0).
  let x = 0;
  let y = 0;
  while (x < N && y < M && A[x] === B[y]) {
    x++;
    y++;
  }
  trace[0] = x;
  if (x >= N && y >= M) return [];

  let D = -1;
  outer: for (let d = 1; d <= N + M; d++) {
    ensure(d);
    // trace index of diagonal k' in the previous row is prevOff + k',
    // of diagonal k in this row curOff + k; iDown / iUp walk those
    // slots two at a time as k steps by 2, so no index is recomputed.
    const prevOff = (d - 1) * (d - 1) + (d - 1);
    const curOff = d * d + d;
    let iDown = prevOff - d - 1;
    let iUp = prevOff - d + 1;
    for (let k = -d, cur = curOff - d; k <= d; k += 2, cur += 2, iDown += 2, iUp += 2) {
      const xDown = k > -d ? trace[iDown] : -1;
      const xUp = k < d ? trace[iUp] : -1;
      // A deletion is possible while the old text has a line left on that
      // diagonal; an insertion while the new text has one left. A move
      // past either end is no candidate, and no edge diagonal is pruned.
      const canRemove = xDown >= 0 && xDown < N;
      const canAdd = xUp >= 0 && xUp - (k + 1) < M;
      if (!canRemove && !canAdd) {
        trace[cur] = -1;
        continue;
      }
      // Furthest into the old text wins; on a tie the deletion does.
      let nx = canRemove && (!canAdd || xDown + 1 >= xUp) ? xDown + 1 : xUp;
      let ny = nx - k;
      while (nx < N && ny < M && A[nx] === B[ny]) {
        nx++;
        ny++;
      }
      trace[cur] = nx;
      if (nx >= N && ny >= M) {
        D = d;
        break outer;
      }
    }
  }
  if (D < 0) throw new Error('makefun-diff: the search ended without reaching both ends');

  // Walk the trace backwards, replaying each depth's choice, to rebuild
  // the script as runs (collected in reverse, merged, then flipped).
  const rev = [];
  const pushRev = (kind, count) => {
    const last = rev[rev.length - 1];
    if (last !== undefined && last.kind === kind) last.count += count;
    else rev.push({ kind, count });
  };
  x = N;
  y = M;
  for (let d = D; d >= 1; d--) {
    const prevBase = (d - 1) * (d - 1);
    const lo = -(d - 1);
    const hi = d - 1;
    const k = x - y;
    const kDown = k - 1;
    const kUp = k + 1;
    const xDown = kDown >= lo && kDown <= hi ? trace[prevBase + kDown + (d - 1)] : -1;
    const xUp = kUp >= lo && kUp <= hi ? trace[prevBase + kUp + (d - 1)] : -1;
    const canRemove = xDown >= 0 && xDown < N;
    const canAdd = xUp >= 0 && xUp - kUp < M;
    let prevX;
    let xAfterEdit;
    let isDel;
    if (canRemove && (!canAdd || xDown + 1 >= xUp)) {
      prevX = xDown;
      xAfterEdit = xDown + 1;
      isDel = true;
    } else {
      prevX = xUp;
      xAfterEdit = xUp;
      isDel = false;
    }
    if (x > xAfterEdit) pushRev(KEEP, x - xAfterEdit);
    pushRev(isDel ? DELETE : INSERT, 1);
    const prevK = isDel ? kDown : kUp;
    x = prevX;
    y = prevX - prevK;
  }
  if (x > 0) pushRev(KEEP, x);
  rev.reverse();
  return rev;
}

/** A line as the patch writes it: its op, the line, a newline, and "%" on a line of its own when it had none. */
function written(op, line) {
  return line.endsWith('\n') ? `${op}${line}` : `${op}${line}\n%\n`;
}

/** make.fun's own patch of input.old into input.new. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const a = splitLines(input.old);
  const b = splitLines(input.new);
  const n = a.length;
  const m = b.length;

  const table = new Map();
  const aIds = intern(a, table);
  const bIds = intern(b, table);

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && aIds[prefix] === bIds[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && aIds[n - 1 - suffix] === bIds[m - 1 - suffix]) suffix++;

  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  const mid = myersRuns(
    aIds.subarray(prefix, n - suffix),
    bIds.subarray(prefix, m - suffix),
  );
  for (let i = 0; i < mid.length; i++) runs.push(mid[i]);
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (let i = 0; i < runs.length; i++) {
    const r = runs[i];
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (let i = 0; i < changes.length; i++) {
    const c = changes[i];
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (let hi = 0; hi < hunks.length; hi++) {
    const h = hunks[hi];
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (let ci = 0; ci < h.length; ci++) {
      const c = h[ci];
      for (; at < c.o; at++) out.push(written(KEEP, a[at]));
      for (let j = 0; j < c.dels; j++) out.push(written(DELETE, a[c.o + j]));
      for (let j = 0; j < c.ins; j++) out.push(written(INSERT, b[c.p + j]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written(KEEP, a[at]));
  }
  return out.join('');
}
