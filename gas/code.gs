var SH = { CONFIG: "Config", USERS: "Users", SESSIONS: "Sessions", VEHICLES: "Vehicles", DRIVERS: "Drivers", REQUESTS: "Requests" };
var TZ = "Asia/Bangkok";
var ACTIVE_STATUS = ["pending_head", "pending_deputy", "pending_director", "approved"];
var ROLE_NAMES = { admin: "ผู้ดูแลระบบ", user: "ผู้ขอใช้รถ", staff: "เจ้าหน้าที่งานยานพาหนะ", head: "หัวหน้างานยานพาหนะ", deputy: "รองผู้อำนวยการกลุ่มบริหารทั่วไป", director: "ผู้อำนวยการ" };
var RES = {
  vehicles: { sheet: "Vehicles", fields: ["plate", "name", "type", "seats", "color", "startDate", "endDate", "note"], required: ["plate", "startDate"], ref: "vehicleId", label: "รถ" },
  drivers: { sheet: "Drivers", fields: ["prefix", "firstName", "lastName", "phone", "license", "startDate", "endDate", "note"], required: ["firstName", "lastName", "startDate"], ref: "driverId", label: "พนักงานขับรถ" }
};
var FLOW = {
  head: { from: "pending_head", actions: { forward: "pending_deputy" } },
  deputy: { from: "pending_deputy", actions: { forward: "pending_director", revise: "pending_staff", reject: "returned" } },
  director: { from: "pending_director", actions: { approve: "approved", revise: "pending_staff", reject: "returned" } }
};
var ACTION_LABEL = { forward: "เสนอต่อ", reject: "ตีกลับ", approve: "อนุญาต", revise: "ส่งกลับงานยานพาหนะให้แก้ไขการจัดรถ" };
var CONFIG_DEFAULTS = {
  systemName: "ระบบขออนุญาตใช้รถโรงเรียน",
  schoolName: "โรงเรียนตัวอย่างวิทยา",
  orgUnit: "โรงเรียนตัวอย่างวิทยา อำเภอเมือง จังหวัดตัวอย่าง",
  sessionHours: "12",
  logoUrl: "",
  garudaUrl: "",
  folderId: "",
  telegramEnabled: "false",
  telegramToken: "",
  telegramChatId: "",
  telegramStaffChatId: "",
  telegramDriverChatId: ""
};
var SIGN_FIELDS = ["signUrl", "headSign", "deputySign", "directorSign"];
var PERMS = ["vehicles", "drivers"];
function cleanPerms_(v) {
  var list = String(v || "").split(",").map(function (x) { return x.trim(); }).filter(function (x) { return PERMS.indexOf(x) > -1; });
  return list.filter(function (x, i) { return list.indexOf(x) === i; }).join(",");
}
function canManage_(u, type) {
  return u.role === "admin" || String(u.perms || "").split(",").indexOf(type) > -1;
}

function doGet(e) {
  var title = "ระบบขออนุญาตใช้รถโรงเรียน";
  try { var c = getConfigMap_(); if (c.systemName) title = c.systemName; } catch (err) {}
  return HtmlService.createHtmlOutputFromFile("index")
    .setTitle(title)
    .addMetaTag("viewport", "width=device-width, initial-scale=1")
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function ss_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error("ไม่พบ Google Sheet กรุณาสร้าง Apps Script จากเมนู ส่วนขยาย > Apps Script ของไฟล์ Sheet");
  return ss;
}
function sh_(name) {
  var sh = ss_().getSheetByName(name);
  if (!sh) throw new Error("ไม่พบชีต " + name + " กรุณารันฟังก์ชัน initialSetup ก่อนใช้งาน");
  return sh;
}
function uid_() { return Utilities.getUuid(); }
function now_() { return Utilities.formatDate(new Date(), TZ, "dd/MM/yyyy HH:mm"); }
function ok_(data) { return { ok: true, data: data }; }
function fail_(msg) { return { ok: false, message: msg }; }
function errMsg_(err) { return err && err.message ? err.message : String(err); }

function readAll_(name) {
  var sh = sh_(name);
  var last = sh.getLastRow();
  if (last < 2) return [];
  var vals = sh.getRange(2, 1, last - 1, 1).getDisplayValues();
  var out = [];
  for (var i = 0; i < vals.length; i++) {
    var s = vals[i][0];
    if (!s) continue;
    try { var o = JSON.parse(s); o._row = i + 2; out.push(o); } catch (err) {}
  }
  return out;
}
function strip_(o) { var c = {}; for (var k in o) { if (k !== "_row") c[k] = o[k]; } return c; }
function cell_(o) { return "'" + JSON.stringify(strip_(o)); }
function insert_(name, o) { sh_(name).appendRow([cell_(o)]); }
function update_(name, o) { sh_(name).getRange(o._row, 1).setValue(cell_(o)); }
function remove_(name, o) { sh_(name).deleteRow(o._row); }
function rewrite_(name, list) {
  var sh = sh_(name);
  var last = sh.getLastRow();
  if (last > 1) sh.getRange(2, 1, last - 1, 1).clearContent();
  if (list.length) sh.getRange(2, 1, list.length, 1).setValues(list.map(function (o) { return [cell_(o)]; }));
}
function findBy_(list, key, val) {
  for (var i = 0; i < list.length; i++) { if (String(list[i][key]) === String(val)) return list[i]; }
  return null;
}
function withLock_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try { return fn(); } finally { lock.releaseLock(); }
}

function hash_(salt, pw) {
  var raw = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(salt) + "::" + String(pw), Utilities.Charset.UTF_8);
  return raw.map(function (b) { var v = (b < 0 ? b + 256 : b).toString(16); return v.length === 1 ? "0" + v : v; }).join("");
}
function fullName_(u) { return ((u.prefix || "") + (u.firstName || "") + " " + (u.lastName || "")).trim(); }
function pubUser_(u) { var c = strip_(u); delete c.passwordHash; return c; }

function getConfigMap_() {
  var m = {};
  readAll_(SH.CONFIG).forEach(function (r) { m[r.key] = r.value; });
  return m;
}
function setConfig_(key, value) {
  var r = findBy_(readAll_(SH.CONFIG), "key", key);
  if (r) { r.value = value; update_(SH.CONFIG, r); } else insert_(SH.CONFIG, { key: key, value: value });
}
function publicConfig_(isAdmin) {
  var c = getConfigMap_();
  var signers = { head: "", deputy: "", director: "" };
  readAll_(SH.USERS).forEach(function (u) {
    if (u.active === "true" && signers.hasOwnProperty(u.role) && !signers[u.role]) signers[u.role] = fullName_(u);
  });
  return {
    systemName: c.systemName || "ระบบขออนุญาตใช้รถโรงเรียน",
    schoolName: c.schoolName || "",
    orgUnit: c.orgUnit || "",
    sessionHours: c.sessionHours || "12",
    logoUrl: c.logoUrl || "",
    garudaUrl: c.garudaUrl || "",
    signers: signers,
    telegramEnabled: c.telegramEnabled === "true" ? "true" : "false",
    telegramToken: isAdmin ? (c.telegramToken || "") : "",
    telegramStaffChatId: isAdmin ? (c.telegramStaffChatId || "") : "",
    telegramDriverChatId: isAdmin ? (c.telegramDriverChatId || c.telegramChatId || "") : ""
  };
}

