import { z } from "zod";

const label = z
  .string()
  .trim()
  .min(1)
  .max(400)
  .refine((value) => !/[<>]/u.test(value));
const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
export const imageFormats = {
  png: "image/png",
  jpeg: "image/jpeg",
  webp: "image/webp",
  avif: "image/avif",
} as const;
export const mediaBytes = 8 * 1024 * 1024;
export const mediaPixels = 16_000_000;
const file = {
  sha256,
  bytes: z.number().int().min(1).max(mediaBytes),
};

export const rasterFile = z
  .strictObject({
    ...file,
    mime: z.enum(Object.values(imageFormats)),
    width: z.number().int().min(1).max(8192),
    height: z.number().int().min(1).max(8192),
  })
  .refine(({ width, height }) => width * height <= mediaPixels);
export const audioFile = z.strictObject({
  ...file,
  mime: z.literal("audio/wav"),
});
export const mediaExtensions = {
  "image/png": "png",
  "image/jpeg": "jpeg",
  "image/webp": "webp",
  "image/avif": "avif",
  "audio/wav": "wav",
} as const;
export type MediaFile = z.infer<typeof rasterFile> | z.infer<typeof audioFile>;
export const mediaFilename = (file: MediaFile) =>
  file.sha256 + "." + mediaExtensions[file.mime];

const coordinate = z.number().min(0).max(1000);
const point = z.tuple([coordinate, coordinate]);
export const drawing = z
  .strictObject({
    width: z.number().int().min(1).max(1000),
    height: z.number().int().min(1).max(1000),
    scaleNote: label,
    shapes: z
      .array(
        z.discriminatedUnion("type", [
          z.strictObject({
            type: z.literal("line"),
            from: point,
            to: point,
            label,
          }),
          z.strictObject({
            type: z.literal("circle"),
            center: point,
            radius: coordinate.positive(),
            label,
          }),
          z.strictObject({
            type: z.literal("polygon"),
            points: z.array(point).min(3).max(80),
            label,
          }),
        ]),
      )
      .min(1)
      .max(80),
  })
  .superRefine(({ width, height, shapes }, context) => {
    for (const [index, shape] of shapes.entries()) {
      const points =
        shape.type === "line"
          ? [shape.from, shape.to]
          : shape.type === "polygon"
            ? shape.points
            : [
                [
                  shape.center[0] - shape.radius,
                  shape.center[1] - shape.radius,
                ],
                [
                  shape.center[0] + shape.radius,
                  shape.center[1] + shape.radius,
                ],
              ];
      if (
        points.some(([x, y]) => x! < 0 || y! < 0 || x! > width || y! > height)
      ) {
        context.addIssue({
          code: "custom",
          path: ["shapes", index],
          message: "Shape is outside the view box",
        });
      }
    }
  });

const number = z.number().min(-1e100).max(1e100);
const axis = z.strictObject({
  label,
  unit: label,
  scale: z.enum(["linear", "log"]),
});
export const chart = z
  .strictObject({
    style: z.enum(["line", "bar", "scatter", "histogram", "pie"]),
    x: axis,
    y: axis,
    series: z
      .array(
        z.strictObject({
          label,
          unit: label,
          points: z
            .array(
              z.strictObject({
                x: number,
                y: number.nullable(),
                error: number.min(0).optional(),
                label: label.optional(),
              }),
            )
            .min(1)
            .max(500),
        }),
      )
      .min(1)
      .max(8),
  })
  .refine(({ style, x, y, series }) => {
    if (style === "histogram" && (series.length !== 1 || x.scale !== "linear"))
      return false;
    if (style === "pie" && (series.length !== 1 || y.scale !== "linear"))
      return false;
    return series.every(
      (set) =>
        set.unit === y.unit &&
        (style !== "pie" || set.points.some(({ y }) => y !== null && y > 0)) &&
        set.points.every(
          (p, index) =>
            (x.scale !== "log" || p.x > 0) &&
            (y.scale !== "log" || p.y === null || p.y - (p.error ?? 0) > 0) &&
            (style !== "pie" || (p.y !== null && p.y >= 0 && !p.error)) &&
            (p.y !== null || p.error === undefined) &&
            (style !== "histogram" ||
              (p.y !== null &&
                p.y >= 0 &&
                (index === 0 || p.x > set.points[index - 1]!.x) &&
                (index < 2 ||
                  Math.abs(
                    p.x -
                      set.points[index - 1]!.x -
                      (set.points[1]!.x - set.points[0]!.x),
                  ) <=
                    (set.points[1]!.x - set.points[0]!.x) * 1e-9))) &&
            (!["line", "bar"].includes(style) ||
              index === 0 ||
              p.x > set.points[index - 1]!.x),
        ),
    );
  }, "Chart values, units, ordering, or scale are incompatible");

export const timeline = z
  .array(
    z.strictObject({
      date: z.iso.date(),
      label,
      description: label,
    }),
  )
  .min(1)
  .max(100)
  .refine(
    (events) =>
      events.every(
        (event, index) => index === 0 || event.date >= events[index - 1]!.date,
      ),
    "Timeline events must be chronological",
  );

export type ChartData = z.infer<typeof chart>;
