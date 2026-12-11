// Existing feature tests exercise normal operation; maintenance boundaries have their own tests.
module.exports = {
  config: { maintenanceConfig: () => ({ mode: 'off' }), maintenanceError: () => Object.assign(new Error('서비스 점검 중입니다. 잠시 후 다시 이용해주세요.'), { code: 'APP_MAINTENANCE' }) },
  server: { assertMaintenanceAccess: async () => ({ allowed: true, operator: null }) },
  job: { maintenanceJobResponse: async () => null },
}
