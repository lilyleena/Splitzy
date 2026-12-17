import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { AppError, notFound } from "../errors";

export interface Storage {
  put(data: Buffer): Promise<string>;
  get(key: string): Promise<Buffer>;
  delete(key: string): Promise<void>;
}

export function localStorage(dir: string): Storage {
  const resolve = (key: string) => {
    if (!/^[a-f0-9-]{36}\.webp$/.test(key)) throw notFound("File");
    return path.join(dir, key);
  };
  return {
    async put(data) {
      const key = `${randomUUID()}.webp`;
      await mkdir(dir, { recursive: true });
      await writeFile(resolve(key), data, { flag: "wx" });
      return key;
    },
    async get(key) {
      try {
        return await readFile(resolve(key));
      } catch {
        throw notFound("File");
      }
    },
    async delete(key) {
      await rm(resolve(key), { force: true });
    },
  };
}

/**
 * Validate an upload by decoding it, and re-encode to WebP. The client's filename and MIME type
 * are ignored; re-encoding also drops EXIF (including GPS) and anything appended to the file.
 */
export async function sanitizeImage(input: Buffer): Promise<Buffer> {
  const invalid = new AppError(400, "INVALID_IMAGE", "Upload a JPEG, PNG or WebP image");
  try {
    const image = sharp(input, { limitInputPixels: 40_000_000 });
    const { format } = await image.metadata();
    if (!format || !["jpeg", "png", "webp"].includes(format)) throw invalid;
    return await image.rotate().resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true }).webp({ quality: 80 }).toBuffer();
  } catch {
    throw invalid;
  }
}
