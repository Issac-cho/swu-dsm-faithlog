/* eslint-disable @typescript-eslint/no-require-imports */
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

function load(file, imports = {}, logs = [], globals = {}) {
  const scope = { exports: {}, Error, URLSearchParams, crypto: require('node:crypto').webcrypto,
    console: { error: value => logs.push(JSON.parse(value)) }, require: name => {
      if (name === 'server-only') return {}
      if (name in imports) return imports[name]
      if (name === './maintenance' || name === '@/lib/maintenance') return require('./maintenance.cjs').config
      if (name === '@/lib/maintenance-server') return require('./maintenance.cjs').server
      if (name === '@/lib/maintenance-job') return require('./maintenance.cjs').job
      if (name === 'next/headers') return { cookies: async () => ({ getAll: () => [], delete() {} }) }
      if (name === './error-record' || name === '@/lib/error-record') return errorRecord
      if (name === './error-telemetry' || name === '@/lib/error-telemetry') return errorTelemetry
      if (name === './browser-diagnostics' || name === '@/lib/browser-diagnostics') return browserDiagnostics
      if (name === 'next/server') return { after() {}, connection: async () => {} }
      if (name === './error-store' || name === '@/lib/error-store') return { persistErrorRecord: async () => true }
      if (name === './client-errors') return clientErrors
      if (name === './page-recovery' || name === '@/lib/page-recovery') return pageRecovery
      if (name === '@/lib/job-diagnostics') return { observeJob: (_operation, run) => run() }
      if (name === '@/components/RecoveryPageMarker') return { default: () => null }
      throw new Error(`Unexpected import: ${name}`)
    }, ...globals }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, scope)
  return scope.exports
}
const errorTelemetry = load('src/lib/error-telemetry.ts')
const errorRecord = load('src/lib/error-record.ts')
const browserDiagnostics = load('src/lib/browser-diagnostics.ts')
const clientErrors = load('src/lib/client-errors.ts')
const pageRecovery = load('src/lib/page-recovery.ts')
function actionErrorsWithLogs(logs = []) {
  return load('src/lib/action-errors.ts', {
    './server-errors': load('src/lib/server-errors.ts', {}, logs),
    'next/navigation': { unstable_rethrow: error => {
      if (/^(NEXT_REDIRECT;|NEXT_HTTP_ERROR_FALLBACK;)/.test(error?.digest || '')) throw error
    } },
  })
}
module.exports = { load, errorRecord, actionErrorsWithLogs, actionErrors: actionErrorsWithLogs(), clientAction: load('src/lib/client-action.ts'), serverErrors: load('src/lib/server-errors.ts') }