function parseD_(s) {
  if (!s) return null;
  var p = String(s).trim().split("/");
  if (p.length !== 3) return null;
  var d = Number(p[0]), m = Number(p[1]), y = Number(p[2]);
  if (!d || !m || !y) return null;
  if (y > 2400) y -= 543;
  var dt = new Date(y, m - 1, d);
  if (dt.getMonth() !== m - 1) return null;
  return dt;
}
function ts_(d, t) {
  var dt = parseD_(d);
  if (!dt) return 0;
  var p = String(t || "00:00").split(":");
  dt.setHours(Number(p[0]) || 0, Number(p[1]) || 0, 0, 0);
  return dt.getTime();
}
function activeIn_(item, s, e) {
  var a = parseD_(item.startDate);
  if (!a) return false;
  var b = item.endDate ? parseD_(item.endDate) : null;
  return a.getTime() <= s && (!b || b.getTime() + 86399999 >= e);
}
function validRange_(sd, ed) {
  if (!parseD_(sd)) throw new Error("รูปแบบวันที่เริ่มต้นไม่ถูกต้อง");
  if (ed) {
    if (!parseD_(ed)) throw new Error("รูปแบบวันที่สิ้นสุดไม่ถูกต้อง");
    if (parseD_(ed).getTime() < parseD_(sd).getTime()) throw new Error("วันที่สิ้นสุดต้องไม่น้อยกว่าวันที่เริ่มต้น");
  }
}
function assertFree_(field, resId, req, requests, item, label) {
  var s = ts_(req.startDate, req.startTime), e = ts_(req.endDate, req.endTime);
  if (!item) throw new Error("ไม่พบข้อมูล" + label);
  if (!activeIn_(item, s, e)) throw new Error(label + "นี้ไม่อยู่ในระบบในช่วงวันที่ขอใช้");
  requests.forEach(function (x) {
    if (x.id === req.id || x[field] !== resId || ACTIVE_STATUS.indexOf(x.status) === -1) return;
    var xs = ts_(x.startDate, x.startTime), xe = ts_(x.endDate, x.endTime);
    if (s < xe && xs < e) throw new Error(label + "นี้ไม่ว่าง ติดคำขอเลขที่ " + x.reqNo);
  });
}

function createSession_(userId) {
  var hours = Number(getConfigMap_().sessionHours) || 12;
  var token = uid_() + uid_().replace(/-/g, "");
  insert_(SH.SESSIONS, { token: token, userId: userId, createdAt: now_(), expiresAt: String(Date.now() + hours * 3600000) });
  return token;
}
function sessionUser_(token) {
  if (!token) return null;
  var s = findBy_(readAll_(SH.SESSIONS), "token", token);
  if (!s) return null;
  if (Number(s.expiresAt) < Date.now()) { remove_(SH.SESSIONS, s); return null; }
  var u = findBy_(readAll_(SH.USERS), "id", s.userId);
  if (!u || u.active !== "true") return null;
  return u;
}
function touchSession_(token) {
  var s = findBy_(readAll_(SH.SESSIONS), "token", token);
  if (!s) return;
  var hours = Number(getConfigMap_().sessionHours) || 12;
  s.expiresAt = String(Date.now() + hours * 3600000);
  update_(SH.SESSIONS, s);
}
function cleanupSessions_() {
  var sh = sh_(SH.SESSIONS);
  var list = readAll_(SH.SESSIONS);
  var now = Date.now();
  for (var i = list.length - 1; i >= 0; i--) { if (Number(list[i].expiresAt) < now) sh.deleteRow(list[i]._row); }
}

function api_(token, roles, fn) {
  try {
    var user = sessionUser_(token);
    if (!user) return { ok: false, auth: false, message: "เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่" };
    if (roles && roles.indexOf(user.role) === -1) return fail_("คุณไม่มีสิทธิ์ดำเนินการนี้");
    return fn(user);
  } catch (err) { return fail_(errMsg_(err)); }
}

function appData_(u) {
  return {
    user: pubUser_(u),
    config: publicConfig_(u.role === "admin"),
    vehicles: readAll_(SH.VEHICLES).map(strip_),
    drivers: readAll_(SH.DRIVERS).map(strip_),
    requests: readAll_(SH.REQUESTS).map(strip_),
    users: u.role === "admin" ? readAll_(SH.USERS).map(pubUser_) : []
  };
}

function login(username, password, captchaToken, captchaAnswer) {
  try {
    verifyCaptcha_(captchaToken, captchaAnswer);
    var uname = String(username || "").trim().toLowerCase();
    var u = null;
    readAll_(SH.USERS).forEach(function (x) { if (String(x.username).toLowerCase() === uname) u = x; });
    if (!u || u.passwordHash !== hash_(u.id, String(password || ""))) return fail_("ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง");
    if (u.active !== "true") return fail_("บัญชีผู้ใช้นี้ถูกระงับการใช้งาน");
    var token = withLock_(function () { cleanupSessions_(); return createSession_(u.id); });
    var d = appData_(u);
    d.token = token;
    return ok_(d);
  } catch (err) { return fail_(errMsg_(err)); }
}

function checkSession(token) {
  try {
    var u = sessionUser_(token);
    if (!u) return ok_({ session: false, config: publicConfig_(false) });
    touchSession_(token);
    var d = appData_(u);
    d.session = true;
    return ok_(d);
  } catch (err) { return fail_(errMsg_(err)); }
}

function logout(token) {
  try {
    withLock_(function () { var s = findBy_(readAll_(SH.SESSIONS), "token", token); if (s) remove_(SH.SESSIONS, s); });
    return ok_(true);
  } catch (err) { return fail_(errMsg_(err)); }
}

function getAppData(token) {
  return api_(token, null, function (u) { return ok_(appData_(u)); });
}

function hist_(r, u, action, note) {
  r.history = r.history || [];
  r.history.push({ at: now_(), by: fullName_(u), role: u.role, action: action, note: note || "" });
}
function stage_(r, level, u, action, note) {
  r[level + "Name"] = fullName_(u);
  r[level + "At"] = now_();
  r[level + "Note"] = note || "";
  r[level + "Result"] = action;
  hist_(r, u, action, note);
}
function clearStages_(r) {
  ["staff", "head", "deputy", "director"].forEach(function (l) { delete r[l + "Name"]; delete r[l + "At"]; delete r[l + "Note"]; delete r[l + "Result"]; delete r[l + "Sign"]; });
}
function clearAssign_(r) {
  r.vehicleId = ""; r.driverId = "";
  r.outProvince = "false"; r.outProvinceDays = "0";
  r.overnight = "false"; r.overnightNights = "0";
  ["staff", "head", "deputy", "director"].forEach(function (l) { delete r[l + "Name"]; delete r[l + "At"]; delete r[l + "Note"]; delete r[l + "Result"]; delete r[l + "Sign"]; });
  r.returnReason = ""; r.returnedBy = "";
  r.reviseNote = ""; r.reviseBy = "";
}
function nextReqNo_(list) {
  var y = Number(Utilities.formatDate(new Date(), TZ, "yyyy")) + 543;
  var prefix = "VR" + y + "-";
  var max = 0;
  list.forEach(function (r) { if (String(r.reqNo).indexOf(prefix) === 0) { var n = Number(String(r.reqNo).substring(prefix.length)); if (n > max) max = n; } });
  var s = String(max + 1);
  while (s.length < 4) s = "0" + s;
  return prefix + s;
}

