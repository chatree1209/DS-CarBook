import crypto from "node:crypto";
import zlib from "node:zlib";
import { Buffer } from "node:buffer";

const CAPTCHA_MS = 5 * 60 * 1000;
const CAPTCHA_LEN = 4;
const CAPTCHA_GLYPHS = {
  "2": [[0, 1.5, 0.6, 0.4, 2, 0, 3.4, 0.4, 4, 1.6, 3.4, 2.9, 0, 6, 4, 6]],
  "3": [[0, 0.8, 1.2, 0, 2.8, 0, 4, 1, 3.6, 2.3, 1.8, 2.9, 3.6, 3.4, 4, 4.8, 3, 6, 1.2, 6, 0, 5.2]],
  "4": [[3, 6, 3, 0, 0, 4.2, 4, 4.2]],
  "5": [[3.8, 0, 0.5, 0, 0.3, 2.6, 2, 2.2, 3.6, 2.8, 4, 4.2, 3.3, 5.6, 1.8, 6, 0, 5.3]],
  "6": [[3.6, 0.5, 2.2, 0, 0.8, 0.8, 0, 3, 0.1, 4.6, 1, 5.9, 2.6, 6, 3.9, 5, 3.8, 3.5, 2.6, 2.6, 1, 2.9, 0.1, 4.2]],
  "7": [[0, 0, 4, 0, 1.5, 6]],
  "8": [[2, 2.8, 0.5, 2.1, 0.4, 0.8, 2, 0, 3.6, 0.8, 3.5, 2.1, 2, 2.8, 0.2, 3.8, 0.1, 5.2, 2, 6, 3.9, 5.2, 3.8, 3.8, 2, 2.8]],
  "9": [[0.4, 5.5, 1.8, 6, 3.2, 5.2, 4, 3, 3.9, 1.4, 3, 0.1, 1.4, 0, 0.1, 1, 0.2, 2.5, 1.4, 3.4, 3, 3.1, 3.9, 1.8]],
  A: [[0, 6, 2, 0, 4, 6], [0.7, 4, 3.3, 4]],
  C: [[4, 1, 2.8, 0, 1.2, 0, 0, 1.4, 0, 4.6, 1.2, 6, 2.8, 6, 4, 5]],
  E: [[4, 0, 0, 0, 0, 6, 4, 6], [0, 3, 3.2, 3]],
  F: [[4, 0, 0, 0, 0, 6], [0, 3, 3.2, 3]],
  H: [[0, 0, 0, 6], [4, 0, 4, 6], [0, 3, 4, 3]],
  J: [[1.4, 0, 4, 0], [3, 0, 3, 4.8, 2.2, 6, 0.8, 6, 0, 4.8]],
  K: [[0, 0, 0, 6], [4, 0, 0, 3.5], [1.4, 2.4, 4, 6]],
  L: [[0, 0, 0, 6, 4, 6]],
  M: [[0, 6, 0, 0, 2, 3.4, 4, 0, 4, 6]],
  N: [[0, 6, 0, 0, 4, 6, 4, 0]],
  P: [[0, 6, 0, 0, 2.8, 0, 4, 0.9, 4, 2.3, 2.8, 3.2, 0, 3.2]],
  R: [[0, 6, 0, 0, 2.8, 0, 4, 0.9, 4, 2.3, 2.8, 3.2, 0, 3.2], [2, 3.2, 4, 6]],
  T: [[0, 0, 4, 0], [2, 0, 2, 6]],
  U: [[0, 0, 0, 4.6, 1.2, 6, 2.8, 6, 4, 4.6, 4, 0]],
  X: [[0, 0, 4, 6], [4, 0, 0, 6]],
  Y: [[0, 0, 2, 3, 4, 0], [2, 3, 2, 6]]
};

