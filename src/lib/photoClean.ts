// Makes a photo or screenshot easy to read before text recognition: evens out shadows and
// leaves only the letters, black on white. White letters on a coloured box, coloured letters
// on paper and a dark theme all end up the same way; boxes, table lines and shadows are gone.

/** How bright each pixel is compared to the paper around it, 0–255. Colours count as dark, so yellow text stays readable. */
function evenLight(rgba: Uint8ClampedArray, w: number, h: number): Uint8Array {
  const n = w * h;
  const level = new Uint8Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) level[i] = Math.min(rgba[p], rgba[p + 1], rgba[p + 2]);

  // The paper's brightness: the bright end of each tile, then of its neighbours, so a coloured box isn't taken for paper.
  const size = Math.max(16, Math.round(Math.max(w, h) / 24));
  const cols = Math.ceil(w / size);
  const rows = Math.ceil(h / size);
  let paper = new Float32Array(cols * rows);
  const counts = new Uint32Array(256);
  for (let ty = 0; ty < rows; ty++) {
    for (let tx = 0; tx < cols; tx++) {
      counts.fill(0);
      let all = 0;
      for (let y = ty * size; y < Math.min(h, (ty + 1) * size); y += 2) {
        for (let x = tx * size; x < Math.min(w, (tx + 1) * size); x += 2) { counts[level[y * w + x]]++; all++; }
      }
      let v = 255;
      for (let left = all * 0.1; v > 0 && (left -= counts[v]) > 0; v--);
      paper[ty * cols + tx] = v;
    }
  }
  const spread = (from: Float32Array, pick: (values: number[]) => number) => from.map((_, i) => {
    const tx = i % cols;
    const ty = (i - tx) / cols;
    const values: number[] = [];
    for (let y = Math.max(0, ty - 2); y <= Math.min(rows - 1, ty + 2); y++) for (let x = Math.max(0, tx - 2); x <= Math.min(cols - 1, tx + 2); x++) values.push(from[y * cols + x]);
    return pick(values);
  });
  paper = spread(paper, (v) => Math.max(...v));
  paper = spread(paper, (v) => v.reduce((a, b) => a + b, 0) / v.length);

  const out = new Uint8Array(n);
  for (let y = 0; y < h; y++) {
    const fy = Math.min(rows - 1, Math.max(0, y / size - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(rows - 1, y0 + 1);
    for (let x = 0; x < w; x++) {
      const fx = Math.min(cols - 1, Math.max(0, x / size - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(cols - 1, x0 + 1);
      const top = paper[y0 * cols + x0] * (1 - fx + x0) + paper[y0 * cols + x1] * (fx - x0);
      const bottom = paper[y1 * cols + x0] * (1 - fx + x0) + paper[y1 * cols + x1] * (fx - x0);
      out[y * w + x] = Math.min(255, (level[y * w + x] * 255) / Math.max(40, top * (1 - fy + y0) + bottom * (fy - y0)));
    }
  }
  return out;
}

/** The level that best separates dark from bright (Otsu), kept in a sensible range. */
function threshold(level: Uint8Array): number {
  const counts = new Float64Array(256);
  for (const v of level) counts[v]++;
  let sum = 0;
  counts.forEach((c, v) => { sum += c * v; });
  let below = 0;
  let sumBelow = 0;
  let best = 0;
  let at = 150;
  for (let v = 0; v < 255; v++) {
    below += counts[v];
    sumBelow += counts[v] * v;
    const above = level.length - below;
    if (!below || !above) continue;
    const between = below * above * (sumBelow / below - (sum - sumBelow) / above) ** 2;
    if (between > best) { best = between; at = v; }
  }
  return Math.min(185, Math.max(120, at));
}

/** 1 where a pixel is darker than its surroundings, which keeps thin and blurred letters whole. Even areas go by `limit`. */
function darkParts(level: Uint8Array, w: number, h: number, limit: number): Uint8Array {
  const sums = new Float64Array((w + 1) * (h + 1)); // sum of everything above and left, for quick averages
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += level[y * w + x];
      sums[(y + 1) * (w + 1) + x + 1] = sums[y * (w + 1) + x + 1] + row;
    }
  }
  const reach = Math.max(8, Math.round(Math.max(w, h) / 70));
  const EVEN = 22;
  const dark = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - reach);
    const y1 = Math.min(h, y + reach + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - reach);
      const x1 = Math.min(w, x + reach + 1);
      const mean = (sums[y1 * (w + 1) + x1] - sums[y0 * (w + 1) + x1] - sums[y1 * (w + 1) + x0] + sums[y0 * (w + 1) + x0]) / ((x1 - x0) * (y1 - y0));
      const v = level[y * w + x];
      dark[y * w + x] = v < mean - EVEN || (v <= mean + EVEN && v <= limit) ? 1 : 0;
    }
  }
  return dark;
}

export interface Box { x0: number; y0: number; x1: number; y1: number }

