/* SpellKit client: шаблон src/client.template.js + ядро src/spellcore.mjs; client.js собирается tools/build.mjs. */
/**
 * Клиентская половина плагина проверки русской и английской орфографии.
 *
 * Артефакт браузера: модуль регистрирует фабрику в window.__ModuleLoader__,
 * как требует загрузчик клиентских плагинов DSH. Внутрь вшиваются:
 *   - ядро проверки (src/spellcore.mjs, подставляется сборкой),
 *   - словари ru_RU (.dic/.aff) и en_US (словоформы) в gzip+base64
 *     (подставляются сборкой),
 *   - списки частотных слов для порядка и доверия к подсказкам,
 *   - настройки языков на странице плагина (checkRussian / checkEnglish).
 *
 * Почему подсветка без изменения DOM:
 * чат рендерит React из журнала сессии, и вставка своих <span> внутрь
 * текстовых узлов ломает согласование (React владеет этими узлами). Поэтому
 * используется CSS Custom Highlight API: диапазоны (Range) подсвечиваются
 * псевдоэлементом ::highlight(), дерево остаётся нетронутым.
 *
 * Почему правка текста только визуальная:
 * сообщения в чате — неизменяемый журнал сессии, плагин не имеет права
 * переписывать его. Исправление применяется к показанному тексту (и
 * запоминается в рамках сессии), что и ожидает пользователь от «исправить
 * слово» в Word-подобном интерфейсе.
 */
