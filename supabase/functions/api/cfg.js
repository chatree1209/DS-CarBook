export function buildPublicConfig(c, signers, isAdmin) {
  var adminOnly = function (v) { return isAdmin ? (v || "") : ""; };
  return {
    systemName: c.systemName || "ระบบขออนุญาตใช้รถโรงเรียน",
    schoolName: c.schoolName || "",
    orgUnit: c.orgUnit || "",
    sessionHours: c.sessionHours || "12",
    logoUrl: c.logoUrl || "",
    garudaUrl: c.garudaUrl || "",
    signers: signers,
    telegramEnabled: c.telegramEnabled === "true" ? "true" : "false",
    telegramToken: adminOnly(c.telegramToken),
    telegramStaffChatId: adminOnly(c.telegramStaffChatId),
    telegramDriverChatId: adminOnly(c.telegramDriverChatId || c.telegramChatId)
  };
}
