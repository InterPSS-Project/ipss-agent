#!/usr/bin/env node
// Regenerates the plugin's static ontology modules from docs/ontology.
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const ASSETS = [
  ['interpss-vocabulary.schema.json', 'ontology-vocabulary.js', 'ONTOLOGY_VOCABULARY'],
  ['interpss-processes.json', 'ontology-processes.js', 'ONTOLOGY_PROCESSES'],
]
for (const [source, target, name] of ASSETS) {
  const text = readFileSync(join(ROOT, 'docs', 'ontology', source), 'utf8').trim()
  JSON.parse(text)
  writeFileSync(join(ROOT, 'interpss-persistent', 'lib', target),
    '// Generated from docs/ontology/' + source + ' — keep the two in sync\n' +
    '// (the client guard asserts equality). A static module rather than a file read at run time:\n' +
    '// the DSH Host does not resolve a package-relative asset through import.meta.url.\n' +
    'export const ' + name + ' = ' + text + '\n')
  console.log('wrote interpss-persistent/lib/' + target)
}
