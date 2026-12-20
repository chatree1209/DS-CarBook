var fs = require("fs");
var path = require("path");
var root = path.join(__dirname, "..");
var src = fs.readFileSync(path.join(root, "gas/index.html"), "utf8");
var cfg = JSON.parse(fs.readFileSync(path.join(__dirname, "web-config.json"), "utf8"));

function rep(a, b) {
  if (src.split(a).length !== 2) throw new Error("patch target not unique or missing: " + a.substring(0, 60));
  src = src.replace(a, function () { return b; });
}

rep("<head>\n<meta charset=\"utf-8\">\n", "<head>\n<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n<title>ระบบขออนุญาตใช้รถโรงเรียน</title>\n");

var a = src.indexOf("function callServer(fn, args, onSuccess, onError) {");
var b = src.indexOf("\n}\n", a) + 3;
if (a < 0 || b < 3) throw new Error("callServer not found");
var fetchVersion = [
  "var API_URL = " + JSON.stringify(cfg.apiUrl) + ";",
  "var API_KEY = " + JSON.stringify(cfg.publishableKey) + ";",
  "function callServer(fn, args, onSuccess, onError) {",
  "  var fail = function (msg) { hideLoading(); if (onError) onError(msg); else alertError(msg); };",
  "  fetch(API_URL, { method: \"POST\", headers: { \"Content-Type\": \"application/json\", apikey: API_KEY }, body: JSON.stringify({ fn: fn, args: args || [] }) })",
  "    .then(function (r) { return r.json().catch(function () { throw new Error(\"เซิร์ฟเวอร์ตอบกลับไม่ถูกต้อง (HTTP \" + r.status + \")\"); }); })",
  "    .then(function (res) {",
  "      if (res && res.ok) {",
  "        try { if (onSuccess) onSuccess(res.data); }",
  "        catch (err) { hideLoading(); alertError(err && err.message ? err.message : String(err)); }",
  "        return;",
  "      }",
  "      hideLoading();",
  "      if (res && res.auth === false) { forceLogout(res.message); return; }",
  "      var msg = res && res.message ? res.message : \"เกิดข้อผิดพลาด\";",
  "      if (onError) onError(msg); else alertError(msg);",
  "    })",
  "    .catch(function (err) { fail(err && err.message && err.message !== \"Failed to fetch\" ? err.message : \"เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่\"); });",
  "}",
  ""
].join("\n");
src = src.substring(0, a) + fetchVersion + src.substring(b);

rep("  $(\".sys-name\").text(c.systemName || \"ระบบขออนุญาตใช้รถโรงเรียน\");", "  $(\".sys-name\").text(c.systemName || \"ระบบขออนุญาตใช้รถโรงเรียน\");\n  document.title = c.systemName || \"ระบบขออนุญาตใช้รถโรงเรียน\";");

if (/google\.script/.test(src)) throw new Error("google.script reference left");
fs.mkdirSync(path.join(root, "public"), { recursive: true });
fs.writeFileSync(path.join(root, "public/index.html"), src);
console.log("web built:", Buffer.byteLength(src), "bytes");
