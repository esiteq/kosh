import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, rmSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  agentInstructions,
  language,
  refreshLanguage,
  renderAsset,
  saveLanguage,
  tr,
} from '../src/i18n.ts'
import { chatTurn } from '../src/intake.ts'
const read = (file: string) => readFileSync(file, 'utf8')
test('English and Ukrainian catalogs cover every reference and preserve markup', () => {
  const en = JSON.parse(read('src/locales/en.json'))
  const uk = JSON.parse(read('src/locales/uk.json'))
  assert.deepEqual(Object.keys(en).sort(), Object.keys(uk).sort())
  for (const key of Object.keys(en)) {
    assert.ok(uk[key].trim() && en[key].trim(), key)
    assert.doesNotMatch(en[key], /[А-Яа-яієїґ]/, key)
    const markup = (s: string) => s.match(/<\/?[a-z]+/g)
    assert.deepEqual(markup(en[key]), markup(uk[key]), key)
  }
  for (const file of [
    ...readdirSync('src')
      .filter((f) => f.endsWith('.ts'))
      .map((f) => 'src/' + f),
    'web/app.js',
    'web/work.js',
  ]) {
    for (const match of read(file).matchAll(/\btr\(['"]([\w.]+)['"]\)/g))
      assert.ok(en[match[1]], file + ' ' + match[1])
  }
})
test('new installation defaults to English, changes persist, prompts and chat follow settings', (ctx) => {
  const dir = mkdtempSync(join(tmpdir(), 'kosh-lang-'))
  ctx.after(() => rmSync(dir, { recursive: true, force: true }))
  refreshLanguage(dir)
  assert.equal(language(), 'en')
  assert.throws(() => saveLanguage(dir, 'de'))
  for (const lang of ['en', 'uk', 'en']) {
    saveLanguage(dir, lang)
    refreshLanguage(dir)
    assert.equal(language(), lang)
    const english = lang === 'en'
    const html = renderAsset('index.html', read('web/index.html'))
    assert.ok(html.includes('lang="' + lang + '"'))
    assert.ok(html.includes(english ? '+ New task' : '+ Нове завдання'))
    assert.doesNotMatch(html, /\{\{/)
    const css = renderAsset('app.css', read('web/app.css'))
    assert.ok(css.includes(english ? "'Code'" : "'Код'"))
    assert.ok(tr('demo').startsWith(english ? 'Add' : 'Додай'))
    for (const role of ['conductor', 'developer', 'reviewer']) {
      const prompt = agentInstructions(read('agents/' + role + '.md'))
      assert.ok(prompt.includes(english ? 'English' : 'Ukrainian'))
      assert.doesNotMatch(prompt, /\{\{/)
    }
    for (const message of [
      'Please create a project called Atlas',
      'Створи проєкт Atlas',
    ]) {
      const turn = chatTurn(dir, { action: 'chat', message, draft: {} })
      assert.equal(turn.draft.name, 'Atlas')
      assert.ok(turn.reply.startsWith(english ? 'What' : 'Яке'))
    }
  }
})