var REQ_FIELDS = ["prefix", "firstName", "lastName", "position", "destination", "purpose", "startDate", "startTime", "endDate", "endTime", "tripType"];
function validateRequest_(d) {
  REQ_FIELDS.forEach(function (k) { if (!d[k] || !String(d[k]).trim()) throw new Error("กรุณากรอกข้อมูลให้ครบถ้วน"); });
  if (!parseD_(d.startDate) || !parseD_(d.endDate)) throw new Error("รูปแบบวันที่ไม่ถูกต้อง");
  if (d.tripType === "pickup_later" && !d.pickupTime) throw new Error("กรุณาระบุเวลารับกลับ");
  if (ts_(d.endDate, d.endTime) <= ts_(d.startDate, d.startTime)) throw new Error("วันเวลาสิ้นสุดต้องมากกว่าวันเวลาเริ่มต้น");
}
function fillRequest_(r, d) {
  REQ_FIELDS.forEach(function (k) { r[k] = String(d[k]).trim(); });
  r.teachers = String(Math.max(0, Number(d.teachers) || 0));
  r.students = String(Math.max(0, Number(d.students) || 0));
  r.pickupTime = d.tripType === "pickup_later" ? String(d.pickupTime) : "";
  r.contactPhone = String(d.contactPhone || "").trim();
}

function saveRequest(token, d, sign) {
  return api_(token, null, function (u) {
    return withLock_(function () {
      validateRequest_(d);
      var list = readAll_(SH.REQUESTS);
      var r;
      if (d.id) {
        r = findBy_(list, "id", d.id);
        if (!r) throw new Error("ไม่พบคำขอ");
        if (r.userId !== u.id && u.role !== "admin") throw new Error("คุณไม่มีสิทธิ์แก้ไขคำขอนี้");
        if (["pending_staff", "returned"].indexOf(r.status) === -1) throw new Error("คำขอนี้อยู่ระหว่างการพิจารณา ไม่สามารถแก้ไขได้");
      } else {
        r = { id: uid_(), reqNo: nextReqNo_(list), userId: u.id, createdAt: now_(), history: [] };
        clearAssign_(r);
      }
      var oldUrls = [];
      var newSign = "";
      if (sign && sign.data) {
        newSign = uploadImage_(sign, "", "sign");
        if (r.signUrl) oldUrls.push(r.signUrl);
      } else {
        newSign = r.signUrl || u.signatureUrl || "";
      }
      if (!newSign) throw new Error("กรุณาลงลายมือชื่อผู้ขออนุญาต");
      r.signUrl = newSign;
      fillRequest_(r, d);
      if (d.id) {
        var wasReturned = r.status === "returned";
        if (wasReturned) clearAssign_(r);
        r.status = "pending_staff";
        r.updatedAt = now_();
        hist_(r, u, wasReturned ? "แก้ไขและส่งคำขอใหม่" : "แก้ไขคำขอ", "");
        update_(SH.REQUESTS, r);
        var tgTitle = wasReturned ? "🔄 <b>คำขอใช้รถที่แก้ไขและส่งใหม่</b>" : "✏️ <b>ผู้ขอแก้ไขคำขอใช้รถ</b>";
      } else {
        r.status = "pending_staff";
        r.updatedAt = now_();
        hist_(r, u, "ยื่นคำขอใช้รถ", "");
        insert_(SH.REQUESTS, r);
        tgTitle = "🆕 <b>มีคำขอใช้รถใหม่</b>";
      }
      if (sign && sign.data) {
        var me = findBy_(readAll_(SH.USERS), "id", u.id);
        if (me.signatureUrl) oldUrls.push(me.signatureUrl);
        me.signatureUrl = newSign;
        update_(SH.USERS, me);
        u = me;
      }
      cleanupSigns_(oldUrls);
      var res = appData_(u);
      res.telegram = notifyStaff_(r, tgTitle);
      return ok_(res);
    });
  });
}

function publicRequests_() {
  var keys = ["id", "reqNo", "prefix", "firstName", "lastName", "position", "destination", "purpose", "teachers", "students", "startDate", "startTime", "endDate", "endTime", "tripType", "pickupTime", "vehicleId", "driverId", "status", "createdAt", "signUrl",
    "outProvince", "outProvinceDays", "overnight", "overnightNights", "headName", "headSign", "headResult", "deputyName", "deputySign", "deputyResult", "deputyAt", "deputyNote", "directorName", "directorSign", "directorResult", "directorAt", "directorNote"];
  return readAll_(SH.REQUESTS).filter(function (r) { return r.status === "pending_staff" || ACTIVE_STATUS.indexOf(r.status) > -1; }).map(function (r) {
    var o = {};
    keys.forEach(function (k) { o[k] = r[k] || ""; });
    return o;
  });
}
function publicData_() {
  return { guest: true, user: null, config: publicConfig_(false), vehicles: readAll_(SH.VEHICLES).map(strip_), drivers: readAll_(SH.DRIVERS).map(function (d) { return { id: d.id, prefix: d.prefix, firstName: d.firstName, lastName: d.lastName, startDate: d.startDate, endDate: d.endDate }; }), requests: publicRequests_(), users: [] };
}
function getPublicData() {
  try { return ok_(publicData_()); } catch (err) { return fail_(errMsg_(err)); }
}
function guestSubmitRequest(d, sign) {
  try {
    return withLock_(function () {
      validateRequest_(d);
      if (!String(d.contactPhone || "").trim()) throw new Error("กรุณากรอกเบอร์โทรติดต่อ");
      if (!sign || !sign.data) throw new Error("กรุณาลงลายมือชื่อผู้ขออนุญาต");
      var list = readAll_(SH.REQUESTS);
      var g = { prefix: String(d.prefix).trim(), firstName: String(d.firstName).trim(), lastName: String(d.lastName).trim(), role: "guest" };
      var r = { id: uid_(), reqNo: nextReqNo_(list), userId: "", guest: "true", createdAt: now_(), history: [] };
      clearAssign_(r);
      fillRequest_(r, d);
      r.signUrl = uploadImage_(sign, "", "sign");
      r.status = "pending_staff";
      r.updatedAt = now_();
      hist_(r, g, "ยื่นคำขอใช้รถ (ไม่เข้าสู่ระบบ)", "โทร " + r.contactPhone);
      insert_(SH.REQUESTS, r);
      var out = publicData_();
      out.reqNo = r.reqNo;
      out.myRequest = strip_(r);
      out.telegram = notifyStaff_(r, "🆕 <b>มีคำขอใช้รถใหม่</b> (ไม่เข้าสู่ระบบ)");
      return ok_(out);
    });
  } catch (err) { return fail_(errMsg_(err)); }
}

function cancelRequest(token, id) {
  return api_(token, null, function (u) {
    return withLock_(function () {
      var r = findBy_(readAll_(SH.REQUESTS), "id", id);
      if (!r) throw new Error("ไม่พบคำขอ");
      if (r.status === "cancelled") throw new Error("คำขอนี้ถูกยกเลิกแล้ว");
      if (u.role !== "admin") {
        if (r.userId !== u.id) throw new Error("คุณไม่มีสิทธิ์ยกเลิกคำขอนี้");
        if (r.status === "approved") throw new Error("คำขอที่อนุญาตแล้ว กรุณาติดต่อผู้ดูแลระบบเพื่อยกเลิก");
      }
      r.status = "cancelled";
      r.updatedAt = now_();
      hist_(r, u, "ยกเลิกคำขอ", "");
      update_(SH.REQUESTS, r);
      return ok_(appData_(u));
    });
  });
}

