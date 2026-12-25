/**
 * Хостовая половина плагина проверки орфографии.
 *
 * Сам словарь и вся работа с DOM выполняются в браузере (см. client.js).
 * Здесь объявлены переключатели проверки, автоисправления Т9 и
 * автодополнения для каждого языка: их читает и записывает вкладка Plugins
 * через общий сервис configForms. Поля `.volatile()` применяются сразу, без
 * перезапуска плагина, и сохраняются в патче профиля.
 */
import { readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/**
 * Загрузить Schemastery из установленного DSH.
 *
 * Локально подключённый бандл лежит вне `node_modules` установки, поэтому
 * обычный импорт по имени пакета там не работает. Перебираем каталоги, из
 * которых Node умеет разрешить библиотеку: профиль, установку DSH и
 * стандартный домашний каталог. Абсолютных путей к конкретной машине нет.
 */
function loadSchemastery() {
  const candidates = []
  const add = (value) => {
    if (typeof value === 'string' && value.length > 0 && !candidates.includes(value)) candidates.push(value)
  }
  add(process.env.DSH_PROFILE_DIR)
  if (process.env.DSH_HOME) add(join(process.env.DSH_HOME, 'profiles', process.env.DSH_PROFILE ?? 'desktop'))
  add(process.env.DSH_INSTALL_DIR)
  try {
    add(join(dirname(process.execPath), 'resources', 'app.asar', 'dsh'))
  } catch {
    // Без process.execPath остаются профиль и установка из окружения.
  }
  const profilesRoot = join(homedir(), '.dsh', 'profiles')
  try {
    for (const entry of readdirSync(profilesRoot)) add(join(profilesRoot, entry))
  } catch {
    // Каталога профилей может не быть — это не ошибка загрузки схемы.
  }
  add(join(homedir(), '.dsh'))
  add(homedir())

  const failures = []
  for (const base of candidates) {
    try {
      const localRequire = createRequire(join(base, 'package.json'))
      const loaded = localRequire('@deepseek-ai/schemastery')
      const schema = loaded?.default ?? loaded
      if (typeof schema === 'function' && typeof schema.object === 'function') return schema
      failures.push(`${base}: @deepseek-ai/schemastery не является фабрикой схем`)
    } catch (error) {
      failures.push(`${base}: ${String(error?.message ?? error).split('\n')[0].slice(0, 160)}`)
    }
  }
  throw new Error(`SpellKit (dsh-spellkit) не может загрузить @deepseek-ai/schemastery.\n${failures.join('\n')}`)
}

const z = loadSchemastery()

/** Горячие клавиши по умолчанию; их можно изменить на странице Plugins. */
export const DEFAULT_HOTKEYS = Object.freeze({
  pause: 'Ctrl+Alt+P',
  toggleT9: 'Ctrl+Alt+T',
  toggleAutocomplete: 'Ctrl+Alt+A',
  toggleSpellcheck: 'Ctrl+Alt+S',
  addWord: 'Ctrl+Alt+D',
  undoAndAdd: 'Ctrl+Alt+Z',
  showStatus: 'Ctrl+Alt+V',
})

/**
 * Проверка и Т9 включены по умолчанию, автодополнение выключено.
 * Т9 теперь включён «из коробки», как и проверка орфографии.
 */
export const Config = z.object({
  checkRussian: z.boolean().default(true).volatile().description('Проверять русскую орфографию.'),
  checkEnglish: z.boolean().default(true).volatile().description('Проверять английскую орфографию.'),
  autocorrectRussian: z.boolean().default(true).volatile().description('Автоматически исправлять русские опечатки после пробела, Tab или переноса строки.'),
  autocorrectEnglish: z.boolean().default(true).volatile().description('Автоматически исправлять английские опечатки после пробела, Tab или переноса строки.'),
  autocompleteRussian: z.boolean().default(false).volatile().description('Показывать подсказки автодополнения для русских слов после 3 букв.'),
  autocompleteEnglish: z.boolean().default(false).volatile().description('Показывать подсказки автодополнения для английских слов после 3 букв.'),
  hotkeys: z.object({
    pause: z.string().default(DEFAULT_HOTKEYS.pause),
    toggleT9: z.string().default(DEFAULT_HOTKEYS.toggleT9),
    toggleAutocomplete: z.string().default(DEFAULT_HOTKEYS.toggleAutocomplete),
    toggleSpellcheck: z.string().default(DEFAULT_HOTKEYS.toggleSpellcheck),
    addWord: z.string().default(DEFAULT_HOTKEYS.addWord),
    undoAndAdd: z.string().default(DEFAULT_HOTKEYS.undoAndAdd),
    showStatus: z.string().default(DEFAULT_HOTKEYS.showStatus),
  }).default({ ...DEFAULT_HOTKEYS }).volatile().description('Настраиваемые горячие клавиши SpellKit.'),
})

/** Пустой apply нужен только потому, что паттерн бандла вставляет строку плагина в граф. */
export function apply() {}
