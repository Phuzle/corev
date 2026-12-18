// A small zip reader for skill archives: the corev-skills release that `bun run skills`
// downloads, and later zips people upload. It only reads: stored and deflated entries,
// no zip64, no encryption. Every entry name is checked before anything is unpacked, and
// sizes are capped while unpacking, so an archive can't write outside its folder or
// blow up in memory.
import { inflateRawSync } from "node:zlib";

export interface ZipLimits {
  /** Most entries (files and folders) in the archive. */
  maxEntries: number;
  /** Most bytes for one file, unpacked. */
  maxFileBytes: number;
  /** Most bytes for all files together, unpacked. */
  maxTotalBytes: number;
}

export const DEFAULT_ZIP_LIMITS: ZipLimits = { maxEntries: 20_000, maxFileBytes: 4 * 1024 * 1024, maxTotalBytes: 128 * 1024 * 1024 };

export class ZipError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ZipError";
  }
}

const EOCD = 0x06054b50;
const CEN = 0x02014b50;
const LOC = 0x04034b50;

/** A safe relative path: forward slashes, no empty, `.` or `..` parts, not absolute, no drive letter. */
export function safeEntryName(name: string): boolean {
  if (!name || name.includes("\\") || name.includes("\0") || name.startsWith("/") || /^[a-zA-Z]:/.test(name)) return false;
  const parts = name.replace(/\/$/, "").split("/");
  return parts.every((p) => p !== "" && p !== "." && p !== "..");
}

export interface ZipOptions {
  /** Unpack only entries this returns true for (given the name and unpacked size); others are skipped. Names are checked either way. */
  include?: (name: string, size: number) => boolean;
  /** "skip" leaves links out instead of refusing the archive (a whole repo's archive may hold links outside the skills). */
  links?: "refuse" | "skip";
  /** Entries left out because of `links: "skip"`. */
  skippedLinks?: string[];
}

/**
 * Unpacks a zip into a map of path → bytes (folders left out). Throws ZipError on links,
 * unsafe names, duplicates, unsupported entries, a bad CRC, or anything over the limits.
 */
export function readZip(data: Uint8Array, limits: ZipLimits = DEFAULT_ZIP_LIMITS, opts: ZipOptions = {}): Map<string, Uint8Array> {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  // The end of central directory record is in the last 64 KiB + 22 bytes.
  let eocd = -1;
  for (let i = data.length - 22; i >= Math.max(0, data.length - 65_557); i--) {
    if (view.getUint32(i, true) === EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new ZipError("not a zip file");
  const count = view.getUint16(eocd + 10, true);
  const cdSize = view.getUint32(eocd + 12, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  if (count === 0xffff || cdOffset === 0xffffffff) throw new ZipError("zip64 archives are not supported");
  if (count > limits.maxEntries) throw new ZipError(`more than ${limits.maxEntries} entries`);
  if (cdOffset + cdSize > eocd) throw new ZipError("the central directory is out of bounds");

  const out = new Map<string, Uint8Array>();
  const seen = new Set<string>();
  let total = 0;
  let p = cdOffset;
  for (let n = 0; n < count; n++) {
    if (p + 46 > data.length || view.getUint32(p, true) !== CEN) throw new ZipError("bad central directory entry");
    const madeBy = view.getUint16(p + 4, true) >> 8;
    const flags = view.getUint16(p + 8, true);
    const method = view.getUint16(p + 10, true);
    const crc = view.getUint32(p + 16, true);
    const csize = view.getUint32(p + 20, true);
    const usize = view.getUint32(p + 24, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const external = view.getUint32(p + 38, true);
    const local = view.getUint32(p + 42, true);
    const name = new TextDecoder("utf-8", { fatal: false }).decode(data.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;

    if (!safeEntryName(name)) throw new ZipError(`unsafe path in zip: ${JSON.stringify(name)}`);
    // Unix modes live in the high 16 bits when the archive was made on Unix (3) or macOS (19).
    const mode = madeBy === 3 || madeBy === 19 ? external >>> 16 : 0;
    const type = mode & 0o170000;
    if (type === 0o120000) {
      if (opts.links !== "skip") throw new ZipError(`links are not allowed in a zip: ${name}`);
      opts.skippedLinks?.push(name);
      continue;
    }
    if (type !== 0 && type !== 0o100000 && type !== 0o040000) throw new ZipError(`not a plain file: ${name}`);
    if (flags & 0x1) throw new ZipError(`encrypted entries are not supported: ${name}`);
    const key = name.replace(/\/$/, "");
    if (seen.has(key.toLowerCase())) throw new ZipError(`duplicate path in zip: ${name}`);
    seen.add(key.toLowerCase());
    if (name.endsWith("/") || type === 0o040000) continue;
    if (opts.include && !opts.include(key, usize)) continue;

    if (usize > limits.maxFileBytes) throw new ZipError(`${name} is larger than ${limits.maxFileBytes} bytes`);
    total += usize;
    if (total > limits.maxTotalBytes) throw new ZipError(`the zip unpacks to more than ${limits.maxTotalBytes} bytes`);

    if (local + 30 > data.length || view.getUint32(local, true) !== LOC) throw new ZipError(`bad local header for ${name}`);
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    if (start + csize > data.length) throw new ZipError(`${name} is cut off`);
    const raw = data.subarray(start, start + csize);
    let bytes: Uint8Array;
    if (method === 0) bytes = raw;
    else if (method === 8) {
      try {
        // maxOutputLength stops a zip bomb before it fills memory, whatever the header claims.
        bytes = inflateRawSync(raw, { maxOutputLength: Math.max(usize, 1) });
      } catch {
        throw new ZipError(`${name} doesn't unpack (or is larger than its header says)`);
      }
    } else throw new ZipError(`${name} uses compression method ${method}; only stored and deflate are supported`);
    if (bytes.length !== usize) throw new ZipError(`${name} unpacks to ${bytes.length} bytes, not ${usize}`);
    if (Bun.hash.crc32(bytes) >>> 0 !== crc >>> 0) throw new ZipError(`${name} fails its CRC check`);
    out.set(key, bytes);
  }
  return out;
}
