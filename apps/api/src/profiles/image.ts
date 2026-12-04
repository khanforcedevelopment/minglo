import { createHash } from 'node:crypto';
import type { CropInput } from '@minglo/validation';
import sharp from 'sharp';
import { AppError } from '../common/app-error';

export interface ProcessedImage {
  full: Buffer;
  thumb: Buffer;
  width: number;
  height: number;
  hash: string;
}

const MIN_SIDE = 320;
const FULL_MAX = 1440;
const THUMB_MAX = 400;
const ALLOWED_FORMATS = new Set(['jpeg', 'png', 'webp']);

const invalid = (message: string) => new AppError(422, 'INVALID_IMAGE', message);

/**
 * Decodes the upload (format checked from the file's bytes, not its name),
 * applies EXIF orientation, crops, resizes and re-encodes as JPEG. Re-encoding
 * drops all metadata, including GPS coordinates and camera details.
 */
export async function processImage(input: Buffer, crop?: CropInput): Promise<ProcessedImage> {
  let meta: sharp.Metadata;
  try {
    meta = await sharp(input, { failOn: 'error', limitInputPixels: 60_000_000 }).metadata();
  } catch {
    throw invalid('This file is not a supported image. Use JPEG, PNG or WebP.');
  }
  if (!meta.format || !ALLOWED_FORMATS.has(meta.format)) {
    throw invalid('This file is not a supported image. Use JPEG, PNG or WebP.');
  }
  if ((meta.pages ?? 1) > 1) throw invalid('Animated images are not supported.');

  // Dimensions after applying EXIF orientation.
  const rotated = (meta.orientation ?? 1) >= 5;
  const width = rotated ? meta.height! : meta.width!;
  const height = rotated ? meta.width! : meta.height!;

  let pipeline = sharp(input, { failOn: 'error', limitInputPixels: 60_000_000 }).rotate();
  if (crop) {
    const left = Math.round(crop.x * width);
    const top = Math.round(crop.y * height);
    const w = Math.min(width - left, Math.round(crop.width * width));
    const h = Math.min(height - top, Math.round(crop.height * height));
    if (w < MIN_SIDE || h < MIN_SIDE) throw invalid('The cropped photo is too small.');
    pipeline = pipeline.extract({ left, top, width: w, height: h });
  } else if (width < MIN_SIDE || height < MIN_SIDE) {
    throw invalid('The photo is too small. Use one at least 320 pixels wide and tall.');
  }

  const normalised = await pipeline.toBuffer();
  const full = await sharp(normalised)
    .resize({ width: FULL_MAX, height: FULL_MAX, fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' })
    .jpeg({ quality: 82, mozjpeg: true })
    .toBuffer({ resolveWithObject: true });
  const thumb = await sharp(full.data)
    .resize({ width: THUMB_MAX, height: THUMB_MAX, fit: 'inside' })
    .jpeg({ quality: 76, mozjpeg: true })
    .toBuffer();

  return {
    full: full.data,
    thumb,
    width: full.info.width,
    height: full.info.height,
    hash: createHash('sha256').update(full.data).digest('hex'),
  };
}
