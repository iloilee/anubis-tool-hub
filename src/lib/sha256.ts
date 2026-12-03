const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const INITIAL_STATE = new Uint32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c,
  0x1f83d9ab, 0x5be0cd19,
]);

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

function compressBlock(
  state: Uint32Array,
  block: Uint8Array,
  w: Int32Array
): void {
  const view = new DataView(block.buffer, block.byteOffset, 64);
  for (let i = 0; i < 16; i++) {
    w[i] = view.getInt32(i * 4, false);
  }
  for (let i = 16; i < 64; i++) {
    const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
    const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
    w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
  }

  let a = state[0];
  let b = state[1];
  let c = state[2];
  let d = state[3];
  let e = state[4];
  let f = state[5];
  let g = state[6];
  let h = state[7];

  for (let i = 0; i < 64; i++) {
    const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
    const ch = (e & f) ^ (~e & g);
    const temp1 = (h + S1 + ch + K[i] + w[i]) | 0;
    const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
    const maj = (a & b) ^ (a & c) ^ (b & c);
    const temp2 = (S0 + maj) | 0;

    h = g;
    g = f;
    f = e;
    e = (d + temp1) | 0;
    d = c;
    c = b;
    b = a;
    a = (temp1 + temp2) | 0;
  }

  state[0] = (state[0] + a) >>> 0;
  state[1] = (state[1] + b) >>> 0;
  state[2] = (state[2] + c) >>> 0;
  state[3] = (state[3] + d) >>> 0;
  state[4] = (state[4] + e) >>> 0;
  state[5] = (state[5] + f) >>> 0;
  state[6] = (state[6] + g) >>> 0;
  state[7] = (state[7] + h) >>> 0;
}

/**
 * Incremental FIPS 180-4 SHA-256 hasher so multi-GB files can be hashed
 * chunk-by-chunk without exceeding browser or Web Crypto buffer limits.
 */
export class StreamingSha256 {
  private readonly state = new Uint32Array(INITIAL_STATE);
  private readonly block = new Uint8Array(64);
  private readonly w = new Int32Array(64);
  private offset = 0;
  private totalBytes = 0;

  update(chunk: Uint8Array): void {
    if (chunk.length === 0) return;
    this.totalBytes += chunk.length;

    let pos = 0;
    if (this.offset > 0) {
      const take = Math.min(64 - this.offset, chunk.length);
      this.block.set(chunk.subarray(0, take), this.offset);
      this.offset += take;
      pos += take;
      if (this.offset === 64) {
        compressBlock(this.state, this.block, this.w);
        this.offset = 0;
      }
    }

    while (pos + 64 <= chunk.length) {
      compressBlock(this.state, chunk.subarray(pos, pos + 64), this.w);
      pos += 64;
    }

    if (pos < chunk.length) {
      this.block.set(chunk.subarray(pos), 0);
      this.offset = chunk.length - pos;
    }
  }

  digestHex(): string {
    const stateCopy = new Uint32Array(this.state);
    const blockCopy = new Uint8Array(this.block);
    const wCopy = new Int32Array(64);
    let offset = this.offset;

    blockCopy[offset++] = 0x80;
    if (offset > 56) {
      blockCopy.fill(0, offset, 64);
      compressBlock(stateCopy, blockCopy, wCopy);
      offset = 0;
    }
    blockCopy.fill(0, offset, 56);

    const bitLenHi = Math.floor(this.totalBytes / 0x20000000) >>> 0;
    const bitLenLo = (this.totalBytes << 3) >>> 0;
    const view = new DataView(blockCopy.buffer);
    view.setUint32(56, bitLenHi, false);
    view.setUint32(60, bitLenLo, false);

    compressBlock(stateCopy, blockCopy, wCopy);

    let hex = "";
    for (let i = 0; i < 8; i++) {
      hex += (stateCopy[i] >>> 0).toString(16).padStart(8, "0");
    }
    return hex;
  }
}
