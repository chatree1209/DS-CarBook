import { createHash } from "node:crypto";
import { buildPublicConfig } from "./cfg.js";
import { openCaptcha } from "./captcha.js";

var SB_URL = Deno.env.get("SUPABASE_URL");
var BUCKET = "uploads";
var PUBLIC_PREFIX = SB_URL + "/storage/v1/object/public/" + BUCKET + "/";
var CTX = null;
function setCtx_(c) { CTX = c; }

function newCtx_() { return { data: {}, ops: [], uploads: [], removes: [], tg: [], tgErrors: [] }; }
function clone_(o) { return JSON.parse(JSON.stringify(o)); }
function uid_() { return crypto.randomUUID(); }
function bkk_() { return new Date(Date.now() + 7 * 3600000); }
function p2_(n) { return (n < 10 ? "0" : "") + n; }
function now_() { var d = bkk_(); return p2_(d.getUTCDate()) + "/" + p2_(d.getUTCMonth() + 1) + "/" + d.getUTCFullYear() + " " + p2_(d.getUTCHours()) + ":" + p2_(d.getUTCMinutes()); }
function bkkYear_() { return bkk_().getUTCFullYear(); }
function sheetRows_(name) { if (!CTX.data[name]) CTX.data[name] = []; return CTX.data[name]; }
function readAll_(name) { return sheetRows_(name).map(function (x) { var o = clone_(x.data); o._row = x.rid; return o; }); }
function insert_(name, o) { var rid = uid_(); var d = strip_(o); sheetRows_(name).push({ rid: rid, data: d }); CTX.ops.push({ t: "ins", sheet: name, rows: [{ rid: rid, data: clone_(d) }] }); }
function update_(name, o) {
  var d = strip_(o);
  sheetRows_(name).forEach(function (x) { if (x.rid === o._row) x.data = d; });
  CTX.ops.push({ t: "upd", rid: o._row, data: clone_(d) });
}
function remove_(name, o) { CTX.data[name] = sheetRows_(name).filter(function (x) { return x.rid !== o._row; }); CTX.ops.push({ t: "del", rid: o._row }); }
function rewrite_(name, list) {
  var rows = list.map(function (o) { return { rid: uid_(), data: strip_(o) }; });
  CTX.data[name] = rows;
  CTX.ops.push({ t: "rw", sheet: name, rows: clone_(rows) });
}
function withLock_(fn) { return fn(); }
function hash_(salt, pw) { return createHash("sha256").update(String(salt) + "::" + String(pw), "utf8").digest("hex"); }
function cleanupSessions_() {
  var now = Date.now();
  readAll_(SH.SESSIONS).forEach(function (s) { if (Number(s.expiresAt) < now) remove_(SH.SESSIONS, s); });
}
function verifyCaptcha_(token, answer) {
  var ans = String(answer || "").trim().toUpperCase();
  if (!ans) throw new Error("กรุณากรอกรหัสยืนยัน");
  var c = openCaptcha(token);
  if (!c) throw new Error("กรุณารีเฟรชหน้าเว็บ แล้วเข้าสู่ระบบอีกครั้ง");
  var now = Date.now();
  if (c.exp < now) throw new Error("รหัสยืนยันหมดอายุ กรุณากรอกรหัสใหม่");
  var used = readAll_("Captcha");
  if (used.some(function (x) { return x.id === c.id; })) throw new Error("รหัสยืนยันนี้ถูกใช้ไปแล้ว กรุณากรอกรหัสใหม่");
  used.forEach(function (x) { if (Number(x.expiresAt) < now) remove_("Captcha", x); });
  insert_("Captcha", { id: c.id, expiresAt: String(c.exp) });
  if (!c.match(ans)) throw new Error("รหัสยืนยันไม่ถูกต้อง กรุณากรอกรหัสใหม่");
}
function uploadImage_(file, oldUrl, prefix) {
  if (!file || !file.data) return oldUrl || "";
  if (!/^image\//.test(file.mimeType || "")) throw new Error("อนุญาตเฉพาะไฟล์รูปภาพ");
  var ext = (String(file.mimeType).split("/")[1] || "png").replace(/[^a-z0-9]/gi, "").toLowerCase() || "png";
  if (ext === "jpeg") ext = "jpg";
  if (ext === "svgxml") ext = "svg";
  var path = (prefix || "img") + "/" + Date.now() + "_" + uid_().slice(0, 8) + "." + (prefix ? "png" : ext);
  CTX.uploads.push({ path: path, data: file.data, type: prefix ? "image/png" : file.mimeType });
  if (oldUrl) deleteDriveFile_(oldUrl);
  return PUBLIC_PREFIX + path;
}
function deleteDriveFile_(url) {
  url = String(url || "");
  if (url.indexOf(PUBLIC_PREFIX) === 0) CTX.removes.push(decodeURIComponent(url.substring(PUBLIC_PREFIX.length)));
}
function sendTelegram_(token, chatIds, text, st) {
  token = String(token || "").trim();
  var ids = String(chatIds || "").split(",").map(function (x) { return x.trim(); }).filter(function (x) { return x; });
  if (!token || !ids.length) throw new Error("ยังไม่ได้ตั้งค่า Bot Token หรือ Chat ID");
  CTX.tg.push({ token: token, ids: ids, text: text, st: st || null });
}
function tgSend_(chatKey, text) {
  var c = getConfigMap_();
  if (c.telegramEnabled !== "true") return { sent: false, skipped: true };
  var chat = chatKey === "driver" ? (c.telegramDriverChatId || c.telegramChatId) : c.telegramStaffChatId;
  if (!String(chat || "").trim()) return { sent: false, skipped: true };
  var st = { sent: true };
  try { sendTelegram_(c.telegramToken, chat, text, st); } catch (err) { return { sent: false, error: errMsg_(err) }; }
  return st;
}

function setupSystem_(username, pw) {
  username = String(username || "").trim().toLowerCase();
  pw = String(pw || "");
  if (!username || pw.length < 6) return fail_("กรุณาระบุชื่อผู้ใช้ และรหัสผ่านอย่างน้อย 6 ตัวอักษร");
  var cfgNow = getConfigMap_();
  Object.keys(CONFIG_DEFAULTS).forEach(function (k) { if (!cfgNow.hasOwnProperty(k)) insert_(SH.CONFIG, { key: k, value: CONFIG_DEFAULTS[k] }); });
  var o = { id: uid_(), username: username, prefix: "", firstName: "ผู้ดูแล", lastName: "ระบบ", position: "ผู้ดูแลระบบ", phone: "", role: "admin", perms: "", image: "", signatureUrl: "", active: "true", createdAt: now_(), updatedAt: now_() };
  o.passwordHash = hash_(o.id, pw);
  insert_(SH.USERS, o);
  return ok_("ตั้งค่าระบบเรียบร้อย");
}
function publicConfig_(isAdmin) {
  var signers = { head: "", deputy: "", director: "" };
  readAll_(SH.USERS).forEach(function (u) {
    if (u.active === "true" && signers.hasOwnProperty(u.role) && !signers[u.role]) signers[u.role] = fullName_(u);
  });
  return buildPublicConfig(getConfigMap_(), signers, isAdmin);
}
