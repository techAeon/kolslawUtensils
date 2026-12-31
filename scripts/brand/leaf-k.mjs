// The leaf K: a K whose two branches are leaves. The bottom leaf's stalk grows out of the stem,
// and the top leaf's thinner stalk grows off the bottom one.
// Coordinates: cap height 0 to 100, stem's right edge at x = 11 (shifted when the stem is wider).
// A node is [x, y, direction in degrees, handle in, handle out, direction out (tips only)],
// so the outline is smooth at every node except the tips.
const n = v => +v.toFixed(2);
const unit = a => [Math.cos(a * Math.PI / 180), Math.sin(a * Math.PI / 180)];
const curves = nodes => nodes.slice(1).map((b, i) => {
  const a = nodes[i], u = unit(a[5] ?? a[2]), w = unit(b[2]);
  return [[a[0], a[1]], [a[0] + u[0] * a[4], a[1] + u[1] * a[4]], [b[0] - w[0] * b[3], b[1] - w[1] * b[3]], [b[0], b[1]]];
});
const split = ([a, b, c, d], t) => {
  const mid = (p, q) => p.map((v, i) => v + (q[i] - v) * t);
  const ab = mid(a, b), bc = mid(b, c), cd = mid(c, d), l = mid(ab, bc), r = mid(bc, cd), p = mid(l, r);
  return {before: [a, ab, l, p], after: [p, r, cd, d], node: [...p, Math.atan2(r[1] - l[1], r[0] - l[0]) * 180 / Math.PI]};
};

// Bottom leaf with its stalk, complete on its own: from the stem, over the leaf's back, to the tip and back.
// The notch at [33.2, 58.6] is where the stalk ends and the leaf begins.
const LOWER = [[11, 14, 90, 0, 15], [25, 42.8, -2, 8, 9], [51.8, 74.5, 69, 17.6, 12], [77.3, 100, 23, 14, 7, 180],
  [58.4, 100, 180, 7, 13], [29.8, 72, -94, 13, 8], [33.2, 58.6, -84, 3.6, 2.6], [27, 53.6, -154, 4, 6], [11, 55.6, 90, 8]];
// Top leaf: base of its back, cap line, tip, underside, base.
const UPPER = [[29.9, 27.4, -101, 8, 14], [55, 0, 0, 16.6, 7], [75.8, 0, 0, 6.9, 10.7, 163.7], [53.6, 18, 113, 9.6, 10.2], [38.4, 33.4, 176, 6.4, 2.8]];
// Where the top stalk leaves the bottom one: [position on the curve, handle length].
const FORK = {left: [0.66, 6.5], right: [0.24, 3]};
const RIGHT = 77.3;

/** One closed outline. stem = stem width, serif = how far the serifs reach (0 = none). */
export function leafK({stem = 15, serif = 8.12} = {}) {
  const dx = stem - 11, h = 2.835, R = stem;
  const low = curves(LOWER), a = split(low[0], FORK.left[0]), b = split(low[1], FORK.right[0]);
  const branch = [a.before, ...curves([[...a.node, 0, FORK.left[1]], ...UPPER, [...b.node, FORK.right[1], 0]]), b.after, ...low.slice(2)];
  const c = (...p) => "C" + p.map(n).join(" ");
  const d = [
    `M${n(-serif)} 0H${n(R + serif)}`,
    serif ? `V${h}` + c(R + 3, h + 1, R, 6, R, 11) : "",
    `V${LOWER[0][1]}`,
    ...branch.map(q => c(...q.slice(1).flatMap(([x, y]) => [x + dx, y]))),
    serif ? `V89` + c(R, 94, R + 3, 99 - h, R + serif, 100 - h) : "",
    `V100H${n(-serif)}`,
    serif ? `V${n(100 - h)}` + c(-3, 99 - h, 0, 94, 0, 89) + "V11" + c(0, 6, -3, h + 1, -serif, h) : "",
    "Z",
  ].join("");
  return {d, left: -serif, right: RIGHT + dx};
}

// The K's top leaf on its own, with its tapered stalk: the motif on every other mark and icon.
const LEAF_FOOT = [29.2, 45.4], LEAF_TIP = [75.8, 0];
const LEAF_START = [27, 46];
const LEAF_CURVES = [[[30.6, 40.5], [31.2, 34], [29.9, 27.4]], ...curves(UPPER).map(q => q.slice(1)), [[35.2, 33.6], [33.4, 40], [30.6, 47.4]]];
const LEAF_VECTOR = [LEAF_TIP[0] - LEAF_FOOT[0], LEAF_TIP[1] - LEAF_FOOT[1]];

/** Path of one leaf: the stalk's foot at (x, y), the tip len away at deg clockwise from up. Mirrored for the other side of a branch. */
export function leafPath(x, y, deg, len, mirror = false) {
  const own = Math.atan2(LEAF_VECTOR[0], -LEAF_VECTOR[1]), k = len / Math.hypot(...LEAF_VECTOR), a = deg * Math.PI / 180;
  const T = ([u, v]) => {
    u -= LEAF_FOOT[0]; v -= LEAF_FOOT[1];
    const p = (u * Math.cos(own) + v * Math.sin(own)) * (mirror ? -1 : 1), q = -u * Math.sin(own) + v * Math.cos(own);
    return `${n(x + (p * Math.cos(a) - q * Math.sin(a)) * k)} ${n(y + (p * Math.sin(a) + q * Math.cos(a)) * k)}`;
  };
  return "M" + T(LEAF_START) + LEAF_CURVES.map(c => "C" + c.map(T).join(" ")).join("") + "Z";
}
