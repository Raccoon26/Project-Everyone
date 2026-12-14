import sharp from "sharp";
import { mediaDigest } from "../../tools/media-files.ts";

export async function testRaster() {
  const width = 96,
    height = 48;
  const samples = Buffer.alloc(width * height * 3);
  for (let i = 0; i < width * height; i++) {
    samples[i * 3 + Math.floor((i % width) / 32)] = 190;
  }
  const bytes = await sharp(samples, { raw: { width, height, channels: 3 } })
    .png()
    .toBuffer();
  return {
    bytes,
    file: {
      mime: "image/png" as const,
      sha256: mediaDigest(bytes),
      bytes: bytes.length,
      width,
      height,
    },
  };
}

export function testTone() {
  const rate = 16000;
  const bytes = Buffer.alloc(44 + rate * 2);
  bytes.write("RIFF");
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write("WAVEfmt ", 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(rate, 24);
  bytes.writeUInt32LE(2 * rate, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write("data", 36);
  bytes.writeUInt32LE(rate * 2, 40);
  for (let frame = 0; frame < rate; frame++)
    bytes.writeInt16LE(
      Math.round(3200 * Math.sin((frame * 440 * Math.PI * 2) / rate)),
      44 + frame * 2,
    );
  return {
    bytes,
    file: {
      mime: "audio/wav" as const,
      sha256: mediaDigest(bytes),
      bytes: bytes.length,
    },
  };
}