window.__ModuleLoader__.load({
  id: 'dsh-spellkit',
  factory(require) {
    'use strict'

    // ------------------------------------------------------------------
    // Ядро проверки орфографии (вшивается сборкой из src/spellcore.mjs).
    // ------------------------------------------------------------------
    __SPELLCORE__

    // ------------------------------------------------------------------
    // Данные словаря (вшиваются сборкой: gzip + base64).
    // ------------------------------------------------------------------
    const DIC_GZ_BASE64 = '__DIC_GZ_BASE64__'
    const AFF_GZ_BASE64 = '__AFF_GZ_BASE64__'
    const FREQ_GZ_BASE64 = '__FREQ_GZ_BASE64__'
    const EN_DIC_GZ_BASE64 = '__EN_DIC_GZ_BASE64__'
    const EN_FREQ_GZ_BASE64 = '__EN_FREQ_GZ_BASE64__'

    /** Пространство имён записи плагина в настройках (id строки в патче). */
    const SETTINGS_NAMESPACE = 'spellkit'
    /** Ключ страницы настроек бандла на странице Plugins. */
    const BUNDLE_KEY = 'dsh-spellkit'

    /** Пространство имён переводов плагина. */
    const NAMESPACE = 'spellkit'
    /** Имя семейства целей контекстного меню: своё, чтобы не пересечься с хостом. */
    const TARGET_KIND = 'spellkitWord'
    /** Имя набора подсветки CSS Custom Highlight API. */
    const HIGHLIGHT_NAME = 'spellkit-error'
    /** Контейнер чата, который размещает хост (см. ConversationContent.tsx). */
    const CHAT_REGION_SELECTOR = '[data-conversation-region="chat"]'
    /**
     * Поле ввода композера: contenteditable, который принадлежит Lexical.
     *
     * Проверять его тоже нужно — пользователь печатает именно там. Текст
     * подсвечивается через CSS Custom Highlight API (без изменения DOM), а
     * замена слова вставляется штатной командой редактирования, чтобы модель
     * Lexical осталась согласованной.
     */
    const COMPOSER_INPUT_SELECTOR = '[data-composer-input]'
    /** Узлы, внутри которых проверять орфографию бессмысленно или опасно. */
    const SKIP_SELECTOR = [
      'pre', 'code', 'kbd', 'samp', 'script', 'style', 'textarea', 'input',
      'select', 'option', '[contenteditable="false"]', '[data-spellcheck-skip]',
    ].join(',')
    /** Ключ localStorage с пользовательским словарём. */
    const STORAGE_USER = 'spellkit.userWords'
    /** Старые ключи: из них словарь один раз переносится при первом запуске. */
    const LEGACY_STORAGE_USERS = ['my-spellcheck.userWords', 'dsh.spellcheck.userWords']
    /** Минимальный интервал между пересканированиями текста, мс. */
    const SCAN_INTERVAL_MS = 120
    /** Сколько вариантов замены показывать в меню (остальные не влезают в экран). */
    const MAX_MENU_SUGGESTIONS = 5
    /** Минимальная длина префикса для автодополнения. */
    const COMPLETION_MIN_PREFIX = 3
    /** Сколько вариантов автодополнения показывать одновременно. */
    const COMPLETION_LIMIT = 5

    /** Горячие клавиши по умолчанию; значения можно менять в настройках. */
    const DEFAULT_HOTKEYS = {
      pause: 'Ctrl+Alt+P',
      toggleT9: 'Ctrl+Alt+T',
      toggleAutocomplete: 'Ctrl+Alt+A',
      toggleSpellcheck: 'Ctrl+Alt+S',
      addWord: 'Ctrl+Alt+D',
      undoAndAdd: 'Ctrl+Alt+Z',
      showStatus: 'Ctrl+Alt+V',
    }

    /** Действия, для которых в настройках можно назначить сочетание. */
    const HOTKEY_ACTIONS = [
      { id: 'pause', labelKey: 'hotkeyPause' },
      { id: 'toggleT9', labelKey: 'hotkeyT9' },
      { id: 'toggleAutocomplete', labelKey: 'hotkeyAutocomplete' },
      { id: 'toggleSpellcheck', labelKey: 'hotkeySpellcheck' },
      { id: 'addWord', labelKey: 'hotkeyAddWord' },
      { id: 'undoAndAdd', labelKey: 'hotkeyUndoAndAdd' },
      { id: 'showStatus', labelKey: 'hotkeyShowStatus' },
    ]

    const SPECIAL_KEY_NAMES = {
      space: 'Space', enter: 'Enter', tab: 'Tab', escape: 'Escape', esc: 'Escape',
      backspace: 'Backspace', delete: 'Delete', del: 'Delete', insert: 'Insert',
      home: 'Home', end: 'End', pageup: 'PageUp', pagedown: 'PageDown',
      arrowup: 'ArrowUp', arrowdown: 'ArrowDown', arrowleft: 'ArrowLeft', arrowright: 'ArrowRight',
    }
    for (let index = 1; index <= 24; index += 1) SPECIAL_KEY_NAMES[`f${index}`] = `F${index}`

    /** Имя физической клавиши для показа и хранения (KeyP → P, Digit1 → 1). */
    function hotkeyDisplayFromCode(code) {
      if (typeof code !== 'string') return null
      const letter = /^Key([A-Z])$/.exec(code)
      if (letter) return letter[1]
      const digit = /^Digit([0-9])$/.exec(code)
      if (digit) return digit[1]
      const special = Object.entries(SPECIAL_KEY_NAMES).find(([, value]) => value === code)
      return special ? special[1] : null
    }

    /** Обратное преобразование имени клавиши в event.code. */
    function hotkeyCodeFromName(name) {
      if (typeof name !== 'string' || name === '') return null
      if (/^[A-Za-z]$/.test(name)) return `Key${name.toUpperCase()}`
      if (/^[0-9]$/.test(name)) return `Digit${name}`
      return SPECIAL_KEY_NAMES[name.toLowerCase()] ?? null
    }

    /** Собрать каноническое сочетание из события клавиатуры. */
    function hotkeyFromEvent(event) {
      if (!event || !(event.ctrlKey || event.altKey || event.shiftKey || event.metaKey)) return null
      const display = hotkeyDisplayFromCode(event.code)
      if (display === null) return null
      const parts = []
      if (event.ctrlKey) parts.push('Ctrl')
      if (event.altKey) parts.push('Alt')
      if (event.shiftKey) parts.push('Shift')
      if (event.metaKey) parts.push('Meta')
      parts.push(display)
      return parts.join('+')
    }

    /**
     * Разобрать сохранённое сочетание. Возвращает канонический вид и
     * физический код клавиши; неполные и неизвестные значения дают null.
     */
    function normalizeHotkey(value) {
      if (typeof value !== 'string') return null
      const parts = value.split('+').map(part => part.trim()).filter(Boolean)
      if (parts.length === 0) return null
      let ctrl = false
      let alt = false
      let shift = false
      let meta = false
      let code = null
      for (const part of parts) {
        const lower = part.toLowerCase()
        if (lower === 'ctrl' || lower === 'control') ctrl = true
        else if (lower === 'alt') alt = true
        else if (lower === 'shift') shift = true
        else if (lower === 'meta' || lower === 'cmd' || lower === 'win') meta = true
        else {
          if (code !== null) return null
          code = hotkeyCodeFromName(part)
          if (code === null) return null
        }
      }
      if (code === null || !(ctrl || alt || shift || meta)) return null
      const display = hotkeyDisplayFromCode(code)
      const ordered = []
      if (ctrl) ordered.push('Ctrl')
      if (alt) ordered.push('Alt')
      if (shift) ordered.push('Shift')
      if (meta) ordered.push('Meta')
      ordered.push(display)
      return { ctrl, alt, shift, meta, code, canonical: ordered.join('+') }
    }

    /** Значения hotkeys из снимка настроек с дефолтами и пустыми «выключено». */
    function readHotkeySettings(value) {
      const raw = value && typeof value === 'object' ? value : {}
      const result = {}
      for (const action of HOTKEY_ACTIONS) {
        const configured = Object.hasOwn(raw, action.id) ? raw[action.id] : DEFAULT_HOTKEYS[action.id]
        if (typeof configured === 'string' && configured.trim() === '') {
          result[action.id] = ''
          continue
        }
        const parsed = normalizeHotkey(configured)
        result[action.id] = parsed ? parsed.canonical : DEFAULT_HOTKEYS[action.id]
      }
      return result
    }

    /**
     * Английские слова, которых нет в классическом словаре en_US, но которые
     * постоянно встречаются в техническом чате: сокращения без апострофа,
     * аббревиатуры и современные термины. Они принимаются движком как
     * встроенный запас и не попадают в сохраняемый пользовательский словарь.
     */
    const BUILTIN_EN_WORDS = [
      'api', 'apis', 'cli', 'clis', 'sdk', 'sdks', 'ui', 'ux', 'ide', 'ides',
      'url', 'urls', 'uri', 'uris', 'html', 'css', 'sql', 'json', 'yaml', 'toml',
      'xml', 'http', 'https', 'npm', 'pnpm', 'yarn', 'dsh', 'deepseek', 'openai',
      'chatgpt', 'codex', 'llm', 'llms', 'backend', 'frontend', 'devops', 'fullstack',
      'monorepo', 'repo', 'repos', 'config', 'configs', 'runtime', 'runtimes',
      'plugin', 'plugins', 'localhost', 'webhook', 'webhooks', 'tooltip', 'tooltips',
      'dropdown', 'checkbox', 'checkboxes', 'autocomplete', 'markdown', 'changelog',
      'readme', 'readmes', 'lockfile', 'codebase', 'codebases', 'namespace',
      'namespaces', 'subagent', 'subagents', 'workflow', 'workflows', 'prompt',
      'prompts', 'token', 'tokens', 'chatbot', 'chatbots', 'dataset', 'datasets',
      'email', 'emails', 'macos', 'ios', 'ipados', 'windows', 'linux', 'ubuntu',
      'debian', 'chromium', 'electron', 'nodejs', 'typescript', 'javascript',
      'powershell', 'kubernetes', 'docker', 'dockerfile', 'cpu', 'gpu', 'ram', 'ssd',
      'usb', 'tcp', 'udp', 'dns', 'ssh', 'tls', 'ssl', 'jwt', 'oauth', 'smtp', 'imap',
      'fs', 'os', 'github', 'gitlab', 'gitea', 'webui',
      'dont', 'cant', 'wont', 'isnt', 'arent', 'wasnt', 'werent', 'didnt', 'doesnt',
      'couldnt', 'wouldnt', 'shouldnt', 'thats', 'whats', 'youre', 'theyre', 'weve',
      'ive', 'im', 'ill', 'hes', 'shes', 'lets', 'aint', 'gotta', 'gonna', 'wanna',
      'kinda', 'sorta', 'yall',
    ]

    /** Переводы: en и zh — базовые локали DSH, ru — язык пользователя. */
    const DICTIONARIES = {
      en: {
        suggestHeader: 'Replace with',
        addToDictionary: 'Add to dictionary',
        ignoreSession: 'Ignore until reload',
        failed: 'Action failed',
        unavailable: 'Spell checker is still loading',
        settingsTitle: 'Spell-check languages',
        settingsLead: 'Choose which languages SpellKit checks in the chat and message input. Changes apply immediately.',
        checkRussian: 'Russian',
        checkRussianHint: 'Find and underline Russian typos, with replacement suggestions on right-click.',
        checkEnglish: 'English',
        checkEnglishHint: 'Find and underline English typos, with replacement suggestions on right-click.',
        t9Title: 'T9 autocorrect',
        t9Lead: 'After Space, Tab or a newline, replace a typo with the most likely correction. Works only in the message input and only for a language whose checking is on.',
        t9Russian: 'T9: Russian',
        t9English: 'T9: English',
        t9RussianHint: 'Automatically correct Russian typos after Space, Tab or Enter.',
        t9EnglishHint: 'Automatically correct English typos after Space, Tab or Enter.',
        autocompleteTitle: 'Autocomplete',
        autocompleteLead: 'After 3 letters, while the word is not yet complete, show likely words with the most popular option preselected. Enter or Tab accepts it; once the word is valid, the list closes and Enter sends the message as usual.',
        autocompleteRussian: 'Autocomplete: Russian',
        autocompleteEnglish: 'Autocomplete: English',
        autocompleteRussianHint: 'Suggest Russian words after 3 letters.',
        autocompleteEnglishHint: 'Suggest English words after 3 letters.',
        needsCheck: 'Turn on checking for this language first.',
        hotkeysTitle: 'Hotkeys',
        hotkeysLead: 'Click a shortcut and press the new key combination. Shortcuts use physical keys, so they work in any keyboard layout. Session toggles are not saved.',
        hotkeyRecording: 'Press keys…',
        hotkeyReset: 'Reset',
        hotkeyConflict: 'This combination is already assigned to another action.',
        hotkeyInvalid: 'Use at least one modifier (Ctrl, Alt, Shift or Meta) and a key.',
        hotkeyPause: 'Pause all checks',
        hotkeyT9: 'Toggle T9',
        hotkeyAutocomplete: 'Toggle autocomplete',
        hotkeySpellcheck: 'Toggle spell check',
        hotkeyAddWord: 'Add the current word to the dictionary',
        hotkeyUndoAndAdd: 'Undo the last T9 correction and add the original word',
        hotkeyShowStatus: 'Show the status of all options',
        statusTitle: 'SpellKit status',
        statusSpellcheck: 'Spell check',
        statusT9: 'T9',
        statusAutocomplete: 'Autocomplete',
        statusOn: 'on',
        statusOff: 'off',
        pauseOnNotice: 'All checks paused',
        pauseOffNotice: 'Pause off',
        t9OnNotice: 'T9 on',
        t9OffNotice: 'T9 off',
        autocompleteOnNotice: 'Autocomplete on',
        autocompleteOffNotice: 'Autocomplete off',
        spellcheckOnNotice: 'Spell check on',
        spellcheckOffNotice: 'Spell check off',
        noWordNotice: 'No word under the caret',
        wordAddedNotice: 'Word added to dictionary',
        noUndoNotice: 'Nothing to undo or the word has already changed',
        undoAndAddNotice: 'T9 correction undone; original word added to dictionary',
        settingsLoading: 'Loading settings…',
        settingsUnavailable: 'Spell-check settings are unavailable in this profile. Both languages remain enabled.',
        settingsReadOnly: 'Settings are read-only in this window.',
        settingsError: 'Could not save the setting. Please try again.',
      },
      ru: {
        suggestHeader: 'Заменить на',
        addToDictionary: 'Добавить в словарь',
        ignoreSession: 'Пропустить до перезагрузки',
        failed: 'Не удалось выполнить действие',
        unavailable: 'Проверка орфографии ещё загружается',
        settingsTitle: 'Языки проверки',
        settingsLead: 'Выберите, какие языки проверять в чате и поле ввода. Изменения применяются сразу.',
        checkRussian: 'Русский',
        checkRussianHint: 'Находить и подчёркивать русские опечатки; исправления — по правой кнопке.',
        checkEnglish: 'Английский',
        checkEnglishHint: 'Находить и подчёркивать английские опечатки; исправления — по правой кнопке.',
        t9Title: 'Автоисправление Т9',
        t9Lead: 'После пробела, Tab или переноса строки заменять опечатку на наиболее вероятное слово. Работает только в поле ввода и только для языка с включённой проверкой.',
        t9Russian: 'Т9: русский',
        t9English: 'Т9: английский',
        t9RussianHint: 'Автоматически исправлять русские опечатки после пробела, Tab или Enter.',
        t9EnglishHint: 'Автоматически исправлять английские опечатки после пробела, Tab или Enter.',
        autocompleteTitle: 'Автодополнение',
        autocompleteLead: 'Показывать подходящие слова после 3 букв, пока слово ещё не допечатано. Самый популярный вариант сразу подсвечен; Enter или Tab вставляет его. Когда слово уже правильное, список закрывается и Enter отправляет сообщение как обычно.',
        autocompleteRussian: 'Автодополнение: русский',
        autocompleteEnglish: 'Автодополнение: английский',
        autocompleteRussianHint: 'Подсказывать русские слова после 3 букв.',
        autocompleteEnglishHint: 'Подсказывать английские слова после 3 букв.',
        needsCheck: 'Сначала включите проверку этого языка.',
        hotkeysTitle: 'Горячие клавиши',
        hotkeysLead: 'Нажмите на сочетание и введите новое. Клавиши привязаны к физическим клавишам и работают в любой раскладке. Временные переключатели не сохраняются в настройки.',
        hotkeyRecording: 'Нажмите сочетание…',
        hotkeyReset: 'Сброс',
        hotkeyConflict: 'Это сочетание уже занято другим действием.',
        hotkeyInvalid: 'Нужен хотя бы один модификатор (Ctrl, Alt, Shift или Meta) и клавиша.',
        hotkeyPause: 'Пауза всех проверок',
        hotkeyT9: 'Вкл/выкл Т9',
        hotkeyAutocomplete: 'Вкл/выкл автодополнение',
        hotkeySpellcheck: 'Вкл/выкл проверку орфографии',
        hotkeyAddWord: 'Добавить слово под курсором в словарь',
        hotkeyUndoAndAdd: 'Отменить последнее исправление Т9 и добавить исходное слово',
        hotkeyShowStatus: 'Показать статус всех опций',
        statusTitle: 'Статус SpellKit',
        statusSpellcheck: 'Проверка орфографии',
        statusT9: 'Т9',
        statusAutocomplete: 'Автодополнение',
        statusOn: 'вкл',
        statusOff: 'выкл',
        pauseOnNotice: 'Пауза всех проверок',
        pauseOffNotice: 'Пауза снята',
        t9OnNotice: 'Т9 включён',
        t9OffNotice: 'Т9 выключен',
        autocompleteOnNotice: 'Автодополнение включено',
        autocompleteOffNotice: 'Автодополнение выключено',
        spellcheckOnNotice: 'Проверка орфографии включена',
        spellcheckOffNotice: 'Проверка орфографии выключена',
        noWordNotice: 'Под курсором нет слова',
        wordAddedNotice: 'Слово добавлено в словарь',
        noUndoNotice: 'Нечего отменять или слово уже изменилось',
        undoAndAddNotice: 'Исправление Т9 отменено, исходное слово добавлено в словарь',
        settingsLoading: 'Загружаем настройки…',
        settingsUnavailable: 'Настройки проверки недоступны в этом профиле. Оба языка остаются включены.',
        settingsReadOnly: 'В этом окне настройки доступны только для чтения.',
        settingsError: 'Не удалось сохранить настройку. Попробуйте ещё раз.',
      },
      zh: {
        suggestHeader: '替换为',
        addToDictionary: '添加到词典',
        ignoreSession: '刷新前忽略',
        failed: '操作失败',
        unavailable: '拼写检查仍在加载',
        settingsTitle: '拼写检查语言',
        settingsLead: '选择 SpellKit 在聊天和输入框中检查哪些语言。更改会立即生效。',
        checkRussian: '俄语',
        checkRussianHint: '查找并用下划线标出俄语拼写错误，右键单击可查看替换建议。',
        checkEnglish: '英语',
        checkEnglishHint: '查找并用下划线标出英语拼写错误，右键单击可查看替换建议。',
        t9Title: 'T9 自动更正',
        t9Lead: '输入空格、Tab 或换行后，用最可能的拼写替换错词。仅在消息输入框中生效，并且只对已开启拼写检查的语言生效。',
        t9Russian: 'T9：俄语',
        t9English: 'T9：英语',
        t9RussianHint: '输入空格、Tab 或回车后自动更正俄语拼写错误。',
        t9EnglishHint: '输入空格、Tab 或回车后自动更正英语拼写错误。',
        autocompleteTitle: '自动补全',
        autocompleteLead: '输入至少 3 个字母且单词尚未完整时，显示可能的单词并默认选中概率最高的选项。按 Enter 或 Tab 插入该选项；单词已正确时列表会关闭，Enter 仍会发送消息。',
        autocompleteRussian: '自动补全：俄语',
        autocompleteEnglish: '自动补全：英语',
        autocompleteRussianHint: '输入 3 个字母后提示俄语单词。',
        autocompleteEnglishHint: '输入 3 个字母后提示英语单词。',
        needsCheck: '请先开启该语言的拼写检查。',
        hotkeysTitle: '快捷键',
        hotkeysLead: '点击一个快捷键，然后按下新的组合键。快捷键按物理按键匹配，因此在任何键盘布局下都有效。临时开关不会保存到设置。',
        hotkeyRecording: '请按组合键…',
        hotkeyReset: '重置',
        hotkeyConflict: '该组合键已分配给其他操作。',
        hotkeyInvalid: '请至少使用一个修饰键（Ctrl、Alt、Shift 或 Meta）和一个按键。',
        hotkeyPause: '暂停所有检查',
        hotkeyT9: '切换 T9',
        hotkeyAutocomplete: '切换自动补全',
        hotkeySpellcheck: '切换拼写检查',
        hotkeyAddWord: '将光标处的单词添加到词典',
        hotkeyUndoAndAdd: '撤销上一次 T9 更正并将原词添加到词典',
        hotkeyShowStatus: '显示所有选项的状态',
        statusTitle: 'SpellKit 状态',
        statusSpellcheck: '拼写检查',
        statusT9: 'T9',
        statusAutocomplete: '自动补全',
        statusOn: '开',
        statusOff: '关',
        pauseOnNotice: '所有检查已暂停',
        pauseOffNotice: '暂停已结束',
        t9OnNotice: 'T9 已开启',
        t9OffNotice: 'T9 已关闭',
        autocompleteOnNotice: '自动补全已开启',
        autocompleteOffNotice: '自动补全已关闭',
        spellcheckOnNotice: '拼写检查已开启',
        spellcheckOffNotice: '拼写检查已关闭',
        noWordNotice: '光标处没有单词',
        wordAddedNotice: '单词已添加到词典',
        noUndoNotice: '没有可撤销的更正，或该词已经改变',
        undoAndAddNotice: '已撤销 T9 更正，并将原词添加到词典',
        settingsLoading: '正在加载设置…',
        settingsUnavailable: '此配置中无法使用拼写检查设置。两种语言均保持启用。',
        settingsReadOnly: '此窗口中的设置为只读。',
        settingsError: '无法保存设置。请重试。',
      },
    }

    // ------------------------------------------------------------------
    // Вспомогательные функции (не зависят от состояния плагина).
    // ------------------------------------------------------------------

    /** Прочитать JSON из localStorage, не падая на испорченном значении. */
    function readStoredList(key) {
      try {
        const raw = window.localStorage.getItem(key)
        if (!raw) return []
        const parsed = JSON.parse(raw)
        return Array.isArray(parsed) ? parsed.filter(item => typeof item === 'string') : []
      } catch {
        return []
      }
    }

    /**
     * Прочитать пользовательский словарь, перенеся его из старого ключа.
     *
     * Слова, добавленные до переименования SpellKit, не должны пропасть:
     * при первом запуске они копируются в новый ключ, а старый удаляется.
     */
    function readUserWords() {
      try {
        if (window.localStorage.getItem(STORAGE_USER) !== null) return readStoredList(STORAGE_USER)
      } catch {
        return readStoredList(STORAGE_USER)
      }
      for (const legacyKey of LEGACY_STORAGE_USERS) {
        const legacy = readStoredList(legacyKey)
        if (legacy.length === 0) continue
        writeStoredList(STORAGE_USER, legacy)
        try {
          window.localStorage.removeItem(legacyKey)
        } catch {
          // Старый ключ остался — новый уже записан, повторное чтение его не перезапишет.
        }
        return legacy
      }
      return []
    }

    /** Записать список в localStorage; недоступное хранилище не ломает плагин. */
    function writeStoredList(key, list) {
      try {
        window.localStorage.setItem(key, JSON.stringify(list))
      } catch {
        // Приватный режим или запрет хранилища — работаем без сохранения.
      }
    }

    /** base64 → байты (atob есть в браузере, Buffer в бандле недоступен). */
    function base64ToBytes(base64) {
      const binary = window.atob(base64)
      const bytes = new Uint8Array(binary.length)
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
      return bytes
    }

    /**
     * Распаковать gzip и вернуть текст.
     * DecompressionStream есть в Chromium (Electron), но проверяем явно:
     * без него плагин обязан молча выключиться, а не падать с исключением
     * внутри чужого React-дерева.
     */
    async function gunzipText(base64) {
      if (typeof DecompressionStream !== 'function') {
        throw new Error('DecompressionStream is unavailable')
      }
      const bytes = base64ToBytes(base64)
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
      return await new Response(stream).text()
    }

    /** Подогнать регистр замены под исходное слово. */
    function matchCase(original, replacement) {
      if (original === original.toUpperCase()) return replacement.toUpperCase()
      const first = original.charAt(0)
      if (first !== first.toLowerCase()) return replacement.charAt(0).toUpperCase() + replacement.slice(1)
      return replacement.charAt(0).toLowerCase() + replacement.slice(1)
    }

    /** Ключ сравнения слов: без регистра и с «е» вместо «ё». */
    function wordKey(word) {
      return normalizeYo(word.toLowerCase())
    }

    // ------------------------------------------------------------------
    // Плагин.
    // ------------------------------------------------------------------
    // Ссылка на объект плагина нужна отладочному контракту: внутри метода
    // apply() собственного имени у функции нет.
    let pluginHandle = null
    const plugin = {
      inject: ['contextMenus', 'locale', 'slots', 'configForms'],
      apply(ctx) {
        /** Движки языков: загружаются лениво и независимо друг от друга. */
        const engines = { ru: null, en: null }
        /** @type {{ ru: Promise<unknown> | null, en: Promise<unknown> | null }} */
        const engineLoading = { ru: null, en: null }
        /**
         * Живые переключатели языков. Значения приходят из Config плагина
         * через общий configForms; до ответа хоста оба языка включены —
         * это же поведение было у плагина до появления настроек.
         */
        const checks = {
          checkRussian: true,
          checkEnglish: true,
          autocorrectRussian: true,
          autocorrectEnglish: true,
          autocompleteRussian: false,
          autocompleteEnglish: false,
        }
        /** Сохранённые сочетания; обновляются из Config. */
        let hotkeys = { ...DEFAULT_HOTKEYS }
        /** Временные переключатели текущей сессии; в профиль не пишутся. */
        const sessionOff = { master: false, spellcheck: false, t9: false, autocomplete: false }
        /** Последнее автоисправление Т9 — для действия «отменить и добавить». */
        let lastAutocorrect = null
        let statusElement = null
        let statusTimer = 0
        let React = null
        try {
          React = require('react')
        } catch (error) {
          console.warn('[spellkit] React is unavailable: settings page is disabled', error)
        }
        /**
         * Открытые вхождения слов: id → текстовый узел и смещения.
         *
         * Меню хоста получает только JSON-совместимую цель ({ word, occurrence }),
         * поэтому сам узел живёт здесь. Так действие применяется именно к тому
         * месту, где кликнули, даже если за время показа меню кликнули ещё раз.
         */
        const occurrences = new Map()
        let occurrenceSeq = 0
        /** Последний открытый жест: защита от двойного открытия меню. */
        let lastOpen = { word: '', at: 0 }
        /**
         * Текстовые узлы → снимок текста и диапазоны (кэш между сканами).
         * Пересоздаётся, когда нужно сбросить кэш целиком: WeakMap нельзя очистить.
         */
        let nodeCache = new WeakMap()
        /** Ставился ли уже набор подсветки (чтобы не пересчитывать её без изменений). */
        let painted = false
        let scanTimer = 0
        /** Хэндл отложенной загрузки словаря: снимается при выгрузке плагина. */
        let loadTimer = 0
        /** Состояние всплывающего списка автодополнения. */
        const completion = {
          open: false,
          items: [],
          selected: -1,
          host: null,
          node: null,
          start: 0,
          end: 0,
          language: null,
          word: '',
        }
        let completionElement = null
        let completionTimer = 0
        let suppressCompletionUpdates = false
        /** Исходное значение spellcheck у полей ввода, которым мы его отключили. */
        const nativeSpellingDisabled = new Map()
        let announcedSpellingOff = false
        let lastScanAt = 0
        let observer = null
        let disposed = false
        let warnedUnsupported = false
        const userWords = new Set(readUserWords().map(word => word.toLowerCase()))
        const ignoredWords = new Set()

        const t = key => ctx.locale.bind(NAMESPACE)(key)
        const configForm = ctx.configForms.get(SETTINGS_NAMESPACE)

        /** Включена ли видимая проверка языка с учётом временных переключателей. */
        const languageEnabled = language => (language === 'ru'
          ? checks.checkRussian
          : language === 'en' ? checks.checkEnglish : false)
          && !sessionOff.master && !sessionOff.spellcheck

        /** Включён ли Т9 для языка; без проверки этого языка в настройках он не работает. */
        const autocorrectEnabled = language => (language === 'ru'
          ? checks.autocorrectRussian && checks.checkRussian
          : language === 'en' ? checks.autocorrectEnglish && checks.checkEnglish : false)
          && !sessionOff.master && !sessionOff.t9

        /** Включено ли автодополнение для языка; без проверки языка в настройках оно не работает. */
        const autocompleteEnabled = language => (language === 'ru'
          ? checks.autocompleteRussian && checks.checkRussian
          : language === 'en' ? checks.autocompleteEnglish && checks.checkEnglish : false)
          && !sessionOff.master && !sessionOff.autocomplete

        /** Принять снимок настроек, не доверяя ему отсутствующие поля. */
        const checksFromSnapshot = (snapshot) => {
          const value = snapshot && snapshot.status === 'ready' && snapshot.value ? snapshot.value : null
          return {
            checkRussian: value === null || value.checkRussian !== false,
            checkEnglish: value === null || value.checkEnglish !== false,
            autocorrectRussian: value === null || value.autocorrectRussian !== false,
            autocorrectEnglish: value === null || value.autocorrectEnglish !== false,
            autocompleteRussian: value !== null && value.autocompleteRussian === true,
            autocompleteEnglish: value !== null && value.autocompleteEnglish === true,
          }
        }

        /** Сбросить кэш диапазонов (после смены настроек или словаря). */
        const resetNodeCache = () => {
          nodeCache = new WeakMap()
          painted = false
        }

        /** Есть ли в среде CSS Custom Highlight API. */
        const highlightSupported = () => typeof CSS !== 'undefined' && CSS.highlights
          && typeof window.Highlight === 'function'

        const styleElement = document.createElement('style')
        styleElement.setAttribute('data-my-spellcheck', '')
        // Подчёркивание рисуется поверх текста, не меняя разметку. Фона у
        // подсветки нет: только ярко-красная волнистая линия. Ниже — стили
        // страницы настроек на вкладке Plugins; только токены темы хоста.
        styleElement.textContent = `::highlight(${HIGHLIGHT_NAME}) {
  text-decoration-line: underline;
  text-decoration-style: wavy;
  text-decoration-color: #ff0000;
  text-decoration-thickness: 1px;
  text-underline-offset: 2px;
  text-decoration-skip-ink: none;
}
.my-spellcheck-settings {
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: 100%;
  color: var(--dsw-alias-label-primary);
}
.my-spellcheck-settings-group {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.my-spellcheck-settings-group + .my-spellcheck-settings-group {
  margin-top: 4px;
  padding-top: 14px;
  border-top: 0.5px solid var(--dsw-alias-border-l1);
}
.my-spellcheck-settings-title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  line-height: 20px;
}
.my-spellcheck-settings-lead,
.my-spellcheck-settings-note {
  margin: 4px 0 0;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 18px;
}
.my-spellcheck-settings-note {
  margin: 0;
}
.my-spellcheck-setting {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
  padding-top: 10px;
  border-top: 0.5px solid var(--dsw-alias-border-l1);
}
.my-spellcheck-setting-copy {
  min-width: 0;
}
.my-spellcheck-setting-title {
  font-size: 13px;
  font-weight: 500;
  line-height: 20px;
}
.my-spellcheck-setting-hint {
  margin-top: 2px;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 18px;
}
.my-spellcheck-switch {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  width: 36px;
  height: 20px;
  margin: 0;
  padding: 2px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 999px;
  background: var(--dsw-alias-bg-layer-2);
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease;
}
.my-spellcheck-switch.is-on {
  justify-content: flex-end;
  border-color: var(--dsw-alias-brand-primary);
  background: var(--dsw-alias-brand-primary);
}
.my-spellcheck-switch:disabled {
  cursor: default;
  opacity: 0.5;
}
.my-spellcheck-switch:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: 2px;
}
.my-spellcheck-switch-thumb {
  display: block;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: var(--dsw-alias-bg-base);
}
.my-spellcheck-settings-error {
  margin: 0;
  color: var(--dsw-alias-state-error-primary);
  font-size: 12px;
  line-height: 18px;
}
.my-spellcheck-completion {
  position: fixed;
  z-index: 10000;
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 160px;
  max-width: 320px;
  max-height: 220px;
  overflow-y: auto;
  padding: 4px;
  border: 0.5px solid var(--dsw-alias-border-l1);
  border-radius: 8px;
  background: var(--dsw-alias-bg-overlay);
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  line-height: 20px;
}
.my-spellcheck-completion[hidden] {
  display: none;
}
.my-spellcheck-completion-item {
  padding: 3px 8px;
  overflow: hidden;
  border-radius: 5px;
  white-space: nowrap;
  text-overflow: ellipsis;
  cursor: pointer;
}
.my-spellcheck-completion-item.is-selected {
  background: var(--dsw-alias-bg-layer-2);
}
.my-spellcheck-hotkeys {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.my-spellcheck-hotkey-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  min-height: 28px;
}
.my-spellcheck-hotkey-label {
  min-width: 0;
  font-size: 13px;
  line-height: 20px;
}
.my-spellcheck-hotkey-actions {
  display: flex;
  flex: none;
  align-items: center;
  gap: 6px;
}
.my-spellcheck-hotkey-button {
  min-width: 108px;
  padding: 4px 8px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 6px;
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 12px;
  line-height: 18px;
  cursor: pointer;
}
.my-spellcheck-hotkey-button.is-recording {
  border-color: var(--dsw-alias-brand-primary);
  color: var(--dsw-alias-brand-primary);
}
.my-spellcheck-hotkey-button:focus-visible,
.my-spellcheck-hotkey-reset:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: 2px;
}
.my-spellcheck-hotkey-button:disabled,
.my-spellcheck-hotkey-reset:disabled {
  cursor: default;
  opacity: 0.5;
}
.my-spellcheck-hotkey-reset {
  padding: 4px 2px;
  border: 0;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.my-spellcheck-status {
  position: fixed;
  left: 50%;
  bottom: 92px;
  z-index: 10001;
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-width: min(440px, calc(100vw - 32px));
  padding: 9px 12px;
  border: 0.5px solid var(--dsw-alias-border-l1);
  border-radius: 8px;
  background: var(--dsw-alias-bg-overlay);
  color: var(--dsw-alias-label-primary);
  font-size: 12px;
  line-height: 18px;
  pointer-events: none;
  transform: translateX(-50%);
}
.my-spellcheck-status[hidden] {
  display: none;
}
.my-spellcheck-status-title {
  font-weight: 600;
}`

        /**
         * Загрузить словарь языка один раз; повторные вызовы ждут тот же промис.
         * Русский словарь проверяет основы по SFX-правилам, английский — по
         * заранее развёрнутому списку словоформ (aff для него пустой).
         */
        const ensureEngine = (language) => {
          if (engines[language] !== null) return Promise.resolve(engines[language])
          if (engineLoading[language] !== null) return engineLoading[language]
          const data = language === 'en'
            ? { dic: EN_DIC_GZ_BASE64, aff: null, freq: EN_FREQ_GZ_BASE64 }
            : { dic: DIC_GZ_BASE64, aff: AFF_GZ_BASE64, freq: FREQ_GZ_BASE64 }
          engineLoading[language] = (async () => {
            const [dicText, affText, freqText] = await Promise.all([
              gunzipText(data.dic),
              data.aff === null ? Promise.resolve('') : gunzipText(data.aff),
              gunzipText(data.freq),
            ])
            if (disposed) return null
            const created = createEngine({
              language,
              dic: dicText,
              aff: affText,
              frequency: freqText.split('\n').filter(Boolean),
              userWords,
              extraWords: language === 'en' ? BUILTIN_EN_WORDS : [],
              ignore: ignoredWords,
            })
            engines[language] = created
            const stats = created.stats()
            console.info(`[spellkit] ${language} dictionary ready: ${stats.stems} stems, ${stats.rules} rules, ${freqText.length} bytes of frequency data`)
            scheduleScan(0)
            return created
          })().catch((error) => {
            engineLoading[language] = null
            console.warn(`[spellkit] ${language} dictionary failed to load`, error)
            return null
          })
          return engineLoading[language]
        }

        /** Прогреть только включённые языки. */
        const warmEnabledDictionaries = () => {
          if (checks.checkRussian) void ensureEngine('ru')
          if (checks.checkEnglish) void ensureEngine('en')
        }

        /**
         * Принять изменения настроек. Переключатель пишет их в Config строки
         * плагина; снимок приходит из общего configForms, поэтому вкладки и
         * окна с одним профилем видят одно значение.
         */
        const syncConfig = (snapshot) => {
          const next = checksFromSnapshot(snapshot)
          const value = snapshot && snapshot.status === 'ready' && snapshot.value ? snapshot.value : null
          const nextHotkeys = readHotkeySettings(value ? value.hotkeys : undefined)
          let changed = false
          for (const key of Object.keys(checks)) {
            if (next[key] === checks[key]) continue
            checks[key] = next[key]
            changed = true
          }
          let hotkeysChanged = false
          for (const action of HOTKEY_ACTIONS) {
            if (nextHotkeys[action.id] === hotkeys[action.id]) continue
            hotkeys[action.id] = nextHotkeys[action.id]
            hotkeysChanged = true
          }
          if (!changed && !hotkeysChanged) return
          resetNodeCache()
          if (completion.open) hideCompletion()
          if (disposed) return
          if (checks.checkRussian && engines.ru === null) void ensureEngine('ru')
          if (checks.checkEnglish && engines.en === null) void ensureEngine('en')
          scheduleScan(0)
        }
        ctx.effect(() => configForm.subscribe(() => syncConfig(configForm.getSnapshot())), 'spellkit: settings')
        syncConfig(configForm.getSnapshot())

        /** Запланировать пересканирование с ограничением частоты. */
        function scheduleScan(delay = SCAN_INTERVAL_MS) {
          if (disposed) return
          if (scanTimer !== 0) return
          const wait = Math.max(delay, lastScanAt + SCAN_INTERVAL_MS - Date.now())
          scanTimer = window.setTimeout(() => {
            scanTimer = 0
            lastScanAt = Date.now()
            try {
              scanChat()
            } catch (error) {
              console.warn('[spellkit] scan failed', error)
            }
          }, Math.max(0, wait))
        }

        /** Узел находится в проверяемой области: лента чата или поле ввода. */
        function isCheckableTextNode(node) {
          const parent = node.parentElement
          if (!parent) return false
          if (parent.closest(SKIP_SELECTOR) !== null) return false
          return parent.closest(CHAT_REGION_SELECTOR) !== null
            || parent.closest(COMPOSER_INPUT_SELECTOR) !== null
        }

        /** Хост композера для узла, если это поле ввода. */
        function composerHostOf(node) {
          const parent = node.parentElement
          return parent === null ? null : parent.closest(COMPOSER_INPUT_SELECTOR)
        }

        /**
         * Стоит ли курсор внутри слова, которое сейчас набирают?
         *
         * Пока курсор находится в слове поля ввода, оно ещё не закончено —
         * подсвечивать его рано. Как только пользователь ставит пробел,
         * переводит курсор в другое место или уходит из поля ввода, слово
         * проверяется как обычно. Ленту чата курсор не задерживает.
         */
        function caretInsideComposerToken(node, token) {
          const host = composerHostOf(node)
          if (host === null) return false
          const active = document.activeElement
          if (active === null || (active !== host && !host.contains(active))) return false
          if (typeof window.getSelection !== 'function') return false
          const selection = window.getSelection()
          if (!selection || selection.rangeCount === 0) return false
          for (let i = 0; i < selection.rangeCount; i += 1) {
            const range = selection.getRangeAt(i)
            if (!range.collapsed) continue
            if (range.startContainer === node) {
              if (range.startOffset >= token.start && range.startOffset <= token.end) return true
              continue
            }
            // Курсор может стоять на границе элемента, а не внутри текстового
            // узла. В этом случае сравниваем его позицию с диапазоном токена.
            const tokenRange = document.createRange()
            tokenRange.setStart(node, token.start)
            tokenRange.setEnd(node, token.end)
            if (range.compareBoundaryPoints(Range.START_TO_START, tokenRange) >= 0
              && range.compareBoundaryPoints(Range.START_TO_END, tokenRange) <= 0) {
              return true
            }
          }
          return false
        }

        /**
         * Курсор или фокус переместился без изменения текста. Такой случай
         * тоже требует пересканирования: например, после клика в другое слово
         * или ухода из поля ввода.
         */
        function onCaretMove() {
          scheduleScan()
          scheduleCompletionUpdate()
        }

        /**
         * Отключить встроенную проверку Chromium в поле ввода.
         *
         * Иначе на одном слове рисуются две разные волны (своя и браузерная), а
         * нативное меню DSH не содержит вариантов замены. Свою проверку мы
         * включаем только после того, как словарь загрузился, поэтому при
         * сбое загрузки поведение остаётся штатным.
         */
        function silenceNativeSpelling() {
          for (const host of document.querySelectorAll(COMPOSER_INPUT_SELECTOR)) {
            if (host.getAttribute('spellcheck') === 'false') continue
            if (!nativeSpellingDisabled.has(host)) {
              nativeSpellingDisabled.set(host, host.getAttribute('spellcheck'))
            }
            host.setAttribute('spellcheck', 'false')
            if (!announcedSpellingOff) {
              announcedSpellingOff = true
              console.info('[spellkit] composer found: built-in Chromium spellcheck disabled for it')
            }
          }
        }

        /** Вернуть исходный атрибут spellcheck (при выгрузке плагина). */
        function restoreNativeSpelling() {
          for (const [host, previous] of nativeSpellingDisabled) {
            if (!host.isConnected) continue
            if (previous === null) host.removeAttribute('spellcheck')
            else host.setAttribute('spellcheck', previous)
          }
          nativeSpellingDisabled.clear()
        }

        /** Пересчитать подсветку во всём чате. */
        function scanChat() {
          if (disposed) return
          const hasActiveEngine = (languageEnabled('ru') && engines.ru !== null)
            || (languageEnabled('en') && engines.en !== null)
          if (!hasActiveEngine) {
            if (highlightSupported()) CSS.highlights.delete(HIGHLIGHT_NAME)
            painted = false
            return
          }
          // Своя проверка готова — убираем конкурирующую браузерную в поле ввода.
          silenceNativeSpelling()
          const roots = [...document.querySelectorAll(CHAT_REGION_SELECTOR)]
          // Поле ввода обычно лежит внутри области чата, но могло быть отрисовано
          // и отдельно (портал/другая вёрстка): тогда обходим его как свой корень.
          for (const host of document.querySelectorAll(COMPOSER_INPUT_SELECTOR)) {
            const inside = roots.some(root => typeof root.contains === 'function' && root.contains(host))
            if (!inside) roots.push(host)
          }
          if (roots.length === 0) {
            // Чат не отрисован (стартовый экран): снимаем набор, чтобы не
            // держать ссылки на отключённые узлы.
            if (highlightSupported()) CSS.highlights.delete(HIGHLIGHT_NAME)
            painted = false
            return
          }
          const ranges = []
          let recomputed = false
          for (const root of roots) {
            const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
              acceptNode(node) {
                return isCheckableTextNode(node) && node.nodeValue && node.nodeValue.length >= 3
                  ? NodeFilter.FILTER_ACCEPT
                  : NodeFilter.FILTER_REJECT
              },
            })
            let node = walker.nextNode()
            while (node !== null) {
              if (collectNodeRanges(node, ranges)) recomputed = true
              node = walker.nextNode()
            }
          }
          // Пока текст не менялся, набор диапазонов тот же: повторная установка
          // заставила бы браузер пересчитывать отрисовку подсветки на каждом
          // потоковом токене без пользы.
          if (!recomputed && painted) return
          painted = true
          if (highlightSupported()) {
            CSS.highlights.set(HIGHLIGHT_NAME, new window.Highlight(...ranges))
          } else if (!warnedUnsupported) {
            warnedUnsupported = true
            console.warn('[spellkit] CSS Custom Highlight API недоступен: подсветка отключена, меню работает по правому клику')
          }
        }

        /**
         * Собрать диапазоны ошибочных слов одного текстового узла (с кэшем).
         * @returns {boolean} пересчитывался ли узел (false — попали в кэш).
         */
        function collectNodeRanges(node, ranges) {
          const text = node.nodeValue || ''
          // В поле ввода набор диапазонов зависит ещё и от позиции курсора,
          // поэтому его кэш по одному только тексту не годится.
          const inComposer = composerHostOf(node) !== null
          const cached = inComposer ? undefined : nodeCache.get(node)
          if (cached !== undefined && cached.text === text) {
            for (const range of cached.ranges) ranges.push(range)
            return false
          }
          const rangesOfNode = []
          // Если словарь одного из языков ещё грузится, результат неполный:
          // такой узел нельзя класть в кэш, иначе после загрузки словаря
          // пропущенные слова так и останутся без подсветки.
          let cacheable = !inComposer
          for (const token of tokenize(text)) {
            const language = token.language
            if (language === null || !languageEnabled(language)) continue
            if (inComposer && caretInsideComposerToken(node, token)) continue
            const tokenEngine = engines[language]
            if (tokenEngine === null) {
              // Словарь загрузится в фоне и попросит пересканировать текст.
              void ensureEngine(language)
              cacheable = false
              continue
            }
            if (!tokenEngine.shouldFlag(token.word)) continue
            const range = document.createRange()
            range.setStart(node, token.start)
            range.setEnd(node, token.end)
            rangesOfNode.push(range)
            ranges.push(range)
          }
          if (cacheable) nodeCache.set(node, { text, ranges: rangesOfNode })
          return true
        }

        /**
         * Найти слово под указателем мыши.
         * @returns {null | { node: Text, start: number, end: number, word: string }}
         */
        function wordAtPoint(x, y) {
          const position = typeof document.caretRangeFromPoint === 'function'
            ? document.caretRangeFromPoint(x, y)
            : null
          if (!position) return null
          const node = position.startContainer
          if (node === null || node.nodeType !== Node.TEXT_NODE) return null
          if (!isCheckableTextNode(node)) return null
          const text = node.nodeValue || ''
          const offset = position.startOffset
          for (const token of tokenize(text)) {
            if (offset < token.start || offset > token.end) continue
            return { node, ...token }
          }
          return null
        }

        /**
         * Применить выбранное исправление к показанному тексту.
         *
         * Два пути:
         *  - лента чата: текст принадлежит React, поэтому меняем текстовый узел
         *    (правка живёт до перерисовки сообщения);
         *  - поле ввода: там contenteditable под управлением Lexical, поэтому
         *    слово выделяется и заменяется штатной командой редактирования —
         *    модель редактора остаётся согласованной.
         * @returns {{ ok: boolean, composer: boolean }} результат и место правки.
         */
        function applyFix(target, replacement) {
          if (!target || !target.node) return { ok: false, composer: false }
          const { node } = target
          if (!node.isConnected) return { ok: false, composer: false }
          const text = node.nodeValue || ''
          // Проверяем, что по сохранённым смещениям всё ещё то же слово:
          // за время между кликом и выбором пункта текст мог перерисоваться.
          const current = tokenize(text).find(token => token.start === target.start && token.end === target.end)
          if (!current) return { ok: false, composer: false }
          const display = matchCase(current.word, replacement)
          if (display === current.word) return { ok: false, composer: false }
          const composerHost = composerHostOf(node)
          if (composerHost !== null) {
            return { ok: applyComposerFix(composerHost, node, current, display), composer: true }
          }
          node.nodeValue = text.slice(0, current.start) + display + text.slice(current.end)
          nodeCache.delete(node)
          scheduleScan(0)
          return { ok: true, composer: false }
        }

        /**
         * Заменить слово в поле ввода через обычное редактирование.
         *
         * Выделяем слово в текстовом узле и вызываем execCommand('insertText'):
         * Chromium присылает beforeinput, Lexical применяет вставку штатным
         * путём, и модель редактора (а значит, и отправляемый текст) обновляется.
         * Если команда не сработала, текст остаётся прежним — портить ввод нельзя.
         * @param {Element} host - contenteditable композера.
         * @param {Text} node - текстовый узел со словом.
         * @param {{ start: number, end: number, word: string }} token - слово в узле.
         * @param {string} display - замена с нужным регистром.
         * @returns {boolean}
         */
        function applyComposerFix(host, node, token, display) {
          const selection = window.getSelection()
          if (selection === null) return false
          const range = document.createRange()
          range.setStart(node, token.start)
          range.setEnd(node, token.end)
          try {
            if (typeof host.focus === 'function') host.focus({ preventScroll: true })
            selection.removeAllRanges()
            selection.addRange(range)
            const applied = document.execCommand('insertText', false, display)
            nodeCache.delete(node)
            scheduleScan(0)
            return applied === true
          } catch (error) {
            console.warn('[spellkit] composer replacement failed', error)
            return false
          }
        }

        /**
         * Слово, которое пользователь только что допечатал в поле ввода.
         *
         * Возвращаем токен только тогда, когда курсор стоит ровно в его конце:
         * пока курсор внутри слова, Т9 не должен ничего менять. Курсор на
         * границе элемента (например, в пустом абзаце после переноса строки)
         * тоже не даёт слова. Область — только композер, лента чата не
         * редактируется.
         * @returns {null | { host: Element, node: Text, word: string, start: number, end: number, language: string | null }}
         */
        function composerWordBeforeCaret() {
          const active = document.activeElement
          const host = active && typeof active.closest === 'function'
            ? active.closest(COMPOSER_INPUT_SELECTOR)
            : null
          if (host === null) return null
          if (typeof window.getSelection !== 'function') return null
          const selection = window.getSelection()
          if (selection === null || selection.rangeCount === 0) return null
          const range = selection.getRangeAt(0)
          if (!range.collapsed) return null
          if (!host.contains(range.startContainer)) return null
          let node = range.startContainer
          let offset = range.startOffset
          if (node === null) return null
          if (node.nodeType !== Node.TEXT_NODE) {
            // Курсор стоит на границе элементов. Ищем последний текстовый
            // узел слева от неё, спускаясь в последних детей (например, из
            // корня редактора в только что набранный абзац).
            let found = null
            let current = node
            let index = offset
            while (current !== null && found === null) {
              const children = current.childNodes
              if (children && index > 0) {
                let candidate = children[index - 1]
                while (candidate) {
                  if (candidate.nodeType === Node.TEXT_NODE) {
                    found = { node: candidate, offset: (candidate.nodeValue || '').length }
                    break
                  }
                  const nested = candidate.childNodes
                  if (!nested || nested.length === 0) break
                  candidate = nested[nested.length - 1]
                }
              }
              if (found !== null) break
              const parent = current.parentNode
              if (!parent || !parent.childNodes) break
              index = Array.prototype.indexOf.call(parent.childNodes, current)
              current = parent
            }
            if (found === null) return null
            node = found.node
            offset = found.offset
          }
          const text = node.nodeValue || ''
          for (const token of tokenize(text)) {
            if (token.end === offset) return { host, node, ...token }
          }
          return null
        }

        /** Создать (лениво) всплывающий список автодополнения. */
        function getCompletionElement() {
          if (completionElement !== null) return completionElement
          const element = document.createElement('div')
          element.className = 'my-spellcheck-completion'
          element.setAttribute('role', 'listbox')
          element.setAttribute('data-my-spellcheck-completion', '')
          element.setAttribute('data-spellcheck-skip', '')
          element.hidden = true
          if (document.body && typeof document.body.appendChild === 'function') {
            document.body.appendChild(element)
          }
          completionElement = element
          return element
        }

        /** Обновить подсветку выбранного пункта без пересоздания списка. */
        function paintCompletionSelection() {
          if (completionElement === null) return
          const items = completionElement.children ?? completionElement.childNodes ?? []
          for (let index = 0; index < items.length; index += 1) {
            const item = items[index]
            if (!item) continue
            item.className = `my-spellcheck-completion-item${index === completion.selected ? ' is-selected' : ''}`
            item.setAttribute('aria-selected', String(index === completion.selected))
          }
        }

        /** Поставить список рядом с кареткой; при нехватке места — над строкой. */
        function positionCompletion() {
          if (completionElement === null || !completionElement.style) return
          let rect = null
          if (completion.node && completion.node.isConnected !== false) {
            const range = document.createRange()
            range.setStart(completion.node, completion.end)
            range.setEnd(completion.node, completion.end)
            if (typeof range.getBoundingClientRect === 'function') rect = range.getBoundingClientRect()
          }
          if ((!rect || (!rect.width && !rect.height)) && completion.host
            && typeof completion.host.getBoundingClientRect === 'function') {
            rect = completion.host.getBoundingClientRect()
          }
          if (!rect) return
          const box = typeof completionElement.getBoundingClientRect === 'function'
            ? completionElement.getBoundingClientRect()
            : { width: 0, height: 0 }
          const margin = 8
          let left = rect.left
          let top = rect.bottom + 4
          const width = window.innerWidth || 0
          const height = window.innerHeight || 0
          if (width > 0) left = Math.min(left, Math.max(margin, width - (box.width || 0) - margin))
          if (height > 0 && top + (box.height || 0) > height - margin) {
            top = Math.max(margin, rect.top - (box.height || 0) - 4)
          }
          completionElement.style.left = `${Math.round(left)}px`
          completionElement.style.top = `${Math.round(top)}px`
        }

        /** Скрыть список и забыть текущее слово. */
        function hideCompletion() {
          completion.open = false
          completion.items = []
          completion.selected = -1
          completion.host = null
          completion.node = null
          completion.start = 0
          completion.end = 0
          completion.language = null
          completion.word = ''
          if (completionElement !== null) {
            completionElement.hidden = true
            completionElement.textContent = ''
          }
        }

        /** Нарисовать список и поставить его у каретки. */
        function renderCompletion() {
          const element = getCompletionElement()
          element.textContent = ''
          for (let index = 0; index < completion.items.length; index += 1) {
            const item = document.createElement('div')
            item.className = `my-spellcheck-completion-item${index === completion.selected ? ' is-selected' : ''}`
            item.setAttribute('role', 'option')
            item.setAttribute('aria-selected', String(index === completion.selected))
            item.setAttribute('data-completion-index', String(index))
            item.textContent = completion.items[index]
            item.addEventListener('mousedown', (event) => {
              event.preventDefault()
              acceptCompletion(index)
            })
            item.addEventListener('mouseenter', () => {
              if (completion.selected === index) return
              completion.selected = index
              paintCompletionSelection()
            })
            element.appendChild(item)
          }
          element.hidden = false
          positionCompletion()
        }

        /**
         * Принять подсказку: заменить набранный префикс целым словом.
         *
         * Та же штатная команда insertText, что и у Т9/контекстного меню.
         * suppressCompletionUpdates гасит input-событие от нашей же вставки,
         * иначе список тут же открылся бы снова уже для целого слова.
         * @param {number} index
         * @returns {boolean}
         */
        function acceptCompletion(index = completion.selected) {
          if (!completion.open) return false
          const word = completion.items[index]
          const host = completion.host
          const node = completion.node
          const start = completion.start
          const end = completion.end
          if (word === undefined || host === null || node === null || !node.isConnected) {
            hideCompletion()
            return false
          }
          const current = tokenize(node.nodeValue || '')
            .find(token => token.start === start && token.end === end)
          if (!current) {
            hideCompletion()
            return false
          }
          const display = matchCase(current.word, word)
          suppressCompletionUpdates = true
          let applied = false
          try {
            applied = applyComposerFix(host, node, current, display)
          } finally {
            window.setTimeout(() => { suppressCompletionUpdates = false }, 0)
          }
          hideCompletion()
          if (applied) {
            console.info(`[spellkit] autocomplete «${current.word}» → «${display}» in composer`)
          }
          return applied
        }

        /**
         * Пересчитать автодополнение по текущему слову перед кареткой.
         *
         * Слово уже является корректным → список не показываем: иначе он
         * висел бы без выбранного пункта, а Enter должен отправлять сообщение,
         * а не вставлять более длинное слово. Показываем список только для
         * недописанного слова; в нём всегда подсвечен самый популярный вариант.
         */
        function updateCompletion() {
          if (disposed) return
          if (suppressCompletionUpdates) {
            hideCompletion()
            return
          }
          const candidate = composerWordBeforeCaret()
          if (candidate === null) {
            hideCompletion()
            return
          }
          const language = candidate.language
          if (language === null || !autocompleteEnabled(language)) {
            hideCompletion()
            return
          }
          const word = candidate.word
          if (word.length < COMPLETION_MIN_PREFIX) {
            hideCompletion()
            return
          }
          const engine = engines[language]
          if (engine === null) {
            void ensureEngine(language)
            hideCompletion()
            return
          }
          // Уже корректное слово не показываем в списке: иначе список висел бы
          // без выбранного пункта (чтобы Enter отправлял сообщение). Тогда
          // каждый открытый список всегда имеет подсвеченный первый вариант.
          if (engine.check(word)) {
            hideCompletion()
            return
          }
          const words = engine.complete(word, COMPLETION_LIMIT)
          const items = []
          for (const completionWord of words) {
            const display = matchCase(word, completionWord)
            if (display.toLowerCase() === word.toLowerCase() || items.includes(display)) continue
            items.push(display)
          }
          if (items.length === 0) {
            hideCompletion()
            return
          }
          completion.open = true
          completion.items = items
          completion.selected = 0
          completion.host = candidate.host
          completion.node = candidate.node
          completion.start = candidate.start
          completion.end = candidate.end
          completion.language = language
          completion.word = word
          renderCompletion()
        }

        /** Отложить пересчёт автодополнения до завершения текущего события. */
        function scheduleCompletionUpdate() {
          if (disposed || completionTimer !== 0) return
          completionTimer = window.setTimeout(() => {
            completionTimer = 0
            try {
              updateCompletion()
            } catch (error) {
              console.warn('[spellkit] completion update failed', error)
            }
          }, 0)
        }

        /** Обработчик ввода в композере: текст изменился — пересчитать список. */
        function onComposerInput(event) {
          if (disposed) return
          if (event && event.isComposing) {
            hideCompletion()
            return
          }
          const target = event && event.target
          const host = target && typeof target.closest === 'function'
            ? target.closest(COMPOSER_INPUT_SELECTOR)
            : null
          if (host === null) {
            hideCompletion()
            return
          }
          scheduleCompletionUpdate()
        }

        /**
         * Клавиши открытого автодополнения. Возвращает true, если событие
         * уже обработано и Т9/браузеру его видеть не нужно.
         * @param {KeyboardEvent} event
         * @returns {boolean}
         */
        function consumeCompletionKey(event) {
          event.preventDefault()
          // Не даём хосту (Lexical/React) увидеть Enter/Tab, которые уже
          // забрал открытый список: иначе Enter мог бы отправить сообщение.
          if (typeof event.stopPropagation === 'function') event.stopPropagation()
        }

        function handleCompletionKeyDown(event) {
          if (!completion.open) return false
          if (event.isComposing || event.keyCode === 229) return false
          if (event.ctrlKey || event.metaKey || event.altKey) return false
          const key = event.key
          if (key === 'Escape') {
            hideCompletion()
            consumeCompletionKey(event)
            return true
          }
          if (key === 'ArrowDown' || key === 'ArrowUp') {
            if (event.shiftKey) return false
            const count = completion.items.length
            if (count === 0) return false
            if (key === 'ArrowDown') {
              completion.selected = completion.selected < 0 ? 0 : (completion.selected + 1) % count
            } else {
              completion.selected = completion.selected <= 0 ? count - 1 : completion.selected - 1
            }
            paintCompletionSelection()
            consumeCompletionKey(event)
            return true
          }
          if (key === 'Enter' || key === 'Tab') {
            // Shift+Enter — перенос строки, Shift+Tab — фокус назад; подсказку
            // в этих случаях не принимаем. Обычно выбранный пункт есть всегда:
            // список открывается только для недописанного слова. Ветка
            // selected < 0 оставлена защитной (например, пустой список).
            if (event.shiftKey || completion.selected < 0) {
              hideCompletion()
              return false
            }
            consumeCompletionKey(event)
            acceptCompletion(completion.selected)
            return true
          }
          if (key === ' ' || key === 'ArrowLeft' || key === 'ArrowRight'
            || key === 'Home' || key === 'End') {
            hideCompletion()
            return false
          }
          return false
        }

        /**
         * Т9: исправить последнее слово перед пробелом, Tab или переносом строки.
         *
         * Срабатывает на keydown ДО того, как браузер обработает сам пробел,
         * Tab или перевод строки. Замену делает applyComposerFix — та же
         * штатная команда insertText, что и при выборе подсказки из меню,
         * поэтому модель Lexical остаётся согласованной. Затем обычное
         * действие клавиши продолжается уже после исправленного слова: Tab
         * уводит фокус из поля ввода (и слово остаётся исправленным), а
         * пробел/Enter вставляют границу. preventDefault не вызывается.
         */
        function onComposerKeyDown(event) {
          if (disposed || event.defaultPrevented) return
          // Горячие клавиши плагина — до автодополнения и Т9.
          if (handlePluginHotkey(event)) return
          // Сначала автодополнение: оно может забрать Enter/Tab/стрелки.
          // Если список не обработал клавишу, ниже сработает Т9.
          if (handleCompletionKeyDown(event)) return
          if (event.key !== ' ' && event.key !== 'Tab' && event.key !== 'Enter') return
          // Во время IME-композиции слово ещё не завершено.
          if (event.isComposing || event.keyCode === 229) return
          if (event.ctrlKey || event.metaKey || event.altKey) return
          const target = event.target
          const host = target && typeof target.closest === 'function'
            ? target.closest(COMPOSER_INPUT_SELECTOR)
            : null
          if (host === null) return
          const candidate = composerWordBeforeCaret()
          if (candidate === null || candidate.host !== host) return
          const language = candidate.language
          if (language === null || !autocorrectEnabled(language)) return
          const engine = engines[language]
          if (engine === null) return
          const correction = engine.autocorrect(candidate.word)
          if (correction === null) return
          const display = matchCase(candidate.word, correction)
          if (display === candidate.word) return
          if (!applyComposerFix(host, candidate.node, candidate, display)) return
          lastAutocorrect = {
            host,
            node: candidate.node,
            start: candidate.start,
            end: candidate.start + display.length,
            original: candidate.word,
            replacement: display,
            at: Date.now(),
          }
          console.info(`[spellkit] T9 fixed «${candidate.word}» → «${display}» in composer`)
        }

        /** Создать (лениво) короткий индикатор статуса. */
        function getStatusElement() {
          if (statusElement !== null) return statusElement
          const element = document.createElement('div')
          element.className = 'my-spellcheck-status'
          element.setAttribute('role', 'status')
          element.setAttribute('aria-live', 'polite')
          element.setAttribute('data-spellcheck-skip', '')
          element.hidden = true
          if (document.body && typeof document.body.appendChild === 'function') {
            document.body.appendChild(element)
          }
          statusElement = element
          return element
        }

        /**
         * Показать короткое уведомление. details добавляет сводку по всем
         * опциям с учётом временных переключателей текущей сессии.
         */
        function showStatus(title, details = false) {
          if (disposed) return
          const element = getStatusElement()
          element.textContent = ''
          const heading = document.createElement('div')
          heading.className = 'my-spellcheck-status-title'
          heading.textContent = title
          element.appendChild(heading)
          if (details) {
            const mark = active => t(active ? 'statusOn' : 'statusOff')
            const lines = []
            if (sessionOff.master) lines.push(t('pauseOnNotice'))
            lines.push(`${t('statusSpellcheck')}: RU ${mark(languageEnabled('ru'))} · EN ${mark(languageEnabled('en'))}`)
            lines.push(`${t('statusT9')}: RU ${mark(autocorrectEnabled('ru'))} · EN ${mark(autocorrectEnabled('en'))}`)
            lines.push(`${t('statusAutocomplete')}: RU ${mark(autocompleteEnabled('ru'))} · EN ${mark(autocompleteEnabled('en'))}`)
            for (const line of lines) {
              const row = document.createElement('div')
              row.textContent = line
              element.appendChild(row)
            }
          }
          element.hidden = false
          if (statusTimer !== 0) window.clearTimeout(statusTimer)
          statusTimer = window.setTimeout(() => {
            statusTimer = 0
            if (statusElement !== null) statusElement.hidden = true
          }, details ? 5200 : 2400)
        }

        /** Скрыть индикатор статуса (при выгрузке плагина). */
        function hideStatus() {
          if (statusTimer !== 0) window.clearTimeout(statusTimer)
          statusTimer = 0
          if (statusElement !== null) statusElement.hidden = true
        }

        /** Есть ли хотя бы один язык, где данная функция сейчас реально активна. */
        function sessionFeatureActive(feature) {
          if (feature === 't9') return autocorrectEnabled('ru') || autocorrectEnabled('en')
          if (feature === 'autocomplete') return autocompleteEnabled('ru') || autocompleteEnabled('en')
          return languageEnabled('ru') || languageEnabled('en')
        }

        /** Пауза всех трёх функций; снятие возвращает прежние временные состояния. */
        function toggleMasterPause() {
          sessionOff.master = !sessionOff.master
          hideCompletion()
          resetNodeCache()
          scheduleScan(0)
          showStatus(t(sessionOff.master ? 'pauseOnNotice' : 'pauseOffNotice'), true)
        }

        /** Временный переключатель одной функции на текущую сессию. */
        function toggleSessionFeature(feature) {
          if (sessionOff.master) {
            showStatus(t('pauseOnNotice'), true)
            return
          }
          sessionOff[feature] = !sessionOff[feature]
          hideCompletion()
          resetNodeCache()
          scheduleScan(0)
          const prefix = feature === 't9' ? 't9' : feature === 'autocomplete' ? 'autocomplete' : 'spellcheck'
          const title = sessionOff[feature]
            ? t(`${prefix}OffNotice`)
            : sessionFeatureActive(feature) ? t(`${prefix}OnNotice`) : t('statusTitle')
          showStatus(title, true)
        }

        /** Ctrl+Alt+D: добавить слово под курсором в пользовательский словарь. */
        function addWordAtCaret() {
          const candidate = composerWordBeforeCaret()
          if (candidate === null || candidate.word === '') {
            showStatus(t('noWordNotice'), false)
            return
          }
          addUserWord(candidate.word)
          showStatus(`${t('wordAddedNotice')}: «${candidate.word}»`, false)
        }

        /**
         * Ctrl+Alt+Z: отменить последнее автоисправление Т9 и добавить
         * исходное слово в словарь. Срабатывает, только если исправленное
         * слово всё ещё стоит на своём месте и текст не изменился.
         */
        function undoLastAutocorrectAndAdd() {
          const last = lastAutocorrect
          lastAutocorrect = null
          if (!last || !last.node || !last.node.isConnected) {
            showStatus(t('noUndoNotice'), false)
            return
          }
          const current = tokenize(last.node.nodeValue || '')
            .find(token => token.start === last.start && token.end === last.end)
          if (!current || current.word !== last.replacement) {
            showStatus(t('noUndoNotice'), false)
            return
          }
          if (!applyComposerFix(last.host, last.node, current, last.original)) {
            showStatus(t('noUndoNotice'), false)
            return
          }
          addUserWord(last.original)
          showStatus(`${t('undoAndAddNotice')}: «${last.original}»`, false)
        }

        /** Выполнить действие, назначенное на горячую клавишу. */
        function handleHotkeyAction(action) {
          if (action === 'pause') toggleMasterPause()
          else if (action === 'toggleT9') toggleSessionFeature('t9')
          else if (action === 'toggleAutocomplete') toggleSessionFeature('autocomplete')
          else if (action === 'toggleSpellcheck') toggleSessionFeature('spellcheck')
          else if (action === 'addWord') addWordAtCaret()
          else if (action === 'undoAndAdd') undoLastAutocorrectAndAdd()
          else if (action === 'showStatus') showStatus(t('statusTitle'), true)
        }

        /**
         * Горячие клавиши плагина. Сравниваем физические коды клавиш, поэтому
         * сочетания работают в русской и английской раскладке. Не срабатываем
         * в чужих полях ввода и в редакторе самих хоткеев.
         */
        function handlePluginHotkey(event) {
          if (disposed || event.defaultPrevented || event.repeat) return false
          if (event.isComposing || event.keyCode === 229) return false
          const target = event.target
          if (target && typeof target.closest === 'function') {
            if (target.closest('[data-spellkit-hotkey-editor]')) return false
            if (target.closest(COMPOSER_INPUT_SELECTOR) === null) {
              const tag = target.tagName ? String(target.tagName).toLowerCase() : ''
              if (target.isContentEditable || tag === 'input' || tag === 'textarea' || tag === 'select') return false
            }
          }
          for (const action of HOTKEY_ACTIONS) {
            const parsed = normalizeHotkey(hotkeys[action.id])
            if (parsed === null) continue
            if (event.ctrlKey !== parsed.ctrl || event.altKey !== parsed.alt
              || event.shiftKey !== parsed.shift || event.metaKey !== parsed.meta) continue
            if (event.code !== parsed.code) continue
            event.preventDefault()
            if (typeof event.stopPropagation === 'function') event.stopPropagation()
            handleHotkeyAction(action.id)
            return true
          }
          return false
        }

        /** Запомнить слово в пользовательском словаре и сохранить его. */
        function addUserWord(word) {
          const lower = word.toLowerCase()
          if (userWords.has(lower)) return
          userWords.add(lower)
          for (const language of ['ru', 'en']) {
            if (engines[language] !== null) engines[language].addUserWord(lower)
          }
          writeStoredList(STORAGE_USER, [...userWords])
          resetNodeCache()
          scheduleScan(0)
        }

        /**
         * Действия контекстного меню для конкретного слова.
         * @param {{ word: string, occurrence?: string }} value - цель из ctx.contextMenus.open.
         */
        function menuActions(value) {
          const word = String(value && value.word ? value.word : '')
          if (word === '') return []
          const language = languageOf(word)
          if (language === null || !languageEnabled(language)) return []
          const engine = engines[language]
          if (engine === null) {
            void ensureEngine(language)
            return [{ id: 'loading', label: t('unavailable'), disabled: true }]
          }
          const target = occurrences.get(String(value && value.occurrence ? value.occurrence : '')) ?? null
          /** @type {Array<{id: string, label: string, run?: () => void, disabled?: boolean, separatorBefore?: boolean}>} */
          const actions = []
          // Не больше пяти вариантов: длинный список превращает меню в свалку,
          // а первые кандидаты и так самые правдоподобные.
          const suggestions = engine.suggest(word).slice(0, MAX_MENU_SUGGESTIONS)
          if (suggestions.length > 0) {
            actions.push({ id: 'suggest-header', label: t('suggestHeader'), disabled: true })
            for (let index = 0; index < suggestions.length; index += 1) {
              const suggestion = suggestions[index]
              actions.push({
                id: `apply-${index}`,
                label: suggestion.word,
                run: () => {
                  const result = target === null
                    ? { ok: false, composer: false }
                    : applyFix(target, suggestion.word)
                  if (result.ok) {
                    // Успешная замена не показывает уведомление: исправленное
                    // слово уже видно на месте, лишний тост только мешает.
                    console.info(`[spellkit] fixed «${word}» → «${matchCase(word, suggestion.word)}» in ${result.composer ? 'composer' : 'transcript'}`)
                  } else {
                    // Текст перерисовался между кликом и выбором: молчать нельзя,
                    // иначе выглядит как поломка.
                    ctx.contextMenus.notify(t('failed'))
                  }
                  occurrences.delete(String(value.occurrence ?? ''))
                },
              })
            }
          }
          actions.push({
            id: 'add-dictionary',
            label: t('addToDictionary'),
            separatorBefore: suggestions.length > 0,
            run: () => { addUserWord(word) },
          })
          actions.push({
            id: 'ignore-session',
            label: t('ignoreSession'),
            run: () => {
              ignoredWords.add(word.toLowerCase())
              for (const candidate of ['ru', 'en']) {
                if (engines[candidate] !== null) engines[candidate].addIgnored(word.toLowerCase())
              }
              // Кэш диапазонов помнит прежнее решение для этого узла, поэтому
              // сбрасываем его целиком: иначе подчёркивание останется висеть.
              resetNodeCache()
              scheduleScan(0)
            },
          })
          return actions
        }

        /**
         * Открыть меню хоста для найденного слова и запомнить жест.
         * @param {{ node: Text, start: number, end: number, word: string }} target
         * @param {{ x: number, y: number }} point
         */
        function openWordMenu(target, point) {
          occurrenceSeq += 1
          const occurrence = String(occurrenceSeq)
          occurrences.set(occurrence, target)
          // Карта не должна расти: держим только последние вхождения.
          if (occurrences.size > 20) occurrences.delete(occurrences.keys().next().value)
          lastOpen = { word: target.word, at: Date.now() }
          console.info(`[spellkit] menu for «${target.word}» in ${composerHostOf(target.node) === null ? 'transcript' : 'composer'}`)
          ctx.contextMenus.open(
            { kind: TARGET_KIND, value: { word: target.word, occurrence } },
            point,
          )
        }

        /**
         * Правый клик на уровне указателя.
         *
         * Нативное меню Electron приходит из главного процесса и не всегда
         * уважает preventDefault на contextmenu, поэтому жест отменяется ещё
         * здесь: у Chromium это надёжно убирает и нативное меню, и выделение
         * слова под курсором.
         */
        function onPointerDown(event) {
          if (completion.open && !(completionElement
            && typeof completionElement.contains === 'function'
            && completionElement.contains(event.target))) {
            hideCompletion()
          }
          if (disposed || event.button !== 2) return
          const target = wordAtPoint(event.clientX, event.clientY)
          if (target === null) return
          const language = target.language
          if (language === null || !languageEnabled(language)) return
          const engine = engines[language]
          if (engine === null) {
            void ensureEngine(language)
            return
          }
          if (!engine.shouldFlag(target.word)) return
          event.preventDefault()
          openWordMenu(target, { x: event.clientX, y: event.clientY })
        }

        /** Обработчик contextmenu: клавиатура и случаи, когда pointerdown не пришёл. */
        function onContextMenu(event) {
          if (disposed) return
          const target = wordAtPoint(event.clientX, event.clientY)
          if (target === null) return
          const language = target.language
          if (language === null || !languageEnabled(language)) return
          const engine = engines[language]
          if (engine === null) {
            void ensureEngine(language)
            return
          }
          if (!engine.shouldFlag(target.word)) return
          // preventDefault обязателен: иначе штатный обработчик хоста закроет
          // уже открытое меню (он реагирует на неотменённый contextmenu).
          event.preventDefault()
          // Меню уже открыто обработчиком pointerdown. Повторный open() по тому
          // же слову хост понял бы как повторный жест и закрыл меню.
          if (lastOpen.word === target.word && Date.now() - lastOpen.at < 500) return
          openWordMenu(target, { x: event.clientX, y: event.clientY })
        }

        /** Запуск: стили, наблюдатели, отложенная загрузка словаря. */
        function start() {
          if (typeof CSS === 'undefined' || !CSS.highlights) {
            // Без подсветки меню по правому клику всё равно полезно, поэтому
            // продолжаем работу, только предупреждаем один раз.
            console.warn('[spellkit] CSS.highlights недоступен: подчёркивание не будет показано')
          }
          // Стиль добавляется в head; если документа ещё нет (теоретически при
          // очень ранней активации), плагин не должен падать внутри хоста.
          try {
            if (document.head) document.head.appendChild(styleElement)
          } catch (error) {
            console.warn('[spellkit] style injection failed', error)
          }
          try {
            observer = new MutationObserver(() => { scheduleScan() })
            observer.observe(document.body, { childList: true, subtree: true, characterData: true })
          } catch (error) {
            console.warn('[spellkit] observer setup failed', error)
          }
          document.addEventListener('pointerdown', onPointerDown, true)
          document.addEventListener('contextmenu', onContextMenu, true)
          document.addEventListener('keydown', onComposerKeyDown, true)
          document.addEventListener('input', onComposerInput, true)
          document.addEventListener('selectionchange', onCaretMove)
          document.addEventListener('focusin', onCaretMove, true)
          document.addEventListener('focusout', onCaretMove, true)
          // Словарь грузим сразу, но не блокируя первый кадр интерфейса.
          // Хэндл таймера храним: иначе после выгрузки плагина словарь всё
          // равно распакуется и соберётся (сотни миллисекунд на главном потоке).
          loadTimer = window.setTimeout(() => {
            loadTimer = 0
            warmEnabledDictionaries()
          }, 150)
          return () => {
            disposed = true
            if (scanTimer !== 0) window.clearTimeout(scanTimer)
            scanTimer = 0
            if (loadTimer !== 0) window.clearTimeout(loadTimer)
            loadTimer = 0
            if (completionTimer !== 0) window.clearTimeout(completionTimer)
            completionTimer = 0
            hideCompletion()
            hideStatus()
            if (completionElement !== null) {
              if (typeof completionElement.remove === 'function') completionElement.remove()
              completionElement = null
            }
            if (statusElement !== null) {
              if (typeof statusElement.remove === 'function') statusElement.remove()
              statusElement = null
            }
            occurrences.clear()
            restoreNativeSpelling()
            observer?.disconnect()
            observer = null
            document.removeEventListener('pointerdown', onPointerDown, true)
            document.removeEventListener('contextmenu', onContextMenu, true)
            document.removeEventListener('keydown', onComposerKeyDown, true)
            document.removeEventListener('input', onComposerInput, true)
            document.removeEventListener('selectionchange', onCaretMove)
            document.removeEventListener('focusin', onCaretMove, true)
            document.removeEventListener('focusout', onCaretMove, true)
            styleElement.remove()
            if (highlightSupported()) CSS.highlights.delete(HIGHLIGHT_NAME)
          }
        }

        ctx.effect(() => ctx.locale.register(NAMESPACE, DICTIONARIES), 'spellkit: locale')
        ctx.effect(() => ctx.contextMenus.register({
          id: 'spellkit',
          target: TARGET_KIND,
          order: 0,
          resolve: value => menuActions(value),
        }), 'spellkit: context menu')
        ctx.effect(start, 'spellkit: highlight lifetime')

        /**
         * Страница настроек на вкладке Plugins. Переключатели проверки, Т9 и
         * автодополнения пишут булевы поля Config; применяются они сразу, без
         * перезагрузки, потому что поля объявлены .volatile() в хост-части.
         */
        function SettingsPage(props) {
          const translate = props && typeof props.t === 'function' ? props.t : t
          const [snapshot, setSnapshot] = React.useState(() => configForm.getSnapshot())
          const [saving, setSaving] = React.useState(null)
          const [failed, setFailed] = React.useState(false)
          const [recordingHotkey, setRecordingHotkey] = React.useState(null)
          const [hotkeyError, setHotkeyError] = React.useState(null)
          React.useEffect(() => configForm.subscribe(() => {
            setSnapshot(configForm.getSnapshot())
          }), [])

          const value = snapshot && snapshot.value && typeof snapshot.value === 'object'
            ? snapshot.value
            : {}
          const loading = snapshot.status === 'loading'
          const unavailable = snapshot.status === 'unavailable'
          const readOnly = snapshot.writable === false
          const controlsDisabled = loading || unavailable || readOnly || saving !== null
          const checkingRussian = value.checkRussian !== false
          const checkingEnglish = value.checkEnglish !== false

          const toggle = async (field, next) => {
            if (controlsDisabled) return
            setSaving(field)
            setFailed(false)
            try {
              const accepted = await configForm.set(field, next)
              if (!accepted) {
                setFailed(true)
                setSnapshot(configForm.getSnapshot())
              }
            } catch (error) {
              console.warn('[spellkit] failed to save setting', error)
              setFailed(true)
              setSnapshot(configForm.getSnapshot())
            } finally {
              setSaving(null)
            }
          }

          const hotkeyValue = value.hotkeys && typeof value.hotkeys === 'object'
            ? value.hotkeys
            : {}
          const effectiveHotkey = (field) => {
            const configured = Object.hasOwn(hotkeyValue, field) ? hotkeyValue[field] : DEFAULT_HOTKEYS[field]
            if (typeof configured === 'string' && configured.trim() === '') return ''
            return normalizeHotkey(configured)?.canonical ?? DEFAULT_HOTKEYS[field]
          }

          const saveHotkey = async (field, combo) => {
            if (controlsDisabled) return
            setSaving(`hotkey:${field}`)
            setFailed(false)
            try {
              const next = { ...DEFAULT_HOTKEYS, ...hotkeyValue, [field]: combo }
              const accepted = await configForm.set('hotkeys', next)
              if (!accepted) {
                setFailed(true)
                setSnapshot(configForm.getSnapshot())
              }
            } catch (error) {
              console.warn('[spellkit] failed to save hotkey', error)
              setFailed(true)
              setSnapshot(configForm.getSnapshot())
            } finally {
              setSaving(null)
            }
          }

          const onHotkeyKeyDown = (event, field) => {
            if (recordingHotkey !== field) return
            if (typeof event.preventDefault === 'function') event.preventDefault()
            if (typeof event.stopPropagation === 'function') event.stopPropagation()
            if (event.key === 'Escape') {
              setRecordingHotkey(null)
              setHotkeyError(null)
              return
            }
            const noModifiers = !event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey
            if ((event.key === 'Backspace' || event.key === 'Delete') && noModifiers) {
              setRecordingHotkey(null)
              setHotkeyError(null)
              void saveHotkey(field, '')
              return
            }
            const combo = hotkeyFromEvent(event)
            if (combo === null) {
              setHotkeyError('hotkeyInvalid')
              return
            }
            const conflict = HOTKEY_ACTIONS.some(action => action.id !== field
              && effectiveHotkey(action.id) === combo)
            if (conflict) {
              setHotkeyError('hotkeyConflict')
              return
            }
            setRecordingHotkey(null)
            setHotkeyError(null)
            void saveHotkey(field, combo)
          }

          const row = (field, title, hint, options = {}) => {
            const checked = options.defaultOn ? value[field] !== false : value[field] === true
            const rowDisabled = controlsDisabled || options.disabled === true
            return React.createElement('div', {
              className: 'my-spellcheck-setting',
              'data-spellcheck-setting': field,
            },
            React.createElement('div', { className: 'my-spellcheck-setting-copy' },
              React.createElement('div', { className: 'my-spellcheck-setting-title' }, title),
              React.createElement('div', { className: 'my-spellcheck-setting-hint' }, hint)),
            React.createElement('button', {
              type: 'button',
              role: 'switch',
              className: `my-spellcheck-switch${checked ? ' is-on' : ''}`,
              'aria-label': title,
              'aria-checked': checked,
              'aria-busy': saving === field,
              disabled: rowDisabled,
              onClick: () => { void toggle(field, !checked) },
            }, React.createElement('span', {
              className: 'my-spellcheck-switch-thumb',
              'aria-hidden': 'true',
            })))
          }

          const hotkeyRow = (action) => {
            const recording = recordingHotkey === action.id
            const label = translate(action.labelKey)
            const shown = recording ? translate('hotkeyRecording') : (effectiveHotkey(action.id) || '—')
            return React.createElement('div', {
              className: 'my-spellcheck-hotkey-row',
              'data-spellcheck-hotkey': action.id,
            },
            React.createElement('div', { className: 'my-spellcheck-hotkey-label' }, label),
            React.createElement('div', { className: 'my-spellcheck-hotkey-actions' },
              React.createElement('button', {
                type: 'button',
                className: `my-spellcheck-hotkey-button${recording ? ' is-recording' : ''}`,
                'data-spellkit-hotkey-editor': action.id,
                'aria-label': `${label}: ${shown}`,
                disabled: controlsDisabled,
                onClick: () => { setRecordingHotkey(action.id); setHotkeyError(null) },
                onKeyDown: (event) => { onHotkeyKeyDown(event, action.id) },
                onBlur: () => {
                  if (recordingHotkey === action.id) {
                    setRecordingHotkey(null)
                    setHotkeyError(null)
                  }
                },
              }, shown),
              React.createElement('button', {
                type: 'button',
                className: 'my-spellcheck-hotkey-reset',
                disabled: controlsDisabled,
                onClick: () => {
                  setRecordingHotkey(null)
                  setHotkeyError(null)
                  void saveHotkey(action.id, DEFAULT_HOTKEYS[action.id])
                },
              }, translate('hotkeyReset'))))
          }

          return React.createElement('div', {
            className: 'my-spellcheck-settings',
            'data-my-spellcheck-settings': '',
          },
          loading
            ? React.createElement('p', { className: 'my-spellcheck-settings-note', role: 'status' }, translate('settingsLoading'))
            : null,
          unavailable
            ? React.createElement('p', { className: 'my-spellcheck-settings-note', role: 'status' }, translate('settingsUnavailable'))
            : null,
          readOnly && !unavailable && !loading
            ? React.createElement('p', { className: 'my-spellcheck-settings-note', role: 'status' }, translate('settingsReadOnly'))
            : null,
          React.createElement('div', { className: 'my-spellcheck-settings-group' },
            React.createElement('div', null,
              React.createElement('h4', { className: 'my-spellcheck-settings-title' }, translate('settingsTitle')),
              React.createElement('p', { className: 'my-spellcheck-settings-lead' }, translate('settingsLead'))),
            row('checkRussian', translate('checkRussian'), translate('checkRussianHint'), { defaultOn: true }),
            row('checkEnglish', translate('checkEnglish'), translate('checkEnglishHint'), { defaultOn: true })),
          React.createElement('div', { className: 'my-spellcheck-settings-group' },
            React.createElement('div', null,
              React.createElement('h4', { className: 'my-spellcheck-settings-title' }, translate('t9Title')),
              React.createElement('p', { className: 'my-spellcheck-settings-lead' }, translate('t9Lead'))),
            row('autocorrectRussian', translate('t9Russian'),
              translate(checkingRussian ? 't9RussianHint' : 'needsCheck'),
              { defaultOn: true, disabled: !checkingRussian }),
            row('autocorrectEnglish', translate('t9English'),
              translate(checkingEnglish ? 't9EnglishHint' : 'needsCheck'),
              { defaultOn: true, disabled: !checkingEnglish })),
          React.createElement('div', { className: 'my-spellcheck-settings-group' },
            React.createElement('div', null,
              React.createElement('h4', { className: 'my-spellcheck-settings-title' }, translate('autocompleteTitle')),
              React.createElement('p', { className: 'my-spellcheck-settings-lead' }, translate('autocompleteLead'))),
            row('autocompleteRussian', translate('autocompleteRussian'),
              translate(checkingRussian ? 'autocompleteRussianHint' : 'needsCheck'),
              { disabled: !checkingRussian }),
            row('autocompleteEnglish', translate('autocompleteEnglish'),
              translate(checkingEnglish ? 'autocompleteEnglishHint' : 'needsCheck'),
              { disabled: !checkingEnglish })),
          React.createElement('div', { className: 'my-spellcheck-settings-group' },
            React.createElement('div', null,
              React.createElement('h4', { className: 'my-spellcheck-settings-title' }, translate('hotkeysTitle')),
              React.createElement('p', { className: 'my-spellcheck-settings-lead' }, translate('hotkeysLead'))),
            React.createElement('div', { className: 'my-spellcheck-hotkeys' },
              HOTKEY_ACTIONS.map(action => hotkeyRow(action))),
            hotkeyError
              ? React.createElement('p', { className: 'my-spellcheck-settings-error', role: 'alert' }, translate(hotkeyError))
              : null),
          failed
            ? React.createElement('p', { className: 'my-spellcheck-settings-error', role: 'alert' }, translate('settingsError'))
            : null)
        }

        if (React !== null && typeof ctx.slots.inject === 'function' && typeof ctx.slots.register === 'function') {
          ctx.effect(() => ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
            name: 'plugins.bundle.config',
            key: BUNDLE_KEY,
            locale: NAMESPACE,
          }, SettingsPage)), 'spellkit: settings page')
        }

        // Отладочный доступ для тестов сборки: сами тесты выполняются в Node
        // и вызывают чистые функции ядра, здесь же проверяется только то, что
        // фабрика собралась и экспортирует ожидаемый контракт.
        if (typeof globalThis === 'object' && globalThis.__MY_SPELLCHECK_PROBE__ === true) {
          globalThis.__mySpellcheck = {
            apply: pluginHandle?.apply,
            tokenize,
            matchCase,
            wordKey,
            NAMESPACE,
            TARGET_KIND,
            HIGHLIGHT_NAME,
          }
        }
      },
    }
    pluginHandle = plugin
    return plugin
  },
})
