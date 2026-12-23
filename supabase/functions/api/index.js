import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import { API, SH, newCtx_, setCtx_, setupSystem_, errMsg_ } from "./core.js";
import { makeCaptcha } from "./captcha.js";

var BUCKET = "uploads";
var SB = createClient(Deno.env.get("SUPABASE_URL"), Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false, autoRefreshToken: false } });
var STORE = SB.storage;

function b64Bytes_(s) {
  var bin = atob(String(s).replace(/^data:[^,]*,/, ""));
  var out = new Uint8Array(bin.length);
  for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
async function doUploads_(ctx) {
  for (var i = 0; i < ctx.uploads.length; i++) {
    var u = ctx.uploads[i];
    var r = await STORE.from(BUCKET).upload(u.path, b64Bytes_(u.data), { contentType: u.type, upsert: false });
    if (r.error) throw new Error("อัปโหลดไฟล์ไม่สำเร็จ: " + r.error.message);
  }
}
async function dropUploads_(ctx) {
  if (!ctx.uploads.length) return;
  try { await STORE.from(BUCKET).remove(ctx.uploads.map(function (u) { return u.path; })); } catch (err) {}
}
async function afterCommit_(ctx) {
  if (ctx.removes.length) { try { await STORE.from(BUCKET).remove(ctx.removes); } catch (err) {} }
  for (var i = 0; i < ctx.tg.length; i++) {
    var j = ctx.tg[i];
    for (var k = 0; k < j.ids.length; k++) {
      var msg = "";
      try {
        var res = await fetch("https://api.telegram.org/bot" + j.token + "/sendMessage", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id: j.ids[k], text: j.text, parse_mode: "HTML", disable_web_page_preview: true }) });
        var body = {};
        try { body = await res.json(); } catch (err) {}
        if (!body.ok) msg = "Telegram (" + j.ids[k] + "): " + (body.description || ("HTTP " + res.status));
      } catch (err) { msg = "Telegram (" + j.ids[k] + "): " + errMsg_(err); }
      if (msg) { ctx.tgErrors.push(msg); if (j.st) { j.st.sent = false; j.st.error = msg; } }
    }
  }
}

async function runOnce_(fn, args) {
  var ld = await SB.rpc("api_load");
  if (ld.error) throw new Error("โหลดข้อมูลไม่สำเร็จ: " + ld.error.message);
  var ctx = newCtx_();
  (ld.data.rows || []).forEach(function (r) { if (!ctx.data[r.sheet]) ctx.data[r.sheet] = []; ctx.data[r.sheet].push({ rid: r.rid, data: r.data }); });
  var result;
  setCtx_(ctx);
  try {
    if (fn === "initialSetup") {
      if ((ctx.data[SH.USERS] || []).length) result = { ok: false, message: "ระบบตั้งค่าไว้แล้ว" };
      else result = setupSystem_(args[0], args[1]);
    } else {
      result = API[fn].apply(null, args);
    }
  } finally {
    setCtx_(null);
  }
  if (ctx.ops.length) {
    await doUploads_(ctx);
    var ap = await SB.rpc("api_apply", { p_version: ld.data.version, p_ops: ctx.ops });
    if (ap.error) {
      await dropUploads_(ctx);
      if (/CONFLICT/.test(ap.error.message || "")) return { conflict: true };
      throw new Error("บันทึกข้อมูลไม่สำเร็จ: " + ap.error.message);
    }
  }
  return { ctx: ctx, out: result };
}

var CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
function reply_(o, status) { return new Response(JSON.stringify(o), { status: status || 200, headers: Object.assign({ "Content-Type": "application/json; charset=utf-8" }, CORS) }); }

Deno.serve(async function (req) {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return reply_({ ok: false, message: "Method not allowed" }, 405);
  var body;
  try { body = await req.json(); } catch (err) { return reply_({ ok: false, message: "คำขอไม่ถูกต้อง" }, 400); }
  var fn = body && body.fn, args = Array.isArray(body && body.args) ? body.args : [];
  if (fn === "getCaptcha") return reply_({ ok: true, data: makeCaptcha() });
  if (!fn || !Object.prototype.hasOwnProperty.call(API, fn)) return reply_({ ok: false, message: "ไม่พบฟังก์ชัน " + fn }, 400);
  try {
    var r = null;
    for (var attempt = 0; attempt < 5; attempt++) {
      r = await runOnce_(fn, args);
      if (!r.conflict) break;
      await new Promise(function (res) { setTimeout(res, 80 + Math.floor(Math.random() * 200)); });
    }
    if (!r || r.conflict) return reply_({ ok: false, message: "ระบบมีผู้ใช้งานพร้อมกันจำนวนมาก กรุณาลองใหม่อีกครั้ง" });
    await afterCommit_(r.ctx);
    var out = r.out;
    if (fn === "testTelegram" && out && out.ok && r.ctx.tgErrors.length) out = { ok: false, message: r.ctx.tgErrors[0] };
    return reply_(out);
  } catch (err) {
    setCtx_(null);
    console.error(fn, err);
    return reply_({ ok: false, message: errMsg_(err) });
  }
});
