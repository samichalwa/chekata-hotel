/**
 * Makes a photo or scan of a signature ready to print: the paper becomes see-through and the empty edges are cut off.
 * The paper's own brightness is measured in small squares, so an uneven shadow on a phone photo doesn't print as a grey patch.
 */
export async function cleanSignature(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.src = url; await img.decode();
    const scale = Math.min(1, 1200 / Math.max(img.naturalWidth, img.naturalHeight)), w = Math.max(1, Math.round(img.naturalWidth * scale)), h = Math.max(1, Math.round(img.naturalHeight * scale));
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const x = c.getContext("2d", { willReadFrequently: true })!; x.drawImage(img, 0, 0, w, h);
    const d = x.getImageData(0, 0, w, h), p = d.data, light = (i: number) => 0.3 * p[i] + 0.59 * p[i + 1] + 0.11 * p[i + 2];
    let clear = 0; for (let i = 3; i < p.length; i += 4) if (p[i] < 128) clear++;
    if (clear < w * h * 0.05) {
      const S = Math.max(12, Math.round(Math.max(w, h) / 24)), cols = Math.ceil(w / S), rows = Math.ceil(h / S), paper: number[] = [];
      for (let r = 0; r < rows; r++) for (let k = 0; k < cols; k++) {
        const v: number[] = []; for (let yy = r * S; yy < Math.min(h, (r + 1) * S); yy += 2) for (let xx = k * S; xx < Math.min(w, (k + 1) * S); xx += 2) v.push(light((yy * w + xx) * 4));
        v.sort((a, b) => a - b); paper.push(v[Math.floor(v.length * 0.85)] ?? 255);
      }
      const at = (r: number, k: number) => paper[Math.min(rows - 1, Math.max(0, r)) * cols + Math.min(cols - 1, Math.max(0, k))];
      for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) {
        const fy = yy / S - 0.5, fx = xx / S - 0.5, r = Math.floor(fy), k = Math.floor(fx), a = fy - r, b = fx - k, i = (yy * w + xx) * 4;
        const bg = (at(r, k) * (1 - b) + at(r, k + 1) * b) * (1 - a) + (at(r + 1, k) * (1 - b) + at(r + 1, k + 1) * b) * a;
        const ink = Math.min(1, Math.max(0, (bg - light(i)) / Math.max(40, bg) - 0.14) / 0.26);
        p[i + 3] = Math.round(ink * 255);
      }
      x.putImageData(d, 0, 0);
    }
    // Rows and columns with only a speck of dirt don't count as ink.
    const row = new Array(h).fill(0), col = new Array(w).fill(0);
    for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) if (p[(yy * w + xx) * 4 + 3] > 90) { row[yy]++; col[xx]++; }
    const least = 2, top = row.findIndex((n) => n >= least), left = col.findIndex((n) => n >= least);
    if (top < 0 || left < 0) throw new Error("empty");
    let bottom = h - 1; while (row[bottom] < least) bottom--;
    let right = w - 1; while (col[right] < least) right--;
    const m = 6, X = Math.max(0, left - m), Y = Math.max(0, top - m), W = Math.min(w, right + m + 1) - X, H = Math.min(h, bottom + m + 1) - Y;
    const out = document.createElement("canvas"); out.width = W; out.height = H; out.getContext("2d")!.drawImage(c, X, Y, W, H, 0, 0, W, H);
    return out.toDataURL("image/png");
  } finally { URL.revokeObjectURL(url); }
}