function deleteRequests(token, ids) {
  return api_(token, ["admin"], function (u) {
    if (!ids || !ids.length) throw new Error("กรุณาเลือกคำขอที่ต้องการลบ");
    return withLock_(function () {
      var map = {};
      ids.forEach(function (x) { map[String(x)] = true; });
      var keep = [], signs = [], n = 0;
      readAll_(SH.REQUESTS).forEach(function (r) {
        if (map[String(r.id)]) {
          n++;
          SIGN_FIELDS.forEach(function (k) { if (r[k]) signs.push(r[k]); });
        } else keep.push(r);
      });
      if (!n) throw new Error("ไม่พบคำขอที่ต้องการลบ อาจถูกลบไปแล้ว");
      rewrite_(SH.REQUESTS, keep);
      var sh = sh_(SH.REQUESTS);
      var extra = sh.getMaxRows() - Math.max(keep.length + 1, 2);
      if (extra > 0) sh.deleteRows(Math.max(keep.length + 1, 2) + 1, extra);
      cleanupSigns_(signs);
      var res = appData_(u);
      res.deleted = n;
      return ok_(res);
    });
  });
}

function staffAssign(token, id, p, sign) {
  return api_(token, ["staff", "head", "admin"], function (u) {
    return withLock_(function () {
      var list = readAll_(SH.REQUESTS);
      var r = findBy_(list, "id", id);
      if (!r) throw new Error("ไม่พบคำขอ");
      var editing = r.status === "pending_head";
      if (!editing && r.status !== "pending_staff") throw new Error("คำขอนี้ผ่านขั้นตอนหัวหน้างานยานพาหนะแล้ว ไม่สามารถแก้ไขการจัดรถได้");
      var headDirect = !editing && u.role === "head";
      var me = null, oldSigns = [];
      if (headDirect) {
        me = findBy_(readAll_(SH.USERS), "id", u.id);
        if (sign && sign.data) {
          if (me.signatureUrl) oldSigns.push(me.signatureUrl);
          me.signatureUrl = uploadImage_(sign, "", "sign");
          update_(SH.USERS, me);
        }
        if (!me.signatureUrl) throw new Error("กรุณาลงลายมือชื่อหัวหน้างานยานพาหนะ");
      }
      var oldV = r.vehicleId, oldD = r.driverId;
      if (!p.vehicleId || !p.driverId) throw new Error("กรุณาเลือกรถและพนักงานขับรถ");
      assertFree_("vehicleId", p.vehicleId, r, list, findBy_(readAll_(SH.VEHICLES), "id", p.vehicleId), "รถ");
      assertFree_("driverId", p.driverId, r, list, findBy_(readAll_(SH.DRIVERS), "id", p.driverId), "พนักงานขับรถ");
      r.vehicleId = p.vehicleId;
      r.driverId = p.driverId;
      r.outProvince = p.outProvince === "true" ? "true" : "false";
      r.outProvinceDays = r.outProvince === "true" ? String(Math.max(1, Number(p.outProvinceDays) || 1)) : "0";
      r.overnight = p.overnight === "true" ? "true" : "false";
      r.overnightNights = r.overnight === "true" ? String(Math.max(1, Number(p.overnightNights) || 1)) : "0";
      r.status = "pending_head";
      r.updatedAt = now_();
      var note = String(p.note || "").trim();
      if (editing) {
        var vn = findBy_(readAll_(SH.VEHICLES), "id", r.vehicleId) || {};
        var dn = findBy_(readAll_(SH.DRIVERS), "id", r.driverId) || {};
        var chg = (oldV !== r.vehicleId ? "เปลี่ยนรถเป็น " + (vn.plate || "-") + " " : "") + (oldD !== r.driverId ? "เปลี่ยนพนักงานขับรถเป็น " + fullName_(dn) : "");
        r.staffNote = note;
        hist_(r, u, "แก้ไขการจัดรถ/พนักงานขับรถ", (chg + (note ? " " + note : "")).trim());
      } else {
        var wasRevise = !!r.reviseNote;
        if (headDirect) {
          stage_(r, "staff", u, (wasRevise ? "หัวหน้างานจัดรถใหม่ตามที่ส่งกลับ" : "หัวหน้างานจัดรถ/พนักงานขับรถ"), note);
          stage_(r, "head", u, "เสนอต่อ", note);
          r.headSign = me.signatureUrl;
          r.status = "pending_deputy";
        } else {
          stage_(r, "staff", u, wasRevise ? "จัดรถใหม่ตามที่ส่งกลับ และเสนอหัวหน้างาน" : "จัดรถ/พนักงานขับรถ และเสนอหัวหน้างาน", note);
        }
      }
      r.reviseNote = ""; r.reviseBy = "";
      update_(SH.REQUESTS, r);
      cleanupSigns_(oldSigns);
      var out = appData_(me || u);
      out.telegram = notifyAssign_(r, editing);
      out.headDirect = headDirect;
      return ok_(out);
    });
  });
}

function approveAction(token, id, level, action, note, sign) {
  if (!FLOW[level]) return fail_("ขั้นตอนไม่ถูกต้อง");
  return api_(token, [level], function (u) {
    return withLock_(function () {
      var r = findBy_(readAll_(SH.REQUESTS), "id", id);
      if (!r) throw new Error("ไม่พบคำขอ");
      if (r.status !== FLOW[level].from) throw new Error("คำขอนี้ไม่ได้อยู่ในขั้นตอนของคุณ");
      var next = FLOW[level].actions[action];
      if (!next) throw new Error("การดำเนินการไม่ถูกต้อง");
      note = String(note || "").trim();
      if ((action === "reject" || action === "revise") && !note) throw new Error(action === "revise" ? "กรุณาระบุสิ่งที่ต้องการให้แก้ไข" : "กรุณาระบุเหตุผลการตีกลับ");
      var me = findBy_(readAll_(SH.USERS), "id", u.id);
      if (action === "revise") {
        hist_(r, u, ACTION_LABEL.revise, note);
        clearStages_(r);
        r.reviseNote = note;
        r.reviseBy = fullName_(u) + " (" + ROLE_NAMES[level] + ")";
        r.status = next;
        r.updatedAt = now_();
        update_(SH.REQUESTS, r);
        var rv = appData_(me);
        rv.telegram = notifyStaff_(r, "↩️ <b>ส่งกลับให้งานยานพาหนะแก้ไขการจัดรถ</b>", "สิ่งที่ต้องแก้ไข: " + note + " (โดย " + r.reviseBy + ")");
        return ok_(rv);
      }
      var oldUrls = [];
      if (sign && sign.data) {
        if (me.signatureUrl) oldUrls.push(me.signatureUrl);
        me.signatureUrl = uploadImage_(sign, "", "sign");
        update_(SH.USERS, me);
      }
      if (!me.signatureUrl) throw new Error("กรุณาลงลายมือชื่อก่อนพิจารณา");
      stage_(r, level, u, ACTION_LABEL[action], note);
      r[level + "Sign"] = me.signatureUrl;
      if (action === "reject") { r.returnReason = note; r.returnedBy = fullName_(u) + " (" + ROLE_NAMES[level] + ")"; }
      r.status = next;
      r.updatedAt = now_();
      update_(SH.REQUESTS, r);
      cleanupSigns_(oldUrls);
      return ok_(appData_(me));
    });
  });
}

