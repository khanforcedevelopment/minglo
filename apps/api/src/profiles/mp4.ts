import { AppError } from '../common/app-error';

const invalid = (message: string) => new AppError(422, 'INVALID_VIDEO', message);

interface Box {
  type: string;
  start: number;
  headerSize: number;
  size: number;
}

function* boxes(buf: Buffer, start: number, end: number): Generator<Box> {
  let pos = start;
  while (pos + 8 <= end) {
    let size = buf.readUInt32BE(pos);
    const type = buf.toString('latin1', pos + 4, pos + 8);
    let headerSize = 8;
    if (size === 1) {
      if (pos + 16 > end) return;
      const big = buf.readBigUInt64BE(pos + 8);
      if (big > BigInt(Number.MAX_SAFE_INTEGER)) return;
      size = Number(big);
      headerSize = 16;
    } else if (size === 0) {
      size = end - pos;
    }
    if (size < headerSize || pos + size > end) return;
    yield { type, start: pos, headerSize, size };
    pos += size;
  }
}

/** Boxes that can carry GPS location or device details inside moov/trak. */
const METADATA_BOXES = new Set(['udta', 'meta', 'uuid']);

/**
 * Validates an MP4/QuickTime file, reads its duration and blanks metadata boxes
 * (location, device) by renaming them to `free`. Renaming keeps every byte
 * offset intact, so the video still plays without re-encoding.
 */
export function inspectAndSanitizeMp4(input: Buffer): { durationMs: number; sanitized: Buffer } {
  const buf = Buffer.from(input);
  const top = [...boxes(buf, 0, buf.length)];
  if (top[0]?.type !== 'ftyp') throw invalid('This file is not a supported video. Use MP4 or MOV.');
  const moov = top.find((b) => b.type === 'moov');
  if (!moov || !top.some((b) => b.type === 'mdat')) throw invalid('This video file is incomplete.');

  let durationMs: number | null = null;
  const visit = (parent: Box, depth: number) => {
    for (const box of boxes(buf, parent.start + parent.headerSize, parent.start + parent.size)) {
      if (box.type === 'mvhd' && durationMs === null) {
        const body = box.start + box.headerSize;
        const version = buf.readUInt8(body);
        const timescale = version === 1 ? buf.readUInt32BE(body + 20) : buf.readUInt32BE(body + 12);
        const duration =
          version === 1 ? Number(buf.readBigUInt64BE(body + 24)) : buf.readUInt32BE(body + 16);
        if (timescale > 0) durationMs = Math.round((duration / timescale) * 1000);
      } else if (METADATA_BOXES.has(box.type)) {
        buf.write('free', box.start + 4, 'latin1');
      } else if (depth < 3 && (box.type === 'trak' || box.type === 'mdia')) {
        visit(box, depth + 1);
      }
    }
  };
  visit(moov, 0);
  // Top-level metadata boxes too.
  for (const box of top)
    if (box.type === 'meta' || box.type === 'udta') buf.write('free', box.start + 4, 'latin1');

  if (durationMs === null) throw invalid('Could not read the video length.');
  return { durationMs, sanitized: buf };
}