function sign(text) {
  const key = crypto.createHmac("sha256", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")).update("carbook-captcha").digest();
  return crypto.createHmac("sha256", key).update(text).digest("hex");
}

function same(a, b) {
  return crypto.timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
}

function rnd(min, max) {
  return min + (max - min) * (crypto.randomInt(0, 1000001) / 1000000);
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const len = Buffer.alloc(4);
  const crc = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function captchaImage(answer) {
  const w = 232;
  const h = 84;
  const row = w * 3 + 1;
  const px = Buffer.alloc(row * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * row + 1 + x * 3;
      px[i] = 255;
      px[i + 1] = 247;
      px[i + 2] = 237;
    }
  }
  const line = function (x0, y0, x1, y1, r, color, alpha) {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len2 = dx * dx + dy * dy || 1;
    const minX = Math.max(0, Math.floor(Math.min(x0, x1) - r - 1));
    const maxX = Math.min(w - 1, Math.ceil(Math.max(x0, x1) + r + 1));
    const minY = Math.max(0, Math.floor(Math.min(y0, y1) - r - 1));
    const maxY = Math.min(h - 1, Math.ceil(Math.max(y0, y1) + r + 1));
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const t = Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / len2));
        const d = Math.hypot(x - x0 - t * dx, y - y0 - t * dy);
        const a = Math.max(0, Math.min(1, r + 0.5 - d)) * alpha;
        if (!a) continue;
        const i = y * row + 1 + x * 3;
        for (let k = 0; k < 3; k++) px[i + k] = Math.round(px[i + k] * (1 - a) + color[k] * a);
      }
    }
  };
  const inks = [[31, 41, 51], [154, 52, 18], [50, 63, 75], [80, 40, 20]];
  const soft = [[251, 146, 60], [180, 188, 198], [253, 186, 116]];
  for (let i = 0; i < 60; i++) {
    const x = rnd(0, w);
    const y = rnd(0, h);
    line(x, y, x + 0.5, y, rnd(0.6, 1.4), soft[crypto.randomInt(0, soft.length)], 0.8);
  }
  for (let i = 0; i < 5; i++) line(0, rnd(0, h), w, rnd(0, h), rnd(0.6, 1.1), soft[crypto.randomInt(0, soft.length)], 0.9);
  answer.split("").forEach(function (ch, n) {
    const sx = rnd(6.4, 7.6);
    const sy = rnd(7, 8.4);
    const rot = rnd(-0.26, 0.26);
    const cx = 34 + n * 54 + rnd(-4, 4);
    const cy = h / 2 + rnd(-6, 6);
    const thick = rnd(2.1, 2.9);
    const ink = inks[crypto.randomInt(0, inks.length)];
    CAPTCHA_GLYPHS[ch].forEach(function (path) {
      const pts = [];
      for (let i = 0; i < path.length; i += 2) {
        const gx = (path[i] - 2) * sx + rnd(-0.9, 0.9);
        const gy = (path[i + 1] - 3) * sy + rnd(-0.9, 0.9);
        pts.push([cx + gx * Math.cos(rot) - gy * Math.sin(rot), cy + gx * Math.sin(rot) + gy * Math.cos(rot)]);
      }
      for (let i = 1; i < pts.length; i++) line(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1], thick, ink, 1);
    });
  });
  for (let i = 0; i < 2; i++) line(0, rnd(15, h - 15), w, rnd(15, h - 15), 0.8, inks[crypto.randomInt(0, inks.length)], 0.6);
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head[8] = 8;
  head[9] = 2;
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const png = Buffer.concat([sig, pngChunk("IHDR", head), pngChunk("IDAT", zlib.deflateSync(px)), pngChunk("IEND", Buffer.alloc(0))]);
  return "data:image/png;base64," + png.toString("base64");
}

export function makeCaptcha() {
  const chars = Object.keys(CAPTCHA_GLYPHS);
  let answer = "";
  for (let i = 0; i < CAPTCHA_LEN; i++) answer += chars[crypto.randomInt(0, chars.length)];
  const base = crypto.randomBytes(16).toString("hex") + "." + (Date.now() + CAPTCHA_MS);
  return { token: base + "." + sign(base) + "." + sign(base + "." + answer), image: captchaImage(answer) };
}

export function openCaptcha(token) {
  const m = String(token || "").match(/^([a-f0-9]{32})\.(\d{13})\.([a-f0-9]{64})\.([a-f0-9]{64})$/);
  if (!m || !same(sign(m[1] + "." + m[2]), m[3])) return null;
  return { id: m[1], exp: Number(m[2]), match: function (answer) { return same(sign(m[1] + "." + m[2] + "." + answer), m[4]); } };
}
