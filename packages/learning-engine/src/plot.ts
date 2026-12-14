import type { ChartData } from "../../content-schema/src/media.ts";

export function plot(data: ChartData) {
  const logarithm = (scale: "linear" | "log") =>
    scale === "log" ? Math.log10 : (n: number) => n;
  const sx = logarithm(data.x.scale);
  const sy = logarithm(data.y.scale);
  const points = data.series.flatMap((series) => series.points);
  const xs = points.map((point) => sx(point.x));
  const ys = points.flatMap(({ y, error = 0 }) =>
    y === null ? [] : [sy(y - error), sy(y + error)],
  );
  if (data.y.scale === "linear" && ["bar", "histogram"].includes(data.style))
    ys.push(0);
  const bars = data.style === "bar" || data.style === "histogram";
  const positions = [...new Set(xs)].sort((a, b) => a - b);
  const spacing =
    positions.length > 1
      ? Math.min(
          ...positions
            .slice(1)
            .map((value, index) => value - positions[index]!),
        )
      : 1;
  const margin = bars ? spacing / 2 : 0;
  const minX = Math.min(...xs) - margin;
  const maxX = Math.max(...xs) + margin;
  const minY = ys.length ? Math.min(...ys) : 0;
  const maxY = ys.length ? Math.max(...ys) : 1;
  const position = (n: number, min: number, max: number) =>
    min === max ? 0.5 : (n - min) / (max - min);
  const yAt = (value: number) => 184 - 160 * position(sy(value), minY, maxY);
  const baseline = data.y.scale === "linear" ? yAt(0) : 184;
  const groupWidth = maxX === minX ? 288 : (288 * spacing) / (maxX - minX);
  const barWidth =
    (groupWidth / data.series.length) * (data.style === "histogram" ? 1 : 0.78);
  return {
    minX: data.x.scale === "log" ? 10 ** minX : minX,
    maxX: data.x.scale === "log" ? 10 ** maxX : maxX,
    minY: data.y.scale === "log" ? 10 ** minY : minY,
    maxY: data.y.scale === "log" ? 10 ** maxY : maxY,
    baseline,
    barWidth,
    sets: data.series.map(({ points: values, label }, index) => {
      const dots = values.map(({ x, y, error }) =>
        y === null
          ? undefined
          : {
              x: 32 + 288 * position(sx(x), minX, maxX),
              y: yAt(y),
              from: error === undefined ? undefined : yAt(y - error),
              to: error === undefined ? undefined : yAt(y + error),
            },
      );
      return {
        label,
        index,
        dots,
        path: dots
          .map((dot, i) =>
            dot ? `${i > 0 && dots[i - 1] ? "L" : "M"}${dot.x},${dot.y}` : "",
          )
          .join(" "),
      };
    }),
  };
}