function saveResource(token, type, d, file) {
  return api_(token, null, function (u) {
    var def = RES[type];
    if (!def) throw new Error("ประเภทข้อมูลไม่ถูกต้อง");
    if (!canManage_(u, type)) throw new Error("คุณไม่มีสิทธิ์จัดการ" + def.label);
    return withLock_(function () {
      def.required.forEach(function (k) { if (!d[k] || !String(d[k]).trim()) throw new Error("กรุณากรอกข้อมูลให้ครบถ้วน"); });
      validRange_(d.startDate, d.endDate);
      var list = readAll_(def.sheet);
      var o;
      if (d.id) { o = findBy_(list, "id", d.id); if (!o) throw new Error("ไม่พบข้อมูล"); }
      else o = { id: uid_(), createdAt: now_() };
      def.fields.forEach(function (k) { o[k] = String(d[k] || "").trim(); });
      if (file && file.data) o.image = uploadImage_(file, o.image || "");
      else if (d.removeImage === "true" && o.image) { deleteDriveFile_(o.image); o.image = ""; }
      o.updatedAt = now_();
      if (d.id) update_(def.sheet, o); else insert_(def.sheet, o);
      return ok_(appData_(u));
    });
  });
}

function deleteResource(token, type, id) {
  return api_(token, null, function (u) {
    var def = RES[type];
    if (!def) throw new Error("ประเภทข้อมูลไม่ถูกต้อง");
    if (!canManage_(u, type)) throw new Error("คุณไม่มีสิทธิ์จัดการ" + def.label);
    return withLock_(function () {
      var o = findBy_(readAll_(def.sheet), "id", id);
      if (!o) throw new Error("ไม่พบข้อมูล");
      var used = readAll_(SH.REQUESTS).some(function (r) { return r[def.ref] === id; });
      if (used) throw new Error(def.label + "นี้มีประวัติการใช้งานแล้ว ไม่สามารถลบได้ กรุณากำหนดวันที่สิ้นสุดแทน");
      if (o.image) deleteDriveFile_(o.image);
      remove_(def.sheet, o);
      return ok_(appData_(u));
    });
  });
}

function saveUser(token, d) {
  return api_(token, ["admin"], function (u) {
    return withLock_(function () {
      var uname = String(d.username || "").trim().toLowerCase();
      if (!uname || !d.firstName || !d.lastName || !d.role) throw new Error("กรุณากรอกข้อมูลให้ครบถ้วน");
      if (!ROLE_NAMES[d.role]) throw new Error("บทบาทไม่ถูกต้อง");
      var list = readAll_(SH.USERS);
      list.forEach(function (x) { if (String(x.username).toLowerCase() === uname && x.id !== d.id) throw new Error("ชื่อผู้ใช้นี้มีอยู่ในระบบแล้ว"); });
      var o;
      if (d.id) { o = findBy_(list, "id", d.id); if (!o) throw new Error("ไม่พบผู้ใช้"); }
      else { if (!d.password) throw new Error("กรุณากำหนดรหัสผ่าน"); o = { id: uid_(), image: "", createdAt: now_() }; }
      o.username = uname;
      ["prefix", "firstName", "lastName", "position", "phone", "role"].forEach(function (k) { o[k] = String(d[k] || "").trim(); });
      o.active = d.active === "true" ? "true" : "false";
      o.perms = cleanPerms_(d.perms);
      if (o.id === u.id) { o.role = "admin"; o.active = "true"; }
      if (d.password) o.passwordHash = hash_(o.id, d.password);
      o.updatedAt = now_();
      if (d.id) update_(SH.USERS, o); else insert_(SH.USERS, o);
      return ok_(appData_(u));
    });
  });
}

function deleteUser(token, id) {
  return api_(token, ["admin"], function (u) {
    return withLock_(function () {
      if (id === u.id) throw new Error("ไม่สามารถลบบัญชีของตนเองได้");
      var o = findBy_(readAll_(SH.USERS), "id", id);
      if (!o) throw new Error("ไม่พบผู้ใช้");
      if (o.image) deleteDriveFile_(o.image);
      var sig = o.signatureUrl;
      remove_(SH.USERS, o);
      if (sig) cleanupSigns_([sig]);
      return ok_(appData_(u));
    });
  });
}

function saveProfile(token, d, file, sign) {
  return api_(token, null, function (u) {
    return withLock_(function () {
      if (!d.firstName || !d.lastName) throw new Error("กรุณากรอกชื่อและนามสกุล");
      var o = findBy_(readAll_(SH.USERS), "id", u.id);
      ["prefix", "firstName", "lastName", "position", "phone"].forEach(function (k) { o[k] = String(d[k] || "").trim(); });
      if (d.newPassword) {
        if (o.passwordHash !== hash_(o.id, d.oldPassword || "")) throw new Error("รหัสผ่านเดิมไม่ถูกต้อง");
        if (String(d.newPassword).length < 4) throw new Error("รหัสผ่านใหม่ต้องมีอย่างน้อย 4 ตัวอักษร");
        o.passwordHash = hash_(o.id, d.newPassword);
      }
      if (file && file.data) o.image = uploadImage_(file, o.image);
      else if (d.removeImage === "true" && o.image) { deleteDriveFile_(o.image); o.image = ""; }
      var oldUrls = [];
      if (sign && sign.data) {
        if (o.signatureUrl) oldUrls.push(o.signatureUrl);
        o.signatureUrl = uploadImage_(sign, "", "sign");
      }
      o.updatedAt = now_();
      update_(SH.USERS, o);
      cleanupSigns_(oldUrls);
      return ok_(appData_(o));
    });
  });
}

function saveConfig(token, d, logoFile, garudaFile) {
  return api_(token, ["admin"], function (u) {
    return withLock_(function () {
      if (!d.systemName) throw new Error("กรุณากรอกชื่อระบบ");
      setConfig_("systemName", String(d.systemName).trim());
      setConfig_("schoolName", String(d.schoolName || "").trim());
      setConfig_("orgUnit", String(d.orgUnit || "").trim());
      setConfig_("sessionHours", String(Math.max(1, Number(d.sessionHours) || 12)));
      setConfig_("telegramEnabled", d.telegramEnabled === "true" ? "true" : "false");
      setConfig_("telegramToken", String(d.telegramToken || "").trim());
      setConfig_("telegramStaffChatId", String(d.telegramStaffChatId || "").trim());
      setConfig_("telegramDriverChatId", String(d.telegramDriverChatId || "").trim());
      setConfig_("telegramChatId", "");
      var cfg = getConfigMap_();
      if (logoFile && logoFile.data) setConfig_("logoUrl", uploadImage_(logoFile, cfg.logoUrl || ""));
      else if (d.logoReset === "true" && cfg.logoUrl) { deleteDriveFile_(cfg.logoUrl); setConfig_("logoUrl", ""); }
      if (garudaFile && garudaFile.data) setConfig_("garudaUrl", uploadImage_(garudaFile, cfg.garudaUrl || ""));
      return ok_(appData_(u));
    });
  });
}

