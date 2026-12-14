import { createHash } from "node:crypto";
import sharp from "sharp";
import {
  checkedDirectory,
  readMediaBytes,
} from "../packages/content-schema/src/snapshot.ts";
import type { PublicRecord } from "../packages/content-schema/src/publication.ts";
import {
  audioFile,
  rasterFile,
  mediaFilename,
  mediaPixels,
  imageFormats,
} from "../packages/content-schema/src/media.ts";

export const mediaDigest = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("hex");

function wavSeconds(bytes: Buffer) {
  // Accept one canonical PCM data chunk with no embedded metadata.
  if (
    bytes.length < 46 ||
    bytes.toString("ascii", 0, 4) !== "RIFF" ||
    bytes.toString("ascii", 8, 16) !== "WAVEfmt " ||
    bytes.readUInt32LE(4) !== bytes.length - 8 ||
    bytes.readUInt32LE(16) !== 16 ||
    bytes.readUInt16LE(20) !== 1 ||
    bytes.toString("ascii", 36, 40) !== "data"
  )
    throw new Error("Invalid PCM WAV header");
  const channels = bytes.readUInt16LE(22);
  const frequency = bytes.readUInt32LE(24);
  const rate = bytes.readUInt32LE(28);
  const alignment = bytes.readUInt16LE(32);
  const dataLength = bytes.readUInt32LE(40);
  if (
    ![1, 2].includes(channels) ||
    frequency < 8000 ||
    frequency > 48000 ||
    bytes.readUInt16LE(34) !== 16 ||
    alignment !== channels * 2 ||
    rate !== frequency * alignment ||
    dataLength !== bytes.length - 44 ||
    dataLength % alignment !== 0 ||
    dataLength / rate > 120
  )
    throw new Error("Invalid PCM WAV dimensions or duration");
  return dataLength / rate;
}

function matchesRasterHeader(bytes: Buffer, mime: string) {
  switch (mime) {
    case "image/png":
      return bytes
        .subarray(0, 8)
        .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    case "image/jpeg":
      return bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
    case "image/webp":
      return (
        bytes.toString("ascii", 0, 4) === "RIFF" &&
        bytes.toString("ascii", 8, 12) === "WEBP"
      );
    case "image/avif": {
      if (bytes.length < 16 || bytes.toString("ascii", 4, 8) !== "ftyp")
        return false;
      const size = bytes.readUInt32BE(0);
      if (size < 16 || size > Math.min(bytes.length, 256) || size % 4 !== 0)
        return false;
      if (bytes.toString("ascii", 8, 12) === "avif") return true;
      for (let offset = 16; offset < size; offset += 4)
        if (bytes.toString("ascii", offset, offset + 4) === "avif") return true;
      return false;
    }
    default:
      return false;
  }
}

export async function checkMediaFile(
  root: string,
  record: Pick<PublicRecord, "kind" | "data">,
) {
  const expected =
    record.kind === "image"
      ? rasterFile.parse(record.data.file)
      : record.kind === "audio"
        ? audioFile.parse(record.data.file)
        : undefined;
  if (!expected) throw new Error("Unsupported file media kind");
  const directory = await checkedDirectory(root);
  const bytes = await readMediaBytes(directory, expected);
  if (expected.mime === "audio/wav") {
    if (
      Math.abs(wavSeconds(bytes) - Number(record.data.seconds)) > 0.001 ||
      typeof record.data.transcript !== "string" ||
      !record.data.transcript.trim()
    )
      throw new Error("Audio duration or transcript does not match the record");
  } else {
    if (!matchesRasterHeader(bytes, expected.mime))
      throw new Error("Raster header does not match the declared MIME type");
    const image = sharp(bytes, {
      limitInputPixels: mediaPixels,
      failOn: "warning",
    }).timeout({ seconds: 3 });
    const format = Object.entries(imageFormats).find(
      ([, mime]) => mime === expected.mime,
    )![0];
    const metadata = await image.metadata();
    const decoded =
      metadata.format === "heif" && metadata.compression === "av1"
        ? "avif"
        : metadata.format;
    if (
      decoded !== format ||
      record.data.format !== format ||
      metadata.width !== expected.width ||
      metadata.height !== expected.height ||
      (metadata.pages ?? 1) !== 1 ||
      metadata.exif ||
      metadata.xmp ||
      metadata.iptc ||
      metadata.orientation
    )
      throw new Error(
        "Raster format, dimensions, metadata, or revision contract failed",
      );
    await image.raw().toBuffer();
  }
  return { name: mediaFilename(expected), bytes };
}
