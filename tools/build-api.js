var fs = require("fs");
var path = require("path");
var root = path.join(__dirname, "..");
var src = fs.readFileSync(path.join(root, "gas/code.gs"), "utf8");

var DROP = ["publicConfig_", "doGet", "ss_", "sh_", "uid_", "now_", "readAll_", "insert_", "update_", "remove_", "rewrite_", "withLock_", "hash_", "cleanupSessions_", "getUploadFolder_", "uploadImage_", "sendTelegram_", "tgSend_", "deleteDriveFile_"];

function dropFn(s, name) {
  var re = new RegExp("(^|\\n)function " + name.replace(/\$/g, "\\$") + "\\(");
  var m = re.exec(s);
  if (!m) throw new Error("function not found: " + name);
  var start = m.index + (m[1] ? 1 : 0);
  var line = s.indexOf("\n", start);
  var firstLine = s.substring(start, line);
  var end;
  if (/\}\s*$/.test(firstLine) && (firstLine.match(/\{/g) || []).length === (firstLine.match(/\}/g) || []).length) end = line + 1;
  else {
    end = s.indexOf("\n}\n", start);
    if (end < 0) throw new Error("end not found: " + name);
    end += 3;
  }
  return s.substring(0, start) + s.substring(end);
}
function rep(s, a, b) {
  if (s.split(a).length !== 2) throw new Error("patch target not unique or missing: " + a.substring(0, 60));
  return s.replace(a, function () { return b; });
}

DROP.forEach(function (n) { src = dropFn(src, n); });
src = rep(src, "Number(Utilities.formatDate(new Date(), TZ, \"yyyy\"))", "bkkYear_()");
src = rep(src, "      var sh = sh_(SH.REQUESTS);\n      var extra = sh.getMaxRows() - Math.max(keep.length + 1, 2);\n      if (extra > 0) sh.deleteRows(Math.max(keep.length + 1, 2) + 1, extra);\n", "");
src = dropFn(src, "initialSetup");

[/\bSpreadsheetApp\b/, /\bDriveApp\b/, /\bUrlFetchApp\b/, /\bUtilities\./, /\bLockService\b/, /\bHtmlService\b/, /\bsh_\(/, /\bss_\(/].forEach(function (k) {
  if (k.test(src)) throw new Error("GAS reference left: " + k);
});

var out = fs.readFileSync(path.join(__dirname, "core-prelude.js"), "utf8") + "\n" + src + "\n" + fs.readFileSync(path.join(__dirname, "core-tail.js"), "utf8");
fs.writeFileSync(path.join(root, "supabase/functions/api/core.js"), out);
console.log("core built:", Buffer.byteLength(out), "bytes");
