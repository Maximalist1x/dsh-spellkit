import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { gunzipSync } from 'node:zlib'
import { createEngine, tokenize } from '../src/spellcore.mjs'

const packageUrl = new URL('../', import.meta.url)
const read = path => readFile(new URL(path, packageUrl), 'utf8')
const asset = async path => gunzipSync(Buffer.from((await read(`assets/${path}`)).trim(), 'base64')).toString('utf8')

async function makeEngine(language, extraWords = []) {
  if (language === 'en') {
    return createEngine({
      language,
      dic: await asset('en-forms.gz.b64'),
      aff: '',
      frequency: (await asset('en-frequency.gz.b64')).split('\n').filter(Boolean),
      extraWords,
    })
  }
  return createEngine({
    language: 'ru',
    dic: await asset('ru-dic.gz.b64'),
    aff: await asset('ru-aff.gz.b64'),
    frequency: (await asset('ru-freq.gz.b64')).split('\n').filter(Boolean),
    extraWords,
  })
}

test('package, patch and display metadata use the SpellKit name', async () => {
  const pkg = JSON.parse(await read('package.json'))
  assert.equal(pkg.name, 'dsh-spellkit')
  assert.equal(pkg.version, '3.0.3')
  assert.equal(pkg.repository.url, 'git+https://github.com/Maximalist1x/dsh-spellkit.git')

  const patch = await read('cordis.patch.yml')
  assert.match(patch, /id: spellkit/)
  assert.match(patch, /name: 'dsh-spellkit'/)

  for (const locale of ['en', 'ru', 'zh']) {
    const messages = JSON.parse(await read(`locale/${locale}.json`))
    assert.equal(messages.meta.title, 'SpellKit', locale)
  }

  assert.match(pkg.description, /DeepSeek Harness/)
  const icon = await read('icon.svg')
  assert.equal(icon.includes('aria-label="SpellKit"'), true)
  assert.match(icon, /stroke="#3f7bd9"/, 'plugin icon uses the blue accent of the other plugins')
  assert.doesNotMatch(icon, /#6b7280|#8b93a1/, 'old grey icon strokes are gone')
  assert.notEqual((await read('README.md')).indexOf('# SpellKit'), -1)
})

test('Plugin Market screenshots and raster icons are present and listed', async () => {
  const pkg = JSON.parse(await read('package.json'))
  assert.equal(pkg.files.includes('screenshots.json'), true)
  const manifest = JSON.parse(await read('screenshots.json'))
  assert.ok(Array.isArray(manifest))
  assert.equal(manifest.length, 5)
  for (const path of manifest) {
    assert.match(path, /^assets\/screenshots\/.+\.png$/)
    const bytes = await readFile(new URL(path, packageUrl))
    assert.deepEqual([...bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], path)
    assert.ok(bytes.length > 10_000, path)
  }
  for (const path of ['assets/icon-180.png', 'assets/icon-360.png']) {
    const bytes = await readFile(new URL(path, packageUrl))
    assert.deepEqual([...bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], path)
  }
  assert.equal(pkg.files.includes('README.ru.md'), true)
  const ru = await read('README.ru.md')
  assert.match(ru, /^# SpellKit/m)
  assert.match(ru, /\[English\]\(README\.md\)/)
  assert.match(ru, /demo\.gif/)
  const gif = await readFile(new URL('assets/demo.gif', packageUrl))
  assert.equal(gif.subarray(0, 6).toString('ascii'), 'GIF89a')
  const gifEn = await readFile(new URL('assets/demo-en.gif', packageUrl))
  assert.equal(gifEn.subarray(0, 6).toString('ascii'), 'GIF89a')
  const still = await readFile(new URL('assets/demo-preview.png', packageUrl))
  assert.deepEqual([...still.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10])
  const stillEn = await readFile(new URL('assets/demo-en-preview.png', packageUrl))
  assert.deepEqual([...stillEn.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10])
  assert.match(await read('README.md'), /English-only setup/)
  assert.match(await read('README.md'), /demo-en\.gif/)
  const issueForm = await read('.github/ISSUE_TEMPLATE/bug_report.yml')
  for (const id of ['word', 'language', 'version', 'expected', 'actual', 'steps']) {
    assert.match(issueForm, new RegExp(`id: ${id}`))
  }
  assert.match(issueForm, /Word or phrase/)
  assert.match(issueForm, /SpellKit version/)
  assert.match(issueForm, /Expected behavior/)
  assert.match(issueForm, /Actual behavior/)
  assert.match(await read('README.md'), /Report an issue/)
  assert.match(await read('README.ru.md'), /Сообщите об ошибке/)
})

test('the tokenizer separates Russian and English words and ignores mixed-script tokens', () => {
  const tokens = tokenize('Hello, world! Это тест: «карова» and helo.')
  assert.deepEqual(tokens.map(token => [token.word, token.language]), [
    ['Hello', 'en'],
    ['world', 'en'],
    ['Это', 'ru'],
    ['тест', 'ru'],
    ['карова', 'ru'],
    ['and', 'en'],
    ['helo', 'en'],
  ])
  assert.equal(tokens[0].start, 0)
  assert.equal(tokens[0].end, 5)
  assert.equal(tokenize('смешannoe')[0].language, null)
})

test('Russian checking keeps its previous behaviour after the multilingual core change', async () => {
  const engine = await makeEngine('ru')
  for (const word of ['корова', 'отображение', 'пожалуйста', 'сделать', 'ёжик']) {
    assert.equal(engine.shouldFlag(word), false, word)
  }
  for (const word of ['кэш', 'бандл', 'деплой', 'фича', 'юнит', 'коммит']) {
    assert.equal(engine.shouldFlag(word), false, `loanword must stay unflagged: ${word}`)
  }
  for (const word of ['карова', 'отабражение', 'пажалуйста', 'синию', 'правельно']) {
    assert.equal(engine.shouldFlag(word), true, word)
  }
  assert.equal(engine.suggest('карова')[0].word, 'корова')
  assert.equal(engine.suggest('отабражение')[0].word, 'отображение')
  assert.equal(engine.suggest('пажалуйста')[0].word, 'пожалуйста')
})

test('T9 trusts vowel-like corrections for longer Russian words without relaxing underlining', async () => {
  const engine = await makeEngine('ru')
  for (const [typo, fix] of Object.entries({
    'жераф': 'жираф',
    'валинок': 'валенок',
    'камбаин': 'комбайн',
    'комбаин': 'комбайн',
    'малако': 'молоко',
    'булова': 'булава',
    'булову': 'булаву',
    'Жераф': 'жираф',
    'Комбаин': 'комбайн',
    'Булова': 'булава',
  })) {
    assert.equal(engine.shouldFlag(typo), false, `underline stays conservative for ${typo}`)
    assert.equal(engine.autocorrect(typo)?.toLowerCase(), fix, typo)
  }
  // The relaxed T9 rule must not turn accepted words or the known loanwords
  // into false autocorrections.
  for (const word of [
    'корова', 'жираф', 'валенок',
    // Both are valid Russian words (genitive plural of «борона» and a baron).
    'борон', 'барон',
  ]) {
    assert.equal(engine.check(word), true, `valid word: ${word}`)
    assert.equal(engine.shouldFlag(word), false, `valid word is never underlined: ${word}`)
    assert.equal(engine.autocorrect(word), null, word)
  }
  for (const word of ['деплой', 'бандл', 'кэш', 'фича', 'юнит', 'коммит']) {
    assert.equal(engine.autocorrect(word), null, `loanword must stay untouched: ${word}`)
  }
})

test('T9 fixes Маршалловы by doubling a letter and never shortens surname-like plurals', async () => {
  const engine = await makeEngine('ru')
  assert.equal(engine.check('маршалловы'), true, 'the correct geographical adjective is in the dictionary')
  assert.equal(engine.autocorrect('маршаловы'), 'маршалловы')
  assert.equal(engine.autocorrect('Маршаловы'), 'Маршалловы')
  assert.equal(engine.autocorrect('маршаллов'), null, 'do not delete one of the double letters')
  for (const word of ['ивановы', 'Ивановы', 'сидоровы', 'романовы']) {
    assert.equal(engine.autocorrect(word), null, `surname-like plural must stay untouched: ${word}`)
  }
})

test('English checking accepts common forms and flags common typos', async () => {
  const engine = await makeEngine('en', ['dsh', 'json', 'backend', 'dont'])
  for (const word of [
    'hello', 'world', 'running', 'reprocessing', 'unhappy', 'happily',
    'configurations', 'checked', 'spelling', 'dsh', 'json', 'backend', 'dont',
  ]) {
    assert.equal(engine.check(word), true, `should be accepted: ${word}`)
    assert.equal(engine.shouldFlag(word), false, `should not be underlined: ${word}`)
  }
  // Abbreviations, identifiers and very short tokens are never underlined.
  for (const word of ['API', 'camelCase', 'x']) {
    assert.equal(engine.shouldFlag(word), false, word)
  }
  const expectedSuggestions = {
    helo: 'hello',
    wrold: 'world',
    teh: 'the',
    adress: 'address',
    recieve: 'receive',
    seperate: 'separate',
    enviroment: 'environment',
    goverment: 'government',
    langauge: 'language',
    definately: 'definitely',
    speling: 'spelling',
    thier: 'their',
    freind: 'friend',
    becuase: 'because',
    beutiful: 'beautiful',
    occured: 'occurred',
    untill: 'until',
    windovs: 'windows',
  }
  for (const [typo, fix] of Object.entries(expectedSuggestions)) {
    assert.equal(engine.shouldFlag(typo), true, `should be underlined: ${typo}`)
    assert.equal(engine.suggest(typo)[0].word, fix, `first suggestion for ${typo}`)
  }
})

test('English suggestions are valid dictionary words and never echo the typo', async () => {
  const engine = await makeEngine('en')
  for (const typo of ['helo', 'wrold', 'recieve', 'speling', 'configuraton', 'adress']) {
    for (const suggestion of engine.suggest(typo)) {
      assert.notEqual(suggestion.word.toLowerCase(), typo.toLowerCase())
      assert.equal(engine.check(suggestion.word), true, `${typo} → ${suggestion.word}`)
    }
  }
})

test('autocomplete returns frequent prefix completions and rare dictionary stems', async () => {
  const ru = await makeEngine('ru')
  const en = await makeEngine('en')
  assert.equal(ru.complete('прив', 5)[0], 'привет')
  assert.ok(ru.complete('комб', 5).includes('комбайн'))
  assert.ok(ru.complete('була', 5).includes('булава'))
  assert.equal(ru.complete('пр', 5).length, 5, 'core API accepts a two-letter prefix')
  assert.ok(en.complete('hel', 5).includes('hello'))
  assert.ok(en.complete('wind', 5).includes('windows'))
  assert.equal(en.complete('hello', 5).includes('hello'), false, 'never offers the typed word itself')
  assert.deepEqual(ru.complete('жера', 5), [])
})

test('Host Config exposes volatile checking and T9 switches with the right defaults', { skip: !process.env.DSH_INSTALL_DIR }, async () => {
  let module
  try {
    module = await import('../index.js')
  } catch (error) {
    // A plain Node process cannot read packages inside app.asar; the actual
    // Host process (Electron in Node mode) can, and a source checkout also can.
    if (String(error?.message).includes('schemastery')) return
    throw error
  }
  const schema = module.Config.toJSON()
  const root = schema.refs ? schema.refs[schema.uid] : schema
  const expectedDefaults = {
    checkRussian: true,
    checkEnglish: true,
    autocorrectRussian: true,
    autocorrectEnglish: true,
    autocompleteRussian: false,
    autocompleteEnglish: false,
  }
  for (const [key, defaultValue] of Object.entries(expectedDefaults)) {
    const field = schema.refs ? schema.refs[root.dict[key]] : root.dict[key]
    assert.equal(field.type, 'boolean', key)
    assert.equal(field.meta.default, defaultValue, key)
    assert.equal(field.meta.volatile, true, key)
  }
  assert.deepEqual(module.DEFAULT_HOTKEYS, {
    pause: 'Ctrl+Alt+P',
    toggleT9: 'Ctrl+Alt+T',
    toggleAutocomplete: 'Ctrl+Alt+A',
    toggleSpellcheck: 'Ctrl+Alt+S',
    addWord: 'Ctrl+Alt+D',
    undoAndAdd: 'Ctrl+Alt+Z',
    showStatus: 'Ctrl+Alt+V',
  })
  const hotkeysField = schema.refs ? schema.refs[root.dict.hotkeys] : root.dict.hotkeys
  assert.equal(hotkeysField.type, 'object')
  assert.equal(hotkeysField.meta.volatile, true)
  assert.deepEqual(hotkeysField.meta.default, module.DEFAULT_HOTKEYS)
})

test('client artifact has the renamed ids and no success toast', async () => {
  const client = await read('client.js')
  assert.match(client, /id: 'dsh-spellkit'/)
  assert.match(client, /const HIGHLIGHT_NAME = 'spellkit-error'/)
  assert.match(client, /const NAMESPACE = 'spellkit'/)
  assert.match(client, /const TARGET_KIND = 'spellkitWord'/)
  assert.doesNotMatch(client, /dsh-spellcheck-ru|fixedNotice|notifyFixed|undoLastFix/)
  assert.match(client, /notify\(t\('failed'\)\)/)
})

/**
 * Load the browser artifact into a tiny DOM stub. This exercises the real
 * factory, the embedded dictionary, the right-click target lookup and the
 * context-menu replacement without needing Electron.
 */
async function loadPlugin({
  withComposer = false,
  initialText = 'карова',
  config = {},
  configStatus = 'ready',
  waitWords = ['карова'],
  settingsWritable = true,
  locale = 'ru',
  storedEntries = {},
} = {}) {
  const source = await read('client.js')
  let definition
  let notifyCalls = 0
  let menuRegistration
  let settingsRegistration = null
  let settingsComponent = null
  let registeredLocale
  let menuOpen = null
  let styleElement = null
  let prevented = false
  let pointOffset = 1
  const listeners = new Map()
  const storage = new Map()
  for (const [key, value] of Object.entries(storedEntries)) storage.set(key, value)
  const disposers = []
  const configListeners = new Set()
  const configCalls = []
  const configSnapshot = {
    status: configStatus,
    value: configStatus === 'ready'
      ? {
          checkRussian: true,
          checkEnglish: true,
          autocorrectRussian: true,
          autocorrectEnglish: true,
          autocompleteRussian: false,
          autocompleteEnglish: false,
          hotkeys: {
            pause: 'Ctrl+Alt+P',
            toggleT9: 'Ctrl+Alt+T',
            toggleAutocomplete: 'Ctrl+Alt+A',
            toggleSpellcheck: 'Ctrl+Alt+S',
            addWord: 'Ctrl+Alt+D',
            undoAndAdd: 'Ctrl+Alt+Z',
            showStatus: 'Ctrl+Alt+V',
          },
          ...config,
        }
      : undefined,
    base: undefined,
    user: undefined,
    revision: 1,
    writable: settingsWritable,
  }
  const configForm = {
    getSnapshot: () => configSnapshot,
    subscribe(listener) {
      configListeners.add(listener)
      return () => { configListeners.delete(listener) }
    },
    async set(field, value) {
      configCalls.push([field, value])
      if (configSnapshot.status !== 'ready' || !configSnapshot.writable) return false
      configSnapshot.value = { ...configSnapshot.value, [field]: value }
      configSnapshot.revision += 1
      for (const listener of [...configListeners]) listener()
      return true
    },
  }
  const ReactStub = {
    createElement(type, props, ...children) {
      return {
        type,
        props: props ?? {},
        children: children.flat(Infinity).filter(child => child !== null && child !== undefined && child !== false),
      }
    },
    useState(initial) {
      return [typeof initial === 'function' ? initial() : initial, () => {}]
    },
    useEffect(effect) {
      const cleanup = effect()
      if (typeof cleanup === 'function') disposers.push(cleanup)
    },
  }
  const requireStub = (id) => {
    if (id === 'react') return ReactStub
    throw new Error(`Unexpected client require: ${id}`)
  }

  const textNode = {
    nodeType: 3,
    nodeValue: initialText,
    isConnected: true,
    parentElement: null,
  }
  const rootMarker = {}
  const chatParent = {
    closest(selector) {
      if (selector === '[data-conversation-region="chat"]') return rootMarker
      if (selector === '[data-composer-input]') return null
      return null
    },
  }
  textNode.parentElement = chatParent

  const composerNode = withComposer
    ? {
        nodeType: 3,
        nodeValue: initialText,
        isConnected: true,
        parentElement: null,
      }
    : null
  const composerHost = withComposer
    ? {
        attributes: {},
        getAttribute(name) { return Object.hasOwn(this.attributes, name) ? this.attributes[name] : null },
        setAttribute(name, value) { this.attributes[name] = String(value) },
        removeAttribute(name) { delete this.attributes[name] },
        contains(node) { return node === this || node === composerNode },
        closest(selector) {
          if (selector === '[data-composer-input]') return this
          if (selector === '[data-conversation-region="chat"]') return rootMarker
          return null
        },
        focus() { document.activeElement = this },
      }
    : null
  rootMarker.contains = node => withComposer && node === composerHost
  if (withComposer) {
    composerNode.parentElement = {
      closest(selector) {
        if (selector === '[data-conversation-region="chat"]') return rootMarker
        if (selector === '[data-composer-input]') return composerHost
        return null
      },
    }
  }

  const makeRange = (startNode = null, startOffset = 0, endNode = startNode, endOffset = startOffset) => ({
    startContainer: startNode,
    startOffset,
    endContainer: endNode,
    endOffset,
    get collapsed() {
      return this.startContainer === this.endContainer && this.startOffset === this.endOffset
    },
    setStart(node, offset) {
      this.startContainer = node
      this.startOffset = offset
    },
    setEnd(node, offset) {
      this.endContainer = node
      this.endOffset = offset
    },
    compareBoundaryPoints(how, sourceRange) {
      if (how === 0) return Math.sign(this.startOffset - sourceRange.startOffset)
      if (how === 1) return Math.sign(this.startOffset - sourceRange.endOffset)
      return 0
    },
  })
  const caretRange = makeRange(composerNode ?? textNode, withComposer ? 6 : 0)
  let currentSelectionRange = caretRange
  const selection = {
    rangeCount: withComposer ? 1 : 0,
    getRangeAt(index) {
      if (index !== 0 || this.rangeCount === 0) throw new RangeError('No selection range')
      return currentSelectionRange
    },
    removeAllRanges() {
      this.rangeCount = 0
    },
    addRange(range) {
      currentSelectionRange = range
      this.rangeCount = 1
    },
  }

  const makeElement = (tagName) => {
    const element = {
      tagName,
      nodeType: 1,
      attributes: {},
      children: [],
      childNodes: [],
      style: {},
      hidden: false,
      className: '',
      parentNode: null,
      listeners: {},
      setAttribute(name, value) { this.attributes[name] = String(value) },
      getAttribute(name) { return Object.hasOwn(this.attributes, name) ? this.attributes[name] : null },
      appendChild(child) {
        child.parentNode = this
        this.children.push(child)
        return child
      },
      remove() {
        const parent = this.parentNode
        if (!parent) return
        const index = parent.children.indexOf(this)
        if (index >= 0) parent.children.splice(index, 1)
        this.parentNode = null
      },
      addEventListener(type, handler) { this.listeners[type] = handler },
      contains(node) {
        if (node === this) return true
        return this.children.some(child => (child.contains ? child.contains(node) : child === node))
      },
    }
    element.childNodes = element.children
    Object.defineProperty(element, 'textContent', {
      get() { return this.children.map(child => child.textContent ?? '').join('') },
      set(value) {
        this.children.length = 0
        if (value !== '' && value !== null && value !== undefined) {
          this.children.push({ textContent: String(value) })
        }
      },
    })
    return element
  }
  const body = makeElement('body')
  const document = {
    head: { appendChild(element) { styleElement = element } },
    body,
    activeElement: withComposer ? composerHost : null,
    createElement: makeElement,
    querySelectorAll(selector) {
      if (selector === '[data-conversation-region="chat"]') return [rootMarker]
      if (selector === '[data-composer-input]') return withComposer ? [composerHost] : []
      return []
    },
    createTreeWalker(root, _what, filter) {
      const nodes = root === rootMarker ? [textNode, composerNode].filter(Boolean) : []
      let index = 0
      return {
        nextNode() {
          while (index < nodes.length) {
            const node = nodes[index]
            index += 1
            if (filter.acceptNode(node) === NodeFilter.FILTER_ACCEPT) return node
          }
          return null
        },
      }
    },
    createRange() { return makeRange() },
    addEventListener(type, handler) { listeners.set(type, handler) },
    removeEventListener(type) { listeners.delete(type) },
    caretRangeFromPoint() { return { startContainer: textNode, startOffset: pointOffset } },
    execCommand(command, _ui, value) {
      if (command !== 'insertText' || selection.rangeCount === 0) return false
      const range = selection.getRangeAt(0)
      const node = range.startContainer
      if (!node || node.nodeType !== 3) return false
      const text = node.nodeValue || ''
      const inserted = String(value)
      node.nodeValue = text.slice(0, range.startOffset) + inserted + text.slice(range.endOffset)
      const caret = range.startOffset + inserted.length
      caretRange.startContainer = node
      caretRange.endContainer = node
      caretRange.startOffset = caret
      caretRange.endOffset = caret
      currentSelectionRange = caretRange
      selection.rangeCount = 1
      return true
    },
  }

  class MutationObserver {
    observe() {}
    disconnect() {}
  }

  const CSS = { highlights: new Map() }
  const Node = { TEXT_NODE: 3 }
  const NodeFilter = { SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2 }
  const Range = { START_TO_START: 0, START_TO_END: 1 }
  const window = {
    __ModuleLoader__: {
      load(value) { definition = value },
    },
    localStorage: {
      getItem(key) { return storage.has(key) ? storage.get(key) : null },
      setItem(key, value) { storage.set(key, String(value)) },
      removeItem(key) { storage.delete(key) },
    },
    Highlight: class {
      constructor(...ranges) { this.ranges = ranges }
    },
    setTimeout(callback) { return setTimeout(callback, 0) },
    clearTimeout(handle) { clearTimeout(handle) },
    atob(value) { return Buffer.from(value, 'base64').toString('binary') },
    getSelection() { return selection },
  }
  const quietConsole = process.env.DEBUG_SPELLCHECK
    ? console
    : { info() {}, warn() {}, error() {} }

  // The script is a classic browser script, not an ES module. Passing its
  // expected browser globals as function parameters keeps this test isolated
  // from the Node global object.
  const run = new Function(
    'window', 'document', 'CSS', 'MutationObserver', 'Node', 'NodeFilter', 'Range', 'console', 'atob',
    source,
  )
  run(window, document, CSS, MutationObserver, Node, NodeFilter, Range, quietConsole, window.atob)

  assert.equal(definition.id, 'dsh-spellkit')
  const plugin = definition.factory(requireStub)
  assert.deepEqual(plugin.inject, ['contextMenus', 'locale', 'slots', 'configForms'])

  const ctx = {
    locale: {
      bind(namespace) {
        assert.equal(namespace, 'spellkit')
        return key => registeredLocale[key]
      },
      register(namespace, messages) {
        assert.equal(namespace, 'spellkit')
        registeredLocale = messages[locale] ?? messages.ru
        return () => {}
      },
    },
    contextMenus: {
      register(registration) {
        menuRegistration = registration
        return () => {}
      },
      open(target, point) {
        menuOpen = { target, point }
      },
      notify() { notifyCalls += 1 },
    },
    configForms: {
      get(namespace) {
        assert.equal(namespace, 'spellkit')
        return configForm
      },
    },
    slots: {
      inject(name, callback) {
        assert.equal(name, 'plugins.bundle.config')
        return callback()
      },
      register(registration, component) {
        settingsRegistration = registration
        settingsComponent = component
        return () => {
          settingsRegistration = null
          settingsComponent = null
        }
      },
    },
    effect(callback) {
      const dispose = callback()
      if (typeof dispose === 'function') disposers.push(dispose)
      return () => {}
    },
  }
  plugin.apply(ctx)

  for (let attempt = 0; attempt < 400; attempt += 1) {
    await new Promise(resolve => setTimeout(resolve, 10))
    const loading = waitWords.some(word => menuRegistration.resolve({ word })
      .some(action => action.id === 'loading'))
    if (!loading) break
  }
  await new Promise(resolve => setTimeout(resolve, 20))

  return {
    storage,
    get notifyCalls() { return notifyCalls },
    get styleElement() { return styleElement },
    get menuRegistration() { return menuRegistration },
    get settingsRegistration() { return settingsRegistration },
    get settingsComponent() { return settingsComponent },
    get configForm() { return configForm },
    get configSnapshot() { return configSnapshot },
    get configCalls() { return configCalls },
    get completionElement() {
      return body.children.find(element => element.attributes
        && Object.hasOwn(element.attributes, 'data-my-spellcheck-completion')) ?? null
    },
    get completionOpen() {
      const element = this.completionElement
      return Boolean(element && !element.hidden)
    },
    get completionItems() {
      const element = this.completionElement
      return element ? element.children.map(item => item.textContent) : []
    },
    get completionSelected() {
      const element = this.completionElement
      if (!element) return -1
      return element.children.findIndex(item => item.attributes['aria-selected'] === 'true')
    },
    get statusElement() {
      return body.children.find(element => element.className === 'my-spellcheck-status') ?? null
    },
    get statusText() {
      return this.statusElement?.textContent ?? ''
    },
    clickCompletion(index) {
      const element = this.completionElement
      const item = element?.children[index]
      item?.listeners.mousedown?.({ preventDefault() {} })
    },
    inputEvent() {
      listeners.get('input')?.({ target: composerHost, isComposing: false })
    },
    renderSettings(props = {}) {
      assert.ok(settingsComponent, 'settings page should be registered')
      return settingsComponent({ t: key => registeredLocale[key], ...props })
    },
    get menuOpen() { return menuOpen },
    get prevented() { return prevented },
    get textNode() { return textNode },
    get composerNode() { return composerNode },
    get composerHost() { return composerHost },
    get highlightedRanges() {
      return CSS.highlights.get('spellkit-error')?.ranges ?? []
    },
    get highlightedWords() {
      return this.highlightedRanges.map(range => range.startContainer.nodeValue.slice(range.startOffset, range.endOffset))
    },
    pointerDown(event) { listeners.get('pointerdown')(event) },
    keyDown(overrides = {}) {
      const event = {
        key: '',
        code: '',
        target: composerHost,
        isComposing: false,
        keyCode: 0,
        repeat: false,
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        shiftKey: false,
        defaultPrevented: false,
        preventDefault() { this.defaultPrevented = true; prevented = true },
        stopPropagation() {},
        ...overrides,
      }
      listeners.get('keydown')?.(event)
      // The plugin deliberately does not preventDefault for space/Enter:
      // simulate the browser's normal insertion at the resulting caret.
      if (!event.defaultPrevented && withComposer
        && (event.key === ' ' || event.key === 'Enter') && selection.rangeCount > 0) {
        const range = selection.getRangeAt(0)
        if (range.collapsed && range.startContainer === composerNode) {
          const inserted = event.key === ' ' ? ' ' : '\n'
          const text = composerNode.nodeValue || ''
          composerNode.nodeValue = text.slice(0, range.startOffset) + inserted + text.slice(range.startOffset)
          const caret = range.startOffset + inserted.length
          caretRange.startContainer = composerNode
          caretRange.endContainer = composerNode
          caretRange.startOffset = caret
          caretRange.endOffset = caret
          currentSelectionRange = caretRange
          selection.rangeCount = 1
        }
      }
      // Tab does not insert a character; it moves focus out of the composer.
      if (!event.defaultPrevented && withComposer && event.key === 'Tab') {
        document.activeElement = null
        listeners.get('focusout')?.()
      }
      return event
    },
    selectionChanged() { listeners.get('selectionchange')?.() },
    focusOut() { listeners.get('focusout')?.() },
    setCaret(node, offset) {
      selection.rangeCount = 1
      caretRange.startContainer = node
      caretRange.endContainer = node
      caretRange.startOffset = offset
      caretRange.endOffset = offset
      currentSelectionRange = caretRange
    },
    setActiveElement(element) { document.activeElement = element },
    setPointOffset(offset) { pointOffset = offset },
    setText(node, value) { node.nodeValue = value },
    setPrevented(value) { prevented = value },
    dispose() {
      for (const dispose of disposers.reverse()) dispose()
    },
  }
}

test('underline uses only a wavy line and a successful replacement is silent', async () => {
  const harness = await loadPlugin()
  try {
    const css = harness.styleElement.textContent
    const highlightRule = css.match(/::highlight\([^)]*\)\s*\{[^}]*\}/)?.[0] ?? ''
    assert.match(highlightRule, /text-decoration-line:\s*underline/)
    assert.match(highlightRule, /text-decoration-style:\s*wavy/)
    assert.match(highlightRule, /text-decoration-color:\s*#ff0000/)
    assert.doesNotMatch(highlightRule, /background(?:-color)?\s*:/i)
    assert.match(css, /\.my-spellcheck-settings\b/)
    assert.match(css, /\.my-spellcheck-switch\b/)

    harness.pointerDown({
      button: 2,
      clientX: 10,
      clientY: 10,
      preventDefault() { harness.setPrevented(true) },
    })
    assert.equal(harness.prevented, true)
    assert.equal(harness.menuOpen.target.kind, 'spellkitWord')
    assert.equal(harness.menuOpen.target.value.word, 'карова')

    const actions = harness.menuRegistration.resolve(harness.menuOpen.target.value)
    assert.equal(actions[0].label, 'Заменить на')
    const replacement = actions.find(action => action.id.startsWith('apply-'))
    assert.ok(replacement, 'the dictionary should offer a replacement for «карова»')
    assert.equal(replacement.label, 'корова')

    replacement.run()
    assert.equal(harness.textNode.nodeValue, 'корова')
    assert.equal(harness.notifyCalls, 0, 'a successful replacement must show no notification')
  } finally {
    harness.dispose()
  }
})

test('the word under the composer caret is skipped until the caret leaves it', async () => {
  const harness = await loadPlugin({ withComposer: true })
  const waitForScan = () => new Promise(resolve => setTimeout(resolve, 25))
  const composerIsHighlighted = () => harness.highlightedRanges
    .some(range => range.startContainer === harness.composerNode)

  try {
    // Caret at the end of the word being typed: the word is not finished yet.
    assert.equal(composerIsHighlighted(), false)
    assert.equal(harness.highlightedRanges.length, 1, 'the chat transcript is still checked')

    // A space moves the caret past the word, so the completed word is checked.
    harness.setText(harness.composerNode, 'карова ')
    harness.setCaret(harness.composerNode, 7)
    harness.selectionChanged()
    await waitForScan()
    assert.equal(composerIsHighlighted(), true)

    // The same text, but the caret is back inside the word: hide its underline
    // immediately instead of serving the stale cached ranges.
    harness.setCaret(harness.composerNode, 3)
    harness.selectionChanged()
    await waitForScan()
    assert.equal(composerIsHighlighted(), false)

    // Leaving the composer also ends the "still typing" state even though the
    // selection object still points at the same word.
    harness.setActiveElement(null)
    harness.focusOut()
    await waitForScan()
    assert.equal(composerIsHighlighted(), true)
  } finally {
    harness.dispose()
  }
})

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

async function waitFor(predicate, timeout = 3000) {
  const started = Date.now()
  while (!predicate()) {
    if (Date.now() - started > timeout) throw new Error('Timed out waiting for plugin state')
    await sleep(10)
  }
}

function findAll(node, predicate, found = []) {
  if (node === null || typeof node !== 'object') return found
  if (node.props && predicate(node)) found.push(node)
  for (const child of node.children ?? []) findAll(child, predicate, found)
  return found
}

function textOf(node) {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (node === null || typeof node !== 'object') return ''
  return (node.children ?? []).map(textOf).join(' ')
}

function switchFor(tree, field) {
  const row = findAll(tree, node => node.props?.['data-spellcheck-setting'] === field)[0]
  assert.ok(row, `settings row ${field} should exist`)
  return findAll(row, node => node.props?.role === 'switch')[0]
}

test('English words are underlined and right-click offers the best replacement', async () => {
  const harness = await loadPlugin({ initialText: 'helo', waitWords: ['карова', 'helo'], locale: 'en' })
  try {
    await waitFor(() => harness.highlightedWords.includes('helo'))
    assert.deepEqual(harness.highlightedWords, ['helo'])

    harness.pointerDown({
      button: 2,
      clientX: 10,
      clientY: 10,
      preventDefault() { harness.setPrevented(true) },
    })
    assert.equal(harness.prevented, true)
    assert.equal(harness.menuOpen.target.value.word, 'helo')
    const actions = harness.menuRegistration.resolve(harness.menuOpen.target.value)
    assert.equal(actions[0].label, 'Replace with')
    const replacement = actions.find(action => action.id === 'apply-0')
    assert.equal(replacement.label, 'hello')

    replacement.run()
    assert.equal(harness.textNode.nodeValue, 'hello')
    assert.equal(harness.notifyCalls, 0)
  } finally {
    harness.dispose()
  }
})

test('the English and Russian switches change underlining live and can turn both checks off', async () => {
  const harness = await loadPlugin({
    initialText: 'карова helo',
    waitWords: ['карова', 'helo'],
  })
  try {
    await waitFor(() => ['карова', 'helo'].every(word => harness.highlightedWords.includes(word)))
    assert.deepEqual([...harness.highlightedWords].sort(), ['helo', 'карова'].sort())

    await harness.configForm.set('checkEnglish', false)
    await waitFor(() => !harness.highlightedWords.includes('helo'))
    assert.deepEqual(harness.highlightedWords, ['карова'])

    // A disabled language is not underlined and opens no replacement menu.
    harness.setPointOffset(8)
    harness.pointerDown({
      button: 2,
      clientX: 10,
      clientY: 10,
      preventDefault() { harness.setPrevented(true) },
    })
    assert.equal(harness.menuOpen, null)

    await harness.configForm.set('checkRussian', false)
    await waitFor(() => harness.highlightedWords.length === 0)

    await harness.configForm.set('checkEnglish', true)
    await waitFor(() => harness.highlightedWords.includes('helo'))
    assert.deepEqual(harness.highlightedWords, ['helo'])

    await harness.configForm.set('checkEnglish', false)
    await waitFor(() => harness.highlightedWords.length === 0)
    assert.equal(harness.highlightedWords.length, 0)
  } finally {
    harness.dispose()
  }
})

test('the Plugins page exposes six localized switches and saves each independently', async () => {
  const harness = await loadPlugin({
    initialText: 'карова helo',
    waitWords: ['карова', 'helo'],
  })
  try {
    const registration = harness.settingsRegistration
    assert.equal(registration.name, 'plugins.bundle.config')
    assert.equal(registration.key, 'dsh-spellkit')
    assert.equal(registration.locale, 'spellkit')

    const first = harness.renderSettings()
    assert.equal(first.props.className, 'my-spellcheck-settings')
    assert.match(textOf(first), /Языки проверки/)
    assert.match(textOf(first), /Автоисправление Т9/)
    assert.match(textOf(first), /Автодополнение/)
    const switches = findAll(first, node => node.props.role === 'switch')
    assert.equal(switches.length, 6)
    assert.deepEqual(switches.map(node => node.props['aria-label']), [
      'Русский', 'Английский', 'Т9: русский', 'Т9: английский',
      'Автодополнение: русский', 'Автодополнение: английский',
    ])
    assert.deepEqual(switches.map(node => node.props['aria-checked']), [true, true, true, true, false, false])
    assert.deepEqual(switches.map(node => node.props.disabled), [false, false, false, false, false, false])

    const toggleSetting = async (field, expected) => {
      switchFor(harness.renderSettings(), field).props.onClick()
      await waitFor(() => harness.configSnapshot.value[field] === expected)
      assert.deepEqual(harness.configCalls.at(-1), [field, expected])
    }

    // T9 is enabled by default and saved independently for each language.
    await toggleSetting('autocorrectEnglish', false)
    await toggleSetting('autocorrectRussian', false)
    const t9Off = harness.renderSettings()
    assert.equal(switchFor(t9Off, 'autocorrectRussian').props['aria-checked'], false)
    assert.equal(switchFor(t9Off, 'autocorrectEnglish').props['aria-checked'], false)
    await toggleSetting('autocorrectEnglish', true)
    await toggleSetting('autocorrectRussian', true)

    // Autocomplete is off by default.
    await toggleSetting('autocompleteEnglish', true)
    await toggleSetting('autocompleteRussian', true)

    const allOn = harness.renderSettings()
    assert.equal(switchFor(allOn, 'autocompleteRussian').props['aria-checked'], true)
    assert.equal(switchFor(allOn, 'autocompleteEnglish').props['aria-checked'], true)
    switchFor(allOn, 'checkEnglish').props.onClick()
    await waitFor(() => harness.configSnapshot.value.checkEnglish === false)
    assert.deepEqual(harness.configCalls.at(-1), ['checkEnglish', false])
    await waitFor(() => !harness.highlightedWords.includes('helo'))
    assert.deepEqual(harness.highlightedWords, ['карова'])

    const second = harness.renderSettings()
    assert.equal(switchFor(second, 'checkRussian').props['aria-checked'], true)
    assert.equal(switchFor(second, 'checkEnglish').props['aria-checked'], false)
    // T9 cannot be used while checking that language is off, but its saved
    // value stays true and the Russian T9 switch remains usable.
    assert.equal(switchFor(second, 'autocorrectEnglish').props['aria-checked'], true)
    assert.equal(switchFor(second, 'autocorrectEnglish').props.disabled, true)
    assert.equal(switchFor(second, 'autocorrectRussian').props.disabled, false)
    assert.equal(switchFor(second, 'autocompleteEnglish').props['aria-checked'], true)
    assert.equal(switchFor(second, 'autocompleteEnglish').props.disabled, true)
    assert.equal(switchFor(second, 'autocompleteRussian').props.disabled, false)
    assert.match(textOf(second), /Сначала включите проверку этого языка/)

    // An unavailable settings service disables the controls and explains why.
    harness.configSnapshot.status = 'unavailable'
    harness.configSnapshot.writable = false
    harness.configSnapshot.value = undefined
    const unavailable = harness.renderSettings()
    assert.match(textOf(unavailable), /Настройки проверки недоступны/)
    for (const node of findAll(unavailable, child => child.props.role === 'switch')) {
      assert.equal(node.props.disabled, true)
    }
  } finally {
    harness.dispose()
  }
})

test('a saved language preference is applied when the plugin starts', async () => {
  const harness = await loadPlugin({
    initialText: 'карова helo',
    config: { checkEnglish: false },
    waitWords: ['карова', 'helo'],
  })
  try {
    await waitFor(() => harness.highlightedWords.includes('карова'))
    assert.deepEqual(harness.highlightedWords, ['карова'])
    assert.equal(harness.menuRegistration.resolve({ word: 'helo' }).length, 0)
    const html = harness.renderSettings()
    assert.equal(switchFor(html, 'checkEnglish').props['aria-checked'], false)
    assert.equal(switchFor(html, 'autocorrectEnglish').props.disabled, true)
  } finally {
    harness.dispose()
  }
})

test('autocomplete is off by default, appears after three letters and accepts with Enter', async () => {
  const harness = await loadPlugin({
    withComposer: true,
    initialText: '',
    waitWords: ['карова', 'helo'],
  })
  try {
    harness.setText(harness.composerNode, 'hel')
    harness.setCaret(harness.composerNode, 3)
    harness.selectionChanged()
    await sleep(40)
    assert.equal(harness.completionOpen, false, 'autocomplete must be opt-in')

    await harness.configForm.set('autocompleteEnglish', true)
    harness.selectionChanged()
    await waitFor(() => harness.completionOpen)
    assert.deepEqual(harness.completionItems.slice(0, 2), ['help', 'hello'])
    assert.equal(harness.completionSelected, 0, 'an incomplete word preselects its first completion')

    harness.keyDown({ key: 'ArrowDown' })
    assert.equal(harness.completionSelected, 1)
    const enter = harness.keyDown({ key: 'Enter' })
    assert.equal(enter.defaultPrevented, true)
    assert.equal(harness.composerNode.nodeValue, 'hello')
    assert.equal(harness.completionOpen, false)

    // The next Enter is no longer owned by the popup.
    const nextEnter = harness.keyDown({ key: 'Enter' })
    assert.equal(nextEnter.defaultPrevented, false)
    assert.equal(harness.composerNode.nodeValue, 'hello\n')
  } finally {
    harness.dispose()
  }
})

test('autocomplete hides the list for an already valid word and keeps Enter for sending', async () => {
  const harness = await loadPlugin({
    withComposer: true,
    initialText: '',
    waitWords: ['карова', 'helo'],
    config: { autocompleteEnglish: true },
  })
  const openFor = async (text) => {
    harness.setText(harness.composerNode, text)
    harness.setCaret(harness.composerNode, text.length)
    harness.selectionChanged()
    await waitFor(() => harness.completionOpen)
  }
  try {
    harness.setText(harness.composerNode, 'help')
    harness.setCaret(harness.composerNode, 4)
    harness.selectionChanged()
    await sleep(50)
    assert.equal(harness.completionOpen, false, 'a complete word must not leave an unselected list open')
    const enter = harness.keyDown({ key: 'Enter' })
    assert.equal(enter.defaultPrevented, false, 'Enter still sends when the word is already valid')
    assert.equal(harness.completionOpen, false)
    assert.equal(harness.composerNode.nodeValue, 'help\n')

    await openFor('hel')
    const tab = harness.keyDown({ key: 'Tab' })
    assert.equal(tab.defaultPrevented, true)
    assert.equal(harness.composerNode.nodeValue, 'help')
    assert.equal(harness.completionOpen, false)

    await openFor('hel')
    harness.clickCompletion(1)
    assert.equal(harness.composerNode.nodeValue, 'hello')
    assert.equal(harness.completionOpen, false)

    await openFor('hel')
    const escape = harness.keyDown({ key: 'Escape' })
    assert.equal(escape.defaultPrevented, true)
    assert.equal(harness.completionOpen, false)
    assert.equal(harness.composerNode.nodeValue, 'hel')
  } finally {
    harness.dispose()
  }
})

test('a visible autocomplete list always has its most popular suggestion preselected', async () => {
  const harness = await loadPlugin({
    withComposer: true,
    initialText: '',
    waitWords: ['карова', 'helo'],
    config: { autocompleteEnglish: true, autocompleteRussian: true },
  })
  const expectPreselected = async (text, expectedFirst) => {
    harness.setText(harness.composerNode, text)
    harness.setCaret(harness.composerNode, text.length)
    harness.selectionChanged()
    await waitFor(() => harness.completionOpen
      && harness.completionItems[0] === expectedFirst
      && harness.completionSelected === 0)
    assert.equal(harness.completionSelected, 0, text)
    assert.equal(harness.completionItems[0], expectedFirst, text)
  }
  try {
    await expectPreselected('hel', 'help')
    await expectPreselected('helpi', 'helping')
    await expectPreselected('windo', 'window')
    await expectPreselected('прив', 'привет')
    await expectPreselected('комб', 'комбинация')
  } finally {
    harness.dispose()
  }
})

test('autocomplete and T9 coexist, with autocomplete accepting first and T9 still handling boundaries', async () => {
  const harness = await loadPlugin({
    withComposer: true,
    initialText: '',
    waitWords: ['карова', 'helo'],
    config: { autocompleteEnglish: true, autocorrectEnglish: true },
  })
  try {
    harness.setText(harness.composerNode, 'hel')
    harness.setCaret(harness.composerNode, 3)
    harness.selectionChanged()
    await waitFor(() => harness.completionOpen)
    harness.keyDown({ key: 'Enter' })
    assert.equal(harness.composerNode.nodeValue, 'help', 'the selected completion wins over T9')
    assert.equal(harness.completionOpen, false)

    // A typo with no prefix completion still reaches T9 at the word boundary.
    harness.setText(harness.composerNode, 'adress')
    harness.setCaret(harness.composerNode, 6)
    harness.selectionChanged()
    await sleep(40)
    assert.equal(harness.completionOpen, false)
    harness.keyDown({ key: ' ' })
    assert.equal(harness.composerNode.nodeValue, 'address ')

    // Russian autocomplete is independent from English.
    harness.setText(harness.composerNode, 'прив')
    harness.setCaret(harness.composerNode, 4)
    harness.selectionChanged()
    await sleep(40)
    assert.equal(harness.completionOpen, false)
    await harness.configForm.set('autocompleteRussian', true)
    harness.selectionChanged()
    await waitFor(() => harness.completionOpen)
    assert.equal(harness.completionItems[0], 'привет')
    assert.equal(harness.completionSelected, 0)
    harness.keyDown({ key: 'Enter' })
    assert.equal(harness.composerNode.nodeValue, 'привет')

    // Turning the language check off disables its completion too.
    await harness.configForm.set('checkRussian', false)
    harness.setText(harness.composerNode, 'прив')
    harness.setCaret(harness.composerNode, 4)
    harness.selectionChanged()
    await sleep(40)
    assert.equal(harness.completionOpen, false)
  } finally {
    harness.dispose()
  }
})

test('T9 is enabled by default and corrects a finished English word after a space', async () => {
  const harness = await loadPlugin({
    withComposer: true,
    initialText: 'helo',
    waitWords: ['карова', 'helo'],
  })
  try {
    harness.setCaret(harness.composerNode, 4)
    harness.keyDown({ key: ' ' })
    assert.equal(harness.composerNode.nodeValue, 'hello ', 'T9 must be on by default')

    harness.setText(harness.composerNode, 'windovs')
    harness.setCaret(harness.composerNode, 7)
    harness.keyDown({ key: ' ' })
    assert.equal(harness.composerNode.nodeValue, 'windows ')
    assert.equal(harness.notifyCalls, 0, 'automatic replacement is silent')

    await harness.configForm.set('autocorrectEnglish', false)
    harness.setText(harness.composerNode, 'helo')
    harness.setCaret(harness.composerNode, 4)
    harness.keyDown({ key: ' ' })
    assert.equal(harness.composerNode.nodeValue, 'helo ', 'T9 can still be turned off')
  } finally {
    harness.dispose()
  }
})

test('T9 works per language, only at a finished word, and for both space and newline', async () => {
  const harness = await loadPlugin({
    withComposer: true,
    initialText: '',
    waitWords: ['карова', 'helo'],
    config: { autocorrectEnglish: true, autocorrectRussian: false },
  })
  try {
    // A caret inside the word is not a word boundary: no correction yet.
    harness.setText(harness.composerNode, 'helo')
    harness.setCaret(harness.composerNode, 2)
    harness.keyDown({ key: ' ' })
    assert.equal(harness.composerNode.nodeValue, 'he lo')

    // A completed English typo is corrected before the space is inserted.
    harness.setText(harness.composerNode, 'adress')
    harness.setCaret(harness.composerNode, 6)
    harness.keyDown({ key: ' ' })
    assert.equal(harness.composerNode.nodeValue, 'address ')

    // The English switch does not enable Russian autocorrection.
    harness.setText(harness.composerNode, 'карова')
    harness.setCaret(harness.composerNode, 6)
    harness.keyDown({ key: ' ' })
    assert.equal(harness.composerNode.nodeValue, 'карова ')

    // Russian T9 is independent; Enter inserts a newline after the correction.
    await harness.configForm.set('autocorrectRussian', true)
    harness.setText(harness.composerNode, 'карова')
    harness.setCaret(harness.composerNode, 6)
    harness.keyDown({ key: 'Enter' })
    assert.equal(harness.composerNode.nodeValue, 'корова\n')

    // These common typos are too rare for the conservative underline
    // threshold, but T9 confidently corrects vowel-like substitutions.
    harness.setText(harness.composerNode, 'жераф')
    harness.setCaret(harness.composerNode, 5)
    harness.keyDown({ key: ' ' })
    assert.equal(harness.composerNode.nodeValue, 'жираф ')
    harness.setText(harness.composerNode, 'валинок')
    harness.setCaret(harness.composerNode, 7)
    harness.keyDown({ key: ' ' })
    assert.equal(harness.composerNode.nodeValue, 'валенок ')
    for (const [typo, fix] of [
      ['камбаин', 'комбайн'], ['комбаин', 'комбайн'], ['малако', 'молоко'], ['булова', 'булава'],
    ]) {
      harness.setText(harness.composerNode, typo)
      harness.setCaret(harness.composerNode, typo.length)
      harness.keyDown({ key: ' ' })
      assert.equal(harness.composerNode.nodeValue, `${fix} `, typo)
    }
    harness.setText(harness.composerNode, 'Жераф')
    harness.setCaret(harness.composerNode, 5)
    harness.keyDown({ key: ' ' })
    assert.equal(harness.composerNode.nodeValue, 'Жираф ')

    // A geographical name must gain its second «л», not lose its final «ы».
    harness.setText(harness.composerNode, 'маршаловы')
    harness.setCaret(harness.composerNode, 9)
    harness.keyDown({ key: ' ' })
    assert.equal(harness.composerNode.nodeValue, 'маршалловы ')
    harness.setText(harness.composerNode, 'Маршаловы')
    harness.setCaret(harness.composerNode, 9)
    harness.keyDown({ key: ' ' })
    assert.equal(harness.composerNode.nodeValue, 'Маршалловы ')
    harness.setText(harness.composerNode, 'ивановы')
    harness.setCaret(harness.composerNode, 7)
    harness.keyDown({ key: ' ' })
    assert.equal(harness.composerNode.nodeValue, 'ивановы ', 'surname-like plural is not shortened')

    // Sentence-case is preserved.
    harness.setText(harness.composerNode, 'Teh')
    harness.setCaret(harness.composerNode, 3)
    harness.keyDown({ key: ' ' })
    assert.equal(harness.composerNode.nodeValue, 'The ')

    // A known English technical term is accepted and not auto-replaced.
    harness.setText(harness.composerNode, 'backend')
    harness.setCaret(harness.composerNode, 7)
    harness.keyDown({ key: ' ' })
    assert.equal(harness.composerNode.nodeValue, 'backend ')

    // With English checking off, its T9 switch has no effect even if saved on.
    await harness.configForm.set('checkEnglish', false)
    harness.setText(harness.composerNode, 'helo')
    harness.setCaret(harness.composerNode, 4)
    harness.keyDown({ key: ' ' })
    assert.equal(harness.composerNode.nodeValue, 'helo ')
  } finally {
    harness.dispose()
  }
})

test('Tab finishes the word: T9 corrects it and spellcheck resumes after focus leaves', async () => {
  const t9 = await loadPlugin({
    withComposer: true,
    initialText: 'helo',
    waitWords: ['карова', 'helo'],
    config: { autocorrectEnglish: true },
  })
  try {
    t9.setCaret(t9.composerNode, 4)
    t9.keyDown({ key: 'Tab' })
    assert.equal(t9.composerNode.nodeValue, 'hello', 'Tab corrects without inserting a character')
  } finally {
    t9.dispose()
  }

  const spellcheck = await loadPlugin({
    withComposer: true,
    initialText: 'карова',
    waitWords: ['карова', 'helo'],
    config: { autocorrectRussian: false, autocorrectEnglish: false },
  })
  try {
    spellcheck.setCaret(spellcheck.composerNode, 6)
    spellcheck.keyDown({ key: 'Tab' })
    assert.equal(spellcheck.composerNode.nodeValue, 'карова', 'T9 is disabled for this scenario')
    // Tab moved focus out; focusout triggers a scan and the finished word is underlined.
    await waitFor(() => spellcheck.highlightedRanges
      .some(range => range.startContainer === spellcheck.composerNode))
  } finally {
    spellcheck.dispose()
  }
})

test('T9 never edits the chat transcript', async () => {
  const harness = await loadPlugin({
    initialText: 'helo',
    waitWords: ['карова', 'helo'],
    config: { autocorrectEnglish: true },
  })
  try {
    harness.keyDown({ key: ' ' })
    assert.equal(harness.textNode.nodeValue, 'helo')
  } finally {
    harness.dispose()
  }
})

test('default hotkeys pause all checks, toggle T9 and spellcheck, and show the full status', async () => {
  const harness = await loadPlugin({
    withComposer: true,
    initialText: 'карова helo',
    waitWords: ['карова', 'helo'],
  })
  const press = (code, key) => harness.keyDown({ key, code, ctrlKey: true, altKey: true })
  try {
    await waitFor(() => ['карова', 'helo'].every(word => harness.highlightedWords.includes(word)))

    press('KeyP', 'p')
    await waitFor(() => harness.highlightedWords.length === 0)
    assert.match(harness.statusText, /Пауза всех проверок/)
    harness.setText(harness.composerNode, 'helo')
    harness.setCaret(harness.composerNode, 4)
    harness.keyDown({ key: ' ' })
    assert.equal(harness.composerNode.nodeValue, 'helo ', 'T9 is paused during the master pause')

    press('KeyV', 'v')
    assert.match(harness.statusText, /Статус SpellKit/)
    assert.match(harness.statusText, /Т9: RU выкл · EN выкл/)

    press('KeyP', 'p')
    await waitFor(() => ['карова', 'helo'].every(word => harness.highlightedWords.includes(word)))
    press('KeyV', 'v')
    assert.match(harness.statusText, /Т9: RU вкл · EN вкл/)

    press('KeyT', 't')
    assert.match(harness.statusText, /Т9 выключен/)
    harness.setText(harness.composerNode, 'helo')
    harness.setCaret(harness.composerNode, 4)
    harness.keyDown({ key: ' ' })
    assert.equal(harness.composerNode.nodeValue, 'helo ', 'T9 is off for the session')
    press('KeyT', 't')
    assert.match(harness.statusText, /Т9 включён/)
    harness.setText(harness.composerNode, 'helo')
    harness.setCaret(harness.composerNode, 4)
    harness.keyDown({ key: ' ' })
    assert.equal(harness.composerNode.nodeValue, 'hello ')

    press('KeyS', 's')
    await waitFor(() => harness.highlightedWords.length === 0)
    assert.match(harness.statusText, /Проверка орфографии выключена/)
    harness.setText(harness.composerNode, 'жераф')
    harness.setCaret(harness.composerNode, 5)
    harness.keyDown({ key: ' ' })
    assert.equal(harness.composerNode.nodeValue, 'жираф ', 'T9 still works while only spellcheck is toggled off')
    press('KeyS', 's')
    await waitFor(() => harness.highlightedWords.length > 0)
  } finally {
    harness.dispose()
  }
})

test('hotkeys are configurable through Config and the settings page lists all actions', async () => {
  const harness = await loadPlugin({
    withComposer: true,
    initialText: 'карова helo',
    waitWords: ['карова', 'helo'],
  })
  try {
    await waitFor(() => harness.highlightedWords.length > 0)
    const first = harness.renderSettings()
    assert.match(textOf(first), /Горячие клавиши/)
    assert.match(textOf(first), /Ctrl\+Alt\+P/)
    assert.match(textOf(first), /Ctrl\+Alt\+V/)
    const editors = findAll(first, node => node.props
      && Object.hasOwn(node.props, 'data-spellkit-hotkey-editor'))
    assert.equal(editors.length, 7)
    assert.equal(textOf(editors.find(node => node.props['data-spellkit-hotkey-editor'] === 'pause')), 'Ctrl+Alt+P')

    const changed = {
      ...harness.configSnapshot.value.hotkeys,
      pause: 'Ctrl+Alt+M',
      showStatus: 'Ctrl+Alt+B',
    }
    await harness.configForm.set('hotkeys', changed)
    const settingsAfter = harness.renderSettings()
    assert.match(textOf(settingsAfter), /Ctrl\+Alt\+M/)
    assert.match(textOf(settingsAfter), /Ctrl\+Alt\+B/)

    // The old pause shortcut no longer acts; the configured one does.
    harness.keyDown({ key: 'p', code: 'KeyP', ctrlKey: true, altKey: true })
    await sleep(40)
    assert.ok(harness.highlightedWords.length > 0)
    harness.keyDown({ key: 'm', code: 'KeyM', ctrlKey: true, altKey: true })
    await waitFor(() => harness.highlightedWords.length === 0)
    assert.match(harness.statusText, /Пауза всех проверок/)
    harness.keyDown({ key: 'm', code: 'KeyM', ctrlKey: true, altKey: true })
    await waitFor(() => harness.highlightedWords.length > 0)
    harness.keyDown({ key: 'b', code: 'KeyB', ctrlKey: true, altKey: true })
    assert.match(harness.statusText, /Статус SpellKit/)
  } finally {
    harness.dispose()
  }
})

test('Ctrl+Alt+D adds the current word to the dictionary and T9 stops changing it', async () => {
  const harness = await loadPlugin({
    withComposer: true,
    initialText: '',
    waitWords: ['карова', 'helo'],
  })
  try {
    harness.setText(harness.composerNode, 'карова')
    harness.setCaret(harness.composerNode, 6)
    harness.keyDown({ key: 'd', code: 'KeyD', ctrlKey: true, altKey: true })
    assert.match(harness.statusText, /Слово добавлено в словарь/)
    assert.equal(harness.storage.get('spellkit.userWords'), JSON.stringify(['карова']))

    harness.keyDown({ key: ' ' })
    assert.equal(harness.composerNode.nodeValue, 'карова ', 'a user word must not be T9-corrected')
    await sleep(40)
    assert.equal(harness.highlightedWords.includes('карова'), false)
  } finally {
    harness.dispose()
  }
})

test('Ctrl+Alt+Z undoes the last T9 correction, restores the original word and adds it to the dictionary', async () => {
  const harness = await loadPlugin({
    withComposer: true,
    initialText: '',
    waitWords: ['карова', 'helo'],
  })
  try {
    harness.setText(harness.composerNode, 'жераф')
    harness.setCaret(harness.composerNode, 5)
    harness.keyDown({ key: ' ' })
    assert.equal(harness.composerNode.nodeValue, 'жираф ')
    harness.keyDown({ key: 'z', code: 'KeyZ', ctrlKey: true, altKey: true })
    assert.equal(harness.composerNode.nodeValue, 'жераф ')
    assert.equal(harness.storage.get('spellkit.userWords'), JSON.stringify(['жераф']))
    assert.match(harness.statusText, /Исправление Т9 отменено/)

    harness.keyDown({ key: 'z', code: 'KeyZ', ctrlKey: true, altKey: true })
    assert.equal(harness.composerNode.nodeValue, 'жераф ')
    assert.match(harness.statusText, /Нечего отменять/)
  } finally {
    harness.dispose()
  }
})

test('English is the default localization and the Russian dictionary key is migrated on first run', async () => {
  const harness = await loadPlugin({
    withComposer: true,
    initialText: '',
    waitWords: ['карова', 'helo'],
    locale: 'en',
    storedEntries: { 'my-spellcheck.userWords': JSON.stringify(['Яндекс']) },
  })
  try {
    const settings = harness.renderSettings()
    const text = textOf(settings)
    assert.match(text, /Hotkeys/)
    assert.match(text, /Pause all checks/)
    assert.match(text, /Autocomplete/)
    assert.match(text, /Ctrl\+Alt\+V/)
    assert.equal(harness.storage.get('spellkit.userWords'), JSON.stringify(['Яндекс']))
    assert.equal(harness.storage.has('my-spellcheck.userWords'), false)
  } finally {
    harness.dispose()
  }
})
