/**
 * Собрать браузерный client.js из читаемых исходников и сжатых словарей.
 *
 * Запуск: `node tools/build.mjs` из каталога пакета.
 * Зависимостей нет — только встроенные модули Node.
 */
import { readFile, writeFile } from 'node:fs/promises'
import { gzipSync, gunzipSync } from 'node:zlib'

const root = new URL('../', import.meta.url)
const read = path => readFile(new URL(path, root), 'utf8')
const asset = async path => (await read(path)).trim()

const template = await read('src/client.template.js')
// Ядро импортируется тестами как ES-модуль, а в браузерный артефакт
// вставляется внутрь фабрики: там export-инструкции недопустимы.
const spellcore = (await read('src/spellcore.mjs'))
  .replace(/^export\s*\{[^}]*\}\s*;?\s*$/gm, '')
  .trimEnd()
const values = {
  SPELLCORE: spellcore,
  DIC_GZ_BASE64: await asset('assets/ru-dic.gz.b64'),
  AFF_GZ_BASE64: await asset('assets/ru-aff.gz.b64'),
  FREQ_GZ_BASE64: await asset('assets/ru-freq.gz.b64'),
  EN_DIC_GZ_BASE64: await asset('assets/en-forms.gz.b64'),
  EN_FREQ_GZ_BASE64: await asset('assets/en-frequency.gz.b64'),
}

const output = template.replace(/__([A-Z][A-Z0-9_]*)__/g, (placeholder, name) => {
  // __MY_SPELLCHECK_PROBE__ — реальный маркер отладочного контракта, не placeholder.
  return Object.hasOwn(values, name) ? values[name] : placeholder
})
for (const name of Object.keys(values)) {
  if (output.includes(`__${name}__`)) throw new Error(`Template placeholder __${name}__ was not replaced`)
}

// Проверяем, что артефакт как минимум разбирается как JS, а словари
// действительно распаковываются и имеют ожидаемый заголовок .dic.
new Function(output)
for (const name of ['DIC_GZ_BASE64', 'EN_DIC_GZ_BASE64']) {
  const text = gunzipSync(Buffer.from(values[name], 'base64')).toString('utf8')
  const first = text.split(/\r?\n/, 1)[0]
  if (!/^\d+$/.test(first)) throw new Error(`${name}: first line must be a dictionary word count`)
  console.log(`${name}: ${first} entries, ${values[name].length} base64 chars`)
}
for (const name of ['AFF_GZ_BASE64', 'FREQ_GZ_BASE64', 'EN_FREQ_GZ_BASE64']) {
  const text = gunzipSync(Buffer.from(values[name], 'base64')).toString('utf8')
  if (text.length === 0) throw new Error(`${name}: compressed data is empty`)
  console.log(`${name}: ${text.length} chars`)
}
const roundTrip = gunzipSync(gzipSync(Buffer.from('ok'))).toString('utf8')
if (roundTrip !== 'ok') throw new Error('gzip sanity check failed')

await writeFile(new URL('client.js', root), output)
console.log(`client.js: ${output.length} bytes`)
