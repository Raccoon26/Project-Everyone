import type { Observation } from "../../../../packages/learning-engine/src/lab.ts";

export function projectOrbit(
  canvas: HTMLCanvasElement,
  rows: Observation[],
  view: { yaw: number; pitch: number; zoom: number; center: boolean },
) {
  const ctx = canvas.getContext("2d");
  if (!ctx || ctx.isContextLost?.()) return false;
  const { width, height } = canvas;
  const sy = Math.sin(view.yaw),
    cy = Math.cos(view.yaw),
    sp = Math.sin(view.pitch),
    cp = Math.cos(view.pitch);
  const radius = Math.max(
    ...rows.map(({ x, y, z }) => Math.hypot(x, y, z ?? 0)),
    0.5,
  );
  const scale = (Math.min(width, height) * 0.36 * view.zoom) / radius;
  const projected = rows.map(({ x, y, z = 0 }) => {
    const across = cy * x + sy * z;
    const depth = cy * z - sy * x;
    const up = cp * y - sp * depth;
    const perspective = (4 * radius) / (4 * radius + sp * y + cp * depth);
    return [
      width / 2 + across * scale * perspective,
      height / 2 - up * scale * perspective,
    ] as const;
  });
  ctx.clearRect(0, 0, width, height);
  ctx.strokeStyle = ctx.fillStyle = getComputedStyle(canvas).color;
  ctx.lineWidth = view.center ? 1 : 3;
  ctx.setLineDash(view.center ? [5, 4] : []);
  ctx.beginPath();
  projected.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.stroke();
  const marker = view.center ? 8 : 4;
  ctx.fillRect(width / 2 - marker / 2, height / 2 - marker / 2, marker, marker);
  return true;
}
