import type { Observation } from "../../../../packages/learning-engine/src/lab.ts";

export function plot(
  canvas: HTMLCanvasElement,
  current: Observation[],
  comparison: Observation[],
  zoom: number,
  pan: number,
  axes: readonly string[],
) {
  const ctx = canvas.getContext("2d");
  if (!ctx || ctx.isContextLost?.()) return false;
  const { width, height } = canvas;
  const points = [...current, ...comparison];
  const extent = (values: number[]): [number, number] => {
    const low = Math.min(...values),
      high = Math.max(...values);
    return low === high ? [low - 1, high + 1] : [low, high];
  };
  const [left, right] = extent(points.map(({ x }) => x));
  const [bottom, top] = extent(points.map(({ y }) => y));
  const color = getComputedStyle(canvas).color;
  const gx = (x: number) =>
    64 +
    (width - 88) * ((x - left) / (right - left) - 0.5) * zoom +
    (width - 88) / 2 +
    pan;
  const gy = (y: number) =>
    height -
    42 -
    (height - 68) * ((y - bottom) / (top - bottom) - 0.5) * zoom -
    (height - 68) / 2;
  ctx.clearRect(0, 0, width, height);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.font = "14px sans-serif";
  ctx.textAlign = "left";
  ctx.fillText(axes[1]!, 8, 17, width - 16);
  ctx.fillText(axes[0]!, width - 220, height - 7, 212);
  ctx.strokeRect(64, 24, width - 88, height - 66);
  if (zoom === 1 && pan === 0) {
    const format = new Intl.NumberFormat(
      canvas.closest("article")?.lang || document.documentElement.lang,
      { maximumFractionDigits: 3 },
    );
    ctx.fillText(format.format(top), 4, 31, 55);
    ctx.fillText(format.format(bottom), 4, height - 38, 55);
    ctx.fillText(format.format(left), 64, height - 22, 145);
    ctx.textAlign = "right";
    ctx.fillText(format.format(right), width - 24, height - 22, 145);
  }
  ctx.save();
  ctx.beginPath();
  ctx.rect(64, 24, width - 88, height - 66);
  ctx.clip();
  for (const [rows, dash] of [
    [comparison, [6, 5]],
    [current, []],
  ] as const) {
    if (!rows.length) continue;
    ctx.lineWidth = 2;
    ctx.setLineDash(dash);
    ctx.beginPath();
    rows.forEach(({ x, y }, i) =>
      i ? ctx.lineTo(gx(x), gy(y)) : ctx.moveTo(gx(x), gy(y)),
    );
    ctx.stroke();
    if (rows.length <= 64)
      for (const { x, y } of rows) ctx.fillRect(gx(x) - 2, gy(y) - 2, 4, 4);
  }
  ctx.restore();
  return true;
}
