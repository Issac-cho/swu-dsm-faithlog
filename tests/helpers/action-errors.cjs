/* eslint-disable @typescript-eslint/no-require-imports */
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')

function load(file, imports = {}, logs = []) {
  const scope = { exports: {}, Error, crypto: require('node:crypto').webcrypto,
    console: { error: value => logs.push(JSON.parse(value)) }, require: name => {
      if (name === 'server-only') return {}
      if (name in imports) return imports[name]
      throw new Error(`Unexpected import: ${name}`)
    } }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, scope)
  return scope.exports
}
function actionErrorsWithLogs(logs = []) {
  return load('src/lib/action-errors.ts', {
    './server-errors': load('src/lib/server-errors.ts', {}, logs),
    'next/navigation': { unstable_rethrow: error => {
      if (/^(NEXT_REDIRECT;|NEXT_HTTP_ERROR_FALLBACK;)/.test(error?.digest || '')) throw error
    } },
  })
}
module.exports = { load, actionErrorsWithLogs, actionErrors: actionErrorsWithLogs(), clientAction: load('src/lib/client-action.ts') }