function importData(token, type, rows) {
  return api_(token, null, function (u) {
    if (type === "users" ? u.role !== "admin" : !canManage_(u, type)) throw new Error("คุณไม่มีสิทธิ์นำเข้าข้อมูลนี้");
    return withLock_(function () {
      if (!rows || !rows.length) throw new Error("ไม่มีข้อมูลสำหรับนำเข้า");
      var res = type === "users" ? importUsers_(u, rows) : importRes_(type, rows);
      res.app = appData_(u);
      return ok_(res);
    });
  });
}
function importRes_(type, rows) {
  var def = RES[type];
  if (!def) throw new Error("ประเภทข้อมูลไม่ถูกต้อง");
  var list = readAll_(def.sheet);
  var added = 0, updated = 0;
  rows.forEach(function (row, i) {
    var line = "แถวที่ " + (i + 2) + ": ";
    def.required.forEach(function (k) { if (!row[k] || !String(row[k]).trim()) throw new Error(line + "ข้อมูลจำเป็นไม่ครบ (" + k + ")"); });
    try { validRange_(row.startDate, row.endDate); } catch (err) { throw new Error(line + err.message); }
    var o = row.id ? findBy_(list, "id", row.id) : null;
    if (!o) { o = { id: uid_(), createdAt: now_() }; list.push(o); added++; } else updated++;
    def.fields.forEach(function (k) { o[k] = String(row[k] || "").trim(); });
    o.updatedAt = now_();
  });
  rewrite_(def.sheet, list);
  return { added: added, updated: updated };
}
function importUsers_(u, rows) {
  var list = readAll_(SH.USERS);
  var added = 0, updated = 0;
  rows.forEach(function (row, i) {
    var line = "แถวที่ " + (i + 2) + ": ";
    var uname = String(row.username || "").trim().toLowerCase();
    if (!uname || !row.firstName || !row.lastName) throw new Error(line + "ข้อมูลจำเป็นไม่ครบ");
    if (!ROLE_NAMES[row.role]) throw new Error(line + "บทบาทไม่ถูกต้อง");
    var o = row.id ? findBy_(list, "id", row.id) : null;
    list.forEach(function (x) { if (x !== o && String(x.username).toLowerCase() === uname) throw new Error(line + "ชื่อผู้ใช้ " + uname + " ซ้ำ"); });
    if (!o) {
      o = { id: uid_(), image: "", createdAt: now_() };
      o.passwordHash = hash_(o.id, row.password || "1234");
      list.push(o); added++;
    } else {
      updated++;
      if (row.password) o.passwordHash = hash_(o.id, row.password);
    }
    o.username = uname;
    ["prefix", "firstName", "lastName", "position", "phone"].forEach(function (k) { o[k] = String(row[k] || "").trim(); });
    o.role = row.role;
    o.perms = cleanPerms_(row.perms);
    o.active = String(row.active).toLowerCase() === "false" ? "false" : "true";
    if (o.id === u.id) { o.role = "admin"; o.active = "true"; }
    o.updatedAt = now_();
  });
  rewrite_(SH.USERS, list);
  return { added: added, updated: updated };
}

