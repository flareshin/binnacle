const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const RGB_COLOR_TYPE = 2;
const BIT_DEPTH = 8;
const CHANNELS = 3;
const NO_FILTER = 0;
const STORED_BLOCK_MAX = 0xffff;
const ADLER_MODULUS = 65521;
const CRC_TABLE = crcTable();

export type Rgb = readonly [number, number, number];

export class RgbCanvas {
  readonly width: number;
  readonly height: number;
  readonly #pixels: Uint8Array;

  constructor(width: number, height: number, background: Rgb) {
    this.width = width;
    this.height = height;
    this.#pixels = new Uint8Array(width * height * CHANNELS);
    this.fill(0, 0, width, height, background);
  }

  fill(x: number, y: number, width: number, height: number, color: Rgb): void {
    for (let row = Math.max(0, y); row < Math.min(this.height, y + height); row += 1) {
      for (let column = Math.max(0, x); column < Math.min(this.width, x + width); column += 1) {
        this.#pixels.set(color, (row * this.width + column) * CHANNELS);
      }
    }
  }

  box(x: number, y: number, width: number, height: number, border: Rgb, inside: Rgb): void {
    this.fill(x, y, width, height, border);
    this.fill(x + 2, y + 2, width - 4, height - 4, inside);
  }

  scanlines(): Uint8Array {
    const rowBytes = this.width * CHANNELS;
    const out = new Uint8Array(this.height * (rowBytes + 1));
    for (let row = 0; row < this.height; row += 1) {
      out[row * (rowBytes + 1)] = NO_FILTER;
      out.set(this.#pixels.subarray(row * rowBytes, (row + 1) * rowBytes), row * (rowBytes + 1) + 1);
    }
    return out;
  }
}

export function encodePng(canvas: RgbCanvas): Uint8Array {
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, canvas.width);
  view.setUint32(4, canvas.height);
  header.set([BIT_DEPTH, RGB_COLOR_TYPE, 0, 0, 0], 8);
  return concat([new Uint8Array(SIGNATURE), chunk('IHDR', header), chunk('IDAT', storedZlib(canvas.scanlines())), chunk('IEND', new Uint8Array(0))]);
}

export function base64Of(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function storedZlib(data: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [new Uint8Array([0x78, 0x01])];
  for (let start = 0; start < data.length || start === 0; start += STORED_BLOCK_MAX) {
    const block = data.subarray(start, start + STORED_BLOCK_MAX);
    const last = start + STORED_BLOCK_MAX >= data.length;
    parts.push(new Uint8Array([last ? 1 : 0, block.length & 0xff, block.length >> 8, ~block.length & 0xff, (~block.length >> 8) & 0xff]), block);
  }
  const checksum = new Uint8Array(4);
  new DataView(checksum.buffer).setUint32(0, adler32(data));
  parts.push(checksum);
  return concat(parts);
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const typed = concat([new TextEncoder().encode(type), data]);
  const out = new Uint8Array(typed.length + 8);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(typed, 4);
  view.setUint32(typed.length + 4, crc32(typed));
  return out;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function adler32(data: Uint8Array): number {
  let low = 1;
  let high = 0;
  for (const byte of data) {
    low = (low + byte) % ADLER_MODULUS;
    high = (high + low) % ADLER_MODULUS;
  }
  return ((high << 16) | low) >>> 0;
}

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of data) crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function crcTable(): Uint32Array {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    table[index] = value >>> 0;
  }
  return table;
}
