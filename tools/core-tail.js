var API = {
  login: login, checkSession: checkSession, logout: logout, getAppData: getAppData, saveRequest: saveRequest,
  getPublicData: getPublicData, guestSubmitRequest: guestSubmitRequest, cancelRequest: cancelRequest, deleteRequests: deleteRequests,
  staffAssign: staffAssign, approveAction: approveAction, saveResource: saveResource, deleteResource: deleteResource,
  saveUser: saveUser, deleteUser: deleteUser, saveProfile: saveProfile, saveConfig: saveConfig, importData: importData,
  testTelegram: testTelegram, initialSetup: null
};

export { API, SH, newCtx_, setCtx_, setupSystem_, errMsg_ };
