import { readFileSync, readdirSync } from 'node:fs'
import ts from 'typescript'

const budget = JSON.parse(readFileSync(new URL('../test-budget.json', import.meta.url), 'utf8'))
const tests = new URL('../tests/', import.meta.url)
const modifiers = new Set(['only', 'skip', 'todo'])
let count = 0

function visit(node) {
  if (ts.isCallExpression(node)) {
    let callee = node.expression
    if (ts.isPropertyAccessExpression(callee) && modifiers.has(callee.name.text)) {
      callee = callee.expression
    }
    const isTest = ts.isIdentifier(callee) && callee.text === 'test'
    const isSubtest = ts.isPropertyAccessExpression(callee) && callee.name.text === 'test'
      && ts.isIdentifier(callee.expression) && callee.expression.text === 't'
    if (isTest || isSubtest) count++
  }
  ts.forEachChild(node, visit)
}

for (const file of readdirSync(tests, { recursive: true })) {
  if (!file.endsWith('.test.mjs')) continue
  const source = readFileSync(new URL(file, tests), 'utf8')
  visit(ts.createSourceFile(file, source, ts.ScriptTarget.Latest))
}

console.log(`${count} test registrations (cap ${budget.cap})`)
if (count > budget.cap || count !== budget.count) {
  console.error(`Expected the recorded count of ${budget.count} and at most ${budget.cap} registrations.`)
  process.exitCode = 1
}