function getUploadFolder_() {
  var cfg = getConfigMap_();
  var f = null;
  if (cfg.folderId) { try { f = DriveApp.getFolderById(cfg.folderId); if (f.isTrashed()) f = null; } catch (err) { f = null; } }
  if (!f) {
    var parents = DriveApp.getFileById(ss_().getId()).getParents();
    var parent = parents.hasNext() ? parents.next() : DriveApp.getRootFolder();
    f = parent.createFolder("VehicleBooking_Uploads");
    try { f.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (err) {}
    setConfig_("folderId", f.getId());
  }
  return f;
}
function uploadImage_(file, oldUrl, prefix) {
  if (!file || !file.data) return oldUrl || "";
  if (!/^image\//.test(file.mimeType || "")) throw new Error("อนุญาตเฉพาะไฟล์รูปภาพ");
  var name = prefix ? prefix + "_" + Date.now() + ".png" : (file.name || ("img_" + Date.now()));
  var blob = Utilities.newBlob(Utilities.base64Decode(file.data), file.mimeType, name);
  var nf = getUploadFolder_().createFile(blob);
  if (oldUrl) deleteDriveFile_(oldUrl);
  return "https://lh3.googleusercontent.com/d/" + nf.getId();
}
function cleanupSigns_(urls) {
  if (!urls || !urls.length) return;
  var used = {};
  readAll_(SH.USERS).forEach(function (u) { if (u.signatureUrl) used[u.signatureUrl] = true; });
  readAll_(SH.REQUESTS).forEach(function (r) { SIGN_FIELDS.forEach(function (k) { if (r[k]) used[r[k]] = true; }); });
  urls.forEach(function (url) { if (url && !used[url]) deleteDriveFile_(url); });
}

function tgEsc_(s) { return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
function thDate_(s) {
  var d = parseD_(s);
  if (!d) return "-";
  var m = ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"];
  return d.getDate() + " " + m[d.getMonth()] + " " + (d.getFullYear() + 543);
}
function sendTelegram_(token, chatIds, text) {
  token = String(token || "").trim();
  var ids = String(chatIds || "").split(",").map(function (x) { return x.trim(); }).filter(function (x) { return x; });
  if (!token || !ids.length) throw new Error("ยังไม่ได้ตั้งค่า Bot Token หรือ Chat ID");
  ids.forEach(function (id) {
    var res = UrlFetchApp.fetch("https://api.telegram.org/bot" + token + "/sendMessage", {
      method: "post",
      contentType: "application/json",
      payload: JSON.stringify({ chat_id: id, text: text, parse_mode: "HTML", disable_web_page_preview: true }),
      muteHttpExceptions: true
    });
    var body = {};
    try { body = JSON.parse(res.getContentText() || "{}"); } catch (err) {}
    if (!body.ok) throw new Error("Telegram (" + id + "): " + (body.description || ("HTTP " + res.getResponseCode())));
  });
}
function assignMessage_(r, edited) {
  var v = findBy_(readAll_(SH.VEHICLES), "id", r.vehicleId) || {};
  var d = findBy_(readAll_(SH.DRIVERS), "id", r.driverId) || {};
  var trip = { one_way: "ไปส่งเที่ยวเดียว", wait_return: "ไปส่งและรอรับกลับ", pickup_later: "ไปส่งและรับกลับเวลา " + (r.pickupTime || "-") + " น." }[r.tripType] || "-";
  var total = (Number(r.teachers) || 0) + (Number(r.students) || 0);
  var school = getConfigMap_().schoolName || "";
  var lines = [
    (edited ? "✏️ <b>แจ้งแก้ไขการจัดรถ" : "🚐 <b>แจ้งการจัดรถ") + (school ? " " + tgEsc_(school) : "") + "</b>",
    "เลขที่คำขอ: <b>" + tgEsc_(r.reqNo) + "</b>",
    "",
    "👤 ผู้ขอ: " + tgEsc_(fullName_(r)) + " (" + tgEsc_(r.position) + ")" + (r.contactPhone ? " โทร " + tgEsc_(r.contactPhone) : ""),
    "📍 ไปที่: " + tgEsc_(r.destination),
    "📝 เพื่อ: " + tgEsc_(r.purpose),
    "👥 ผู้เดินทาง: ครู " + (Number(r.teachers) || 0) + " คน / นักเรียน " + (Number(r.students) || 0) + " คน (รวม " + total + " คน)",
    "🕒 ออกเดินทาง: " + thDate_(r.startDate) + " เวลา " + tgEsc_(r.startTime) + " น.",
    "🕒 กลับ: " + thDate_(r.endDate) + " เวลา " + tgEsc_(r.endTime) + " น.",
    "🔁 รูปแบบ: " + tgEsc_(trip),
    "",
    "🚘 รถ: <b>" + tgEsc_(((v.type || "") + " " + (v.plate || "-") + (v.name ? " (" + v.name + ")" : "")).trim()) + "</b>",
    "🧑‍✈️ พนักงานขับรถ: <b>" + tgEsc_(fullName_(d) || "-") + "</b>" + (d.phone ? " โทร " + tgEsc_(d.phone) : ""),
    "🗺️ ไปต่างจังหวัด: " + (r.outProvince === "true" ? "ใช่ " + r.outProvinceDays + " วัน" : "ไม่ใช่"),
    "🌙 ค้างคืน: " + (r.overnight === "true" ? "ค้างคืน " + r.overnightNights + " คืน" : "ไม่ค้างคืน")
  ];
  if (r.staffNote) lines.push("💬 หมายเหตุ: " + tgEsc_(r.staffNote));
  lines.push("", "จัดโดย: " + tgEsc_(r.staffName || "-") + " เมื่อ " + tgEsc_(r.staffAt || ""));
  if (edited) { var h = r.history[r.history.length - 1]; lines.push("แก้ไขโดย: " + tgEsc_(h.by) + " เมื่อ " + tgEsc_(h.at)); }
  lines.push("สถานะ: " + ({ pending_head: "รอหัวหน้างานยานพาหนะยืนยัน", pending_deputy: "รอรองผู้อำนวยการพิจารณา" }[r.status] || "-"));
  return lines.join("\n");
}
function requestMessage_(r, title, extra) {
  var trip = { one_way: "ไปส่งเที่ยวเดียว", wait_return: "ไปส่งและรอรับกลับ", pickup_later: "ไปส่งและรับกลับเวลา " + (r.pickupTime || "-") + " น." }[r.tripType] || "-";
  var total = (Number(r.teachers) || 0) + (Number(r.students) || 0);
  var lines = [
    title,
    "เลขที่คำขอ: <b>" + tgEsc_(r.reqNo) + "</b>",
    "",
    "👤 ผู้ขอ: " + tgEsc_(fullName_(r)) + " (" + tgEsc_(r.position) + ")",
    "📞 โทร: " + tgEsc_(r.contactPhone || "-"),
    "📍 ไปที่: " + tgEsc_(r.destination),
    "📝 เพื่อ: " + tgEsc_(r.purpose),
    "👥 ผู้เดินทาง: ครู " + (Number(r.teachers) || 0) + " คน / นักเรียน " + (Number(r.students) || 0) + " คน (รวม " + total + " คน)",
    "🕒 ออกเดินทาง: " + thDate_(r.startDate) + " เวลา " + tgEsc_(r.startTime) + " น.",
    "🕒 กลับ: " + thDate_(r.endDate) + " เวลา " + tgEsc_(r.endTime) + " น.",
    "🔁 รูปแบบ: " + tgEsc_(trip)
  ];
  if (extra) lines.push("", "💬 " + tgEsc_(extra));
  lines.push("", "👉 กรุณาเข้าระบบเพื่อจัดรถและพนักงานขับรถ");
  return lines.join("\n");
}
function tgSend_(chatKey, text) {
  var c = getConfigMap_();
  if (c.telegramEnabled !== "true") return { sent: false, skipped: true };
  var chat = chatKey === "driver" ? (c.telegramDriverChatId || c.telegramChatId) : c.telegramStaffChatId;
  if (!String(chat || "").trim()) return { sent: false, skipped: true };
  try { sendTelegram_(c.telegramToken, chat, text); return { sent: true }; }
  catch (err) { return { sent: false, error: errMsg_(err) }; }
}
function notifyStaff_(r, title, extra) {
  try { return tgSend_("staff", requestMessage_(r, title, extra)); } catch (err) { return { sent: false, error: errMsg_(err) }; }
}
function notifyAssign_(r, edited) {
  try { return tgSend_("driver", assignMessage_(r, edited)); } catch (err) { return { sent: false, error: errMsg_(err) }; }
}
function testTelegram(token, d) {
  return api_(token, ["admin"], function (u) {
    var c = getConfigMap_();
    var tk = d && d.telegramToken ? d.telegramToken : c.telegramToken;
    var groups = [["staff", d && d.telegramStaffChatId, "กลุ่มเจ้าหน้าที่งานยานพาหนะ"], ["driver", d && d.telegramDriverChatId, "กลุ่มพนักงานขับรถ"]];
    var done = [];
    groups.forEach(function (g) {
      if (!String(g[1] || "").trim()) return;
      sendTelegram_(tk, g[1], "✅ <b>ทดสอบการแจ้งเตือน (" + g[2] + ")</b>\n" + tgEsc_(c.systemName || "ระบบขออนุญาตใช้รถโรงเรียน") + "\nเชื่อมต่อ Telegram สำเร็จ\nโดย " + tgEsc_(fullName_(u)) + " เมื่อ " + now_());
      done.push(g[2]);
    });
    if (!done.length) throw new Error("กรุณากรอก Chat ID อย่างน้อย 1 กลุ่ม");
    return ok_(done);
  });
}

function deleteDriveFile_(url) {
  var m = String(url).match(/\/d\/([a-zA-Z0-9_-]+)/) || String(url).match(/id=([a-zA-Z0-9_-]+)/);
  if (m) { try { DriveApp.getFileById(m[1]).setTrashed(true); } catch (err) {} }
}

function initialSetup() {
  var ss = ss_();
  [SH.CONFIG, SH.USERS, SH.SESSIONS, SH.VEHICLES, SH.DRIVERS, SH.REQUESTS].forEach(function (n) {
    var sh = ss.getSheetByName(n) || ss.insertSheet(n);
    if (sh.getLastRow() === 0) sh.getRange(1, 1).setValue("data");
    sh.setFrozenRows(1);
    sh.setColumnWidth(1, 900);
  });
  ["Sheet1", "ชีต1", "แผ่นงาน1"].forEach(function (n) {
    var sh = ss.getSheetByName(n);
    if (sh && sh.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(sh);
  });

  var cfgNow = getConfigMap_();
  Object.keys(CONFIG_DEFAULTS).forEach(function (k) {
    if (!cfgNow.hasOwnProperty(k)) insert_(SH.CONFIG, { key: k, value: CONFIG_DEFAULTS[k] });
  });

  var U = {};
  if (!readAll_(SH.USERS).length) {
    [
      ["admin", "admin1234", "นาย", "ผู้ดูแล", "ระบบ", "ผู้ดูแลระบบ", "0800000000", "admin"],
      ["teacher", "1234", "นางสาว", "สมศรี", "ใจดี", "ครูชำนาญการ", "0811111111", "user"],
      ["staff", "1234", "นาย", "สมชาย", "ขยันงาน", "เจ้าหน้าที่งานยานพาหนะ", "0822222222", "staff"],
      ["head", "1234", "นางสาว", "วิไล", "มั่นคง", "หัวหน้างานยานพาหนะ", "0833333333", "head"],
      ["deputy", "1234", "นาง", "สุดา", "ศรีสุข", "รองผู้อำนวยการกลุ่มบริหารทั่วไป", "0844444444", "deputy"],
      ["director", "1234", "นาย", "ประเสริฐ", "ดีเลิศ", "ผู้อำนวยการโรงเรียน", "0855555555", "director"]
    ].forEach(function (s) {
      var o = { id: uid_(), username: s[0], prefix: s[2], firstName: s[3], lastName: s[4], position: s[5], phone: s[6], role: s[7], image: "", signatureUrl: "", active: "true", createdAt: now_(), updatedAt: now_() };
      o.passwordHash = hash_(o.id, s[1]);
      insert_(SH.USERS, o);
      U[s[7]] = o;
    });
  }

  var V = [];
  if (!readAll_(SH.VEHICLES).length) {
    [
      ["นข 1234", "Toyota Commuter", "รถตู้", "12", "#3b82f6", "01/11/2026"],
      ["นข 5678", "Toyota Commuter", "รถตู้", "12", "#10b981", "01/11/2026"],
      ["40-1122", "Hino", "รถหกล้อ", "30", "#f59e0b", "01/11/2026"],
      ["กข 3344", "Ford Ranger", "รถกระบะ", "4", "#8b5cf6", "01/11/2026"],
      ["กข 7788", "Nissan Urvan", "รถตู้", "12", "#ef4444", "01/11/2026"],
      ["งต 9900", "Toyota Commuter", "รถตู้", "12", "#06b6d4", "01/12/2026"],
      ["40-5566", "Isuzu", "รถหกล้อ", "30", "#ec4899", "01/12/2026"]
    ].forEach(function (s) {
      var o = { id: uid_(), plate: s[0], name: s[1], type: s[2], seats: s[3], color: s[4], startDate: s[5], endDate: "", note: "", createdAt: now_(), updatedAt: now_() };
      insert_(SH.VEHICLES, o);
      V.push(o);
    });
  }

  var D = [];
  if (!readAll_(SH.DRIVERS).length) {
    [
      ["นาย", "สมปอง", "รักดี", "0861111111", "ท.2", "01/11/2026"],
      ["นาย", "บุญมี", "ใจเย็น", "0862222222", "ท.3", "01/11/2026"],
      ["นาย", "สมพร", "ทองดี", "0863333333", "ท.2", "01/11/2026"],
      ["นาย", "มานะ", "ขับดี", "0864444444", "ท.2", "01/11/2026"],
      ["นาย", "ชัยวัฒน์", "สุขใจ", "0865555555", "ท.2", "01/12/2026"]
    ].forEach(function (s) {
      var o = { id: uid_(), prefix: s[0], firstName: s[1], lastName: s[2], phone: s[3], license: s[4], startDate: s[5], endDate: "", note: "", createdAt: now_(), updatedAt: now_() };
      insert_(SH.DRIVERS, o);
      D.push(o);
    });
  }

  if (!readAll_(SH.REQUESTS).length && U.user && V.length && D.length) {
    var t = U.user;
    var mk = function (no, f) {
      var r = { id: uid_(), reqNo: "VR2569-" + no, userId: t.id, prefix: t.prefix, firstName: t.firstName, lastName: t.lastName, position: t.position, destination: f.dest, purpose: f.purpose, teachers: f.tc, students: f.st, startDate: f.sd, startTime: f.stt, endDate: f.ed, endTime: f.et, tripType: f.trip, pickupTime: f.pt || "", createdAt: now_(), updatedAt: now_(), history: [] };
      clearAssign_(r);
      r.status = "pending_staff";
      hist_(r, t, "ยื่นคำขอใช้รถ", "");
      return r;
    };
    var assign = function (r, v, d, out, outD, ov, ovN) {
      r.vehicleId = v.id; r.driverId = d.id;
      r.outProvince = out; r.outProvinceDays = outD; r.overnight = ov; r.overnightNights = ovN;
      stage_(r, "staff", U.staff, "จัดรถ/พนักงานขับรถ และเสนอหัวหน้างาน", "");
      r.status = "pending_head";
    };
    var r1 = mk("0001", { dest: "ศูนย์วิทยาศาสตร์เพื่อการศึกษา", purpose: "พานักเรียนทัศนศึกษา", tc: "2", st: "10", sd: "25/11/2026", stt: "08:00", ed: "25/11/2026", et: "16:00", trip: "wait_return" });
    assign(r1, V[0], D[0], "false", "0", "false", "0");
    stage_(r1, "head", U.head, "เสนอต่อ", ""); stage_(r1, "deputy", U.deputy, "เสนอต่อ", ""); stage_(r1, "director", U.director, "อนุญาต", "");
    r1.status = "approved";
    var r2 = mk("0002", { dest: "มหาวิทยาลัยเชียงใหม่ จ.เชียงใหม่", purpose: "นำนักเรียนแข่งขันทักษะวิชาการ", tc: "4", st: "26", sd: "26/11/2026", stt: "06:00", ed: "28/11/2026", et: "18:00", trip: "wait_return" });
    assign(r2, V[2], D[1], "true", "3", "true", "2");
    stage_(r2, "head", U.head, "เสนอต่อ", ""); stage_(r2, "deputy", U.deputy, "เสนอต่อ", ""); stage_(r2, "director", U.director, "อนุญาต", "");
    r2.status = "approved";
    var r3 = mk("0003", { dest: "สำนักงานเขตพื้นที่การศึกษา", purpose: "ประชุมผู้บริหาร", tc: "3", st: "0", sd: "02/12/2026", stt: "08:30", ed: "02/12/2026", et: "12:00", trip: "one_way" });
    assign(r3, V[1], D[2], "false", "0", "false", "0");
    stage_(r3, "head", U.head, "เสนอต่อ", ""); stage_(r3, "deputy", U.deputy, "เสนอต่อ", "");
    r3.status = "pending_director";
    var r4 = mk("0004", { dest: "โรงพยาบาลประจำจังหวัด", purpose: "พานักเรียนตรวจสุขภาพ", tc: "1", st: "8", sd: "03/12/2026", stt: "09:00", ed: "03/12/2026", et: "15:00", trip: "pickup_later", pt: "15:00" });
    if (V[5] && D[4]) assign(r4, V[5], D[4], "false", "0", "false", "0");
    var r5 = mk("0005", { dest: "สนามกีฬาจังหวัด", purpose: "ซ้อมกีฬาสี", tc: "2", st: "10", sd: "04/12/2026", stt: "07:30", ed: "04/12/2026", et: "17:00", trip: "wait_return" });
    var r6 = mk("0006", { dest: "ห้องสมุดประชาชน", purpose: "กิจกรรมส่งเสริมการอ่าน", tc: "1", st: "3", sd: "01/12/2026", stt: "13:00", ed: "01/12/2026", et: "16:00", trip: "wait_return" });
    assign(r6, V[3], D[3], "false", "0", "false", "0");
    stage_(r6, "head", U.head, "เสนอต่อ", "");
    r6.status = "pending_deputy";
    [r1, r2, r3, r4, r5, r6].forEach(function (r) { insert_(SH.REQUESTS, r); });
  }
  SpreadsheetApp.flush();
  return "initialSetup เรียบร้อย";
}