export interface CleanPhoto {
  /** Letters as 0 on 255, one byte a pixel. */
  letters: Uint8Array;
  /** The table cell or coloured box a word stands in; the whole sheet when there is none. */
  cellAround: (word: Box) => Box;
}

export function cleanPhoto(rgba: Uint8ClampedArray, w: number, h: number): CleanPhoto {
  const level = evenLight(rgba, w, h);
  const limit = threshold(level);
  const n = w * h;
  const dark = darkParts(level, w, h, limit);

  // Connected areas of one brightness: runs of a row are joined with touching runs of the row above.
  const label = new Int32Array(n);
  const parent: number[] = [];
  const find = (a: number) => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (x && dark[i] === dark[i - 1]) label[i] = label[i - 1];
      else label[i] = parent.push(parent.length) - 1;
      if (y && dark[i] === dark[i - w]) {
        const a = find(label[i]);
        const b = find(label[i - w]);
        if (a !== b) parent[Math.max(a, b)] = Math.min(a, b);
      }
    }
  }
  const count = parent.length;
  const box = { left: new Int32Array(count).fill(w), right: new Int32Array(count), top: new Int32Array(count).fill(h), bottom: new Int32Array(count), area: new Int32Array(count), first: new Int32Array(count).fill(-1) };
  for (let i = 0; i < n; i++) {
    const a = (label[i] = find(label[i]));
    const x = i % w;
    const y = (i - x) / w;
    if (box.first[a] < 0) box.first[a] = i;
    if (x < box.left[a]) box.left[a] = x;
    if (x > box.right[a]) box.right[a] = x;
    if (y < box.top[a]) box.top[a] = y;
    if (y > box.bottom[a]) box.bottom[a] = y;
    box.area[a]++;
  }

  // Too big for a letter: paper, boxes and lines. A letter lies directly on one of those;
  // the hole in an "o" lies on a letter and is left out.
  const long = Math.max(w, h);
  const isGround = (a: number) => {
    const width = box.right[a] - box.left[a] + 1;
    const height = box.bottom[a] - box.top[a] + 1;
    return height > long * 0.09 || width > long * 0.16 || (width > long * 0.05 && height > long * 0.02 && box.area[a] > width * height * 0.6)
      || (height > long * 0.06 && box.area[a] > width * height * 0.6);
  };
  const keep = new Uint8Array(count);
  for (let a = 0; a < count; a++) {
    if (box.first[a] < 0 || box.area[a] < 6 || isGround(a)) continue;
    const above = box.first[a] - w; // the pixel over its topmost one belongs to what it lies on
    keep[a] = above >= 0 && isGround(label[above]) ? 1 : 0;
  }
  // Slightly soft edges: the reader learned from scans, not from bare black and white.
  const letters = new Uint8Array(n).fill(255);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      let ink = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) ink += keep[label[(y + dy) * w + x + dx]] * (dx || dy ? 1 : 4);
      letters[y * w + x] = 255 - Math.round((ink * 255) / 12);
    }
  }

  const cellAround = (word: Box): Box => {
    // From just beside the word outwards for as long as the colour stays the same. Letters may be
    // in the way of one line, so the longest of three counts.
    const walk = (x: number, y: number, dx: number, dy: number): number => {
      let steps = 0;
      let off = 0;
      const mean = [0, 0, 0];
      for (; x >= 0 && y >= 0 && x < w && y < h; x += dx, y += dy, steps++) {
        const p = (y * w + x) * 4;
        if (!steps) for (let c = 0; c < 3; c++) mean[c] = rgba[p + c];
        const apart = Math.max(Math.abs(rgba[p] - mean[0]), Math.abs(rgba[p + 1] - mean[1]), Math.abs(rgba[p + 2] - mean[2]));
        if (apart > 30) { if (++off >= 2) return steps - 1; continue; }
        off = 0;
        for (let c = 0; c < 3; c++) mean[c] += (rgba[p + c] - mean[c]) * 0.08; // shadows change slowly
      }
      return steps;
    };
    const inside = (v: number, max: number) => Math.min(max - 1, Math.max(0, Math.round(v)));
    const gap = Math.max(4, Math.round((word.y1 - word.y0) * 0.25));
    const xs = [word.x0 - gap, word.x0 - gap * 2, word.x1 + gap].map((x) => inside(x, w));
    const ys = [word.y0 - gap, word.y1 + gap, word.y1 + gap * 2].map((y) => inside(y, h));
    return {
      x0: Math.min(...ys.map((y) => xs[0] - walk(xs[0], y, -1, 0))), x1: Math.max(...ys.map((y) => xs[2] + walk(xs[2], y, 1, 0))),
      y0: Math.min(...xs.map((x) => ys[0] - walk(x, ys[0], 0, -1))), y1: Math.max(...xs.map((x) => ys[1] + walk(x, ys[1], 0, 1))),
    };
  };
  return { letters, cellAround };
}
