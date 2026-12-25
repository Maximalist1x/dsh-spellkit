/**
 * Ядро проверки русской и английской орфографии.
 *
 * Модуль намеренно не зависит от DOM и от React: он собирается в браузерный
 * артефакт плагина (см. tools/build.mjs) и одновременно импортируется
 * unit-тестами в Node. Поэтому здесь только чистые функции и структуры данных.
 *
 * Русский словарь: hunspell-совместимые файлы ru_RU.dic / ru_RU.aff
 * (LibreOffice/dictionaries, словарь russian-words, MIT). Мы НЕ разворачиваем
 * 146 тысяч основ в полный список форм (это миллионы строк и сотни мегабайт
 * памяти в браузере). Вместо этого применяется тот же алгоритм, что и в
 * hunspell: для проверяемого слова перебираются правила суффиксов (SFX),
 * восстанавливается основа, и она ищется в словаре основ с нужным флагом.
 * Английский словарь (en_US Hunspell, данные dictionary-en) разворачивается
 * в список словоформ при сборке, поэтому в браузере он проверяется как
 * обычный словарь основ без аффиксных правил.
 *
 * Инварианты:
 *  - Состояние движка после создания неизменно, кроме кэшей (они не влияют
 *    на результат проверки, только на скорость).
 *  - `check` возвращает true для любого слова, которое словарь считает
 *    корректным, включая формы, полученные через SFX-правила.
 *  - `suggest` никогда не возвращает исходное слово и только слова, которые
 *    сам движок считает корректными (защита от «исправления» на опечатку).
 */

/** Минимальная длина слова, которое вообще рассматривается как проверяемое. */
const MIN_WORD_LENGTH = 3;

/** Максимальное расстояние Дамерау-Левенштейна для кандидатов в исправления. */
const MAX_SUGGEST_DISTANCE = 2;

/**
 * Порог частотности для слов с заглавной буквы.
 *
 * Слово с заглавной буквы — это либо начало предложения, либо имя или
 * название. Чтобы не подчёркивать фамилии и бренды («Нуриевым» → «Нутриевым»),
 * для таких слов требуем очень частотное исправление.
 */
const CAPITALIZED_RANK_LIMIT = 3000;

/**
 * Порог частотности для коротких исправлений (до 8 букв).
 *
 * Слова из частотного списка встречаются в живой речи, поэтому исправление
 * на них правдоподобно. Слова редких рангов (например «кыш», «теплой»,
 * «банд») — случайные соседи технических заимствований, их не принимаем.
 */
const TRUSTED_CANDIDATE_RANK_LIMIT = 15000;

/**
 * Порог частотности для совсем коротких исправлений (до 5 букв).
 *
 * Коротких слов в языке много, и рядом с любым заимствованием почти всегда
 * найдётся «сосед» из трёх букв («кэш» → «куш», «юнит» → «мнит»). Поэтому для
 * коротких кандидатов требуем действительно массовое слово.
 */
const SHORT_CANDIDATE_RANK_LIMIT = 3000;

/**
 * Английские пороги частотности кандидатов.
 *
 * В английском короткие слова часто отличаются одной буквой от других
 * настоящих слов, а редкие словарные формы легко оказываются соседями
 * технических терминов. Поэтому кандидат обязан быть в верхней части
 * частотного списка; короткие кандидаты — в самой верхней.
 */
const EN_TRUSTED_CANDIDATE_RANK_LIMIT = 30000;
const EN_SHORT_CANDIDATE_RANK_LIMIT = 3000;

/**
 * Гласные, которые путают при наборе.
 *
 * В русском ошибка в гласной — самый частый вид опечатки, и путают почти любые
 * гласные: «синию» вместо «синюю», «сабака» вместо «собака», «карова» вместо
 * «корова», «правельно» вместо «правильно». Поэтому все гласные считаем
 * взаимозаменяемыми, а отсекают мусор другие правила: кандидат должен быть
 * частотным словом (или длинным) и правдоподобным по согласным.
 */
const VOWELS_RU = new Set(['а', 'е', 'ё', 'и', 'о', 'у', 'ы', 'э', 'ю', 'я']);

/** Пары согласных, которые путают на слух и при быстрой печати. */
const VOICING_PAIRS = [
  ['б', 'п'], ['в', 'ф'], ['г', 'к'], ['г', 'х'], ['д', 'т'],
  ['ж', 'ш'], ['з', 'с'], ['л', 'м'],
];

/** Ряды клавиатуры ЙЦУКЕН: соседние буквы в ряду путают при наборе. */
const KEYBOARD_ROWS_RU = ['йцукенгшщзхъ', 'фывапролджэ', 'ячсмитьбю'];

/** Английские гласные и ряды QWERTY для модели опечаток. */
const VOWELS_EN = new Set(['a', 'e', 'i', 'o', 'u']);
const KEYBOARD_ROWS_EN = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'];

/** Пары букв, которые в английском путают на слух или при быстрой печати. */
const CONFUSION_PAIRS_EN = [
  ['c', 'k'], ['c', 's'], ['s', 'z'], ['i', 'y'],
  ['b', 'p'], ['d', 't'], ['g', 'j'], ['m', 'n'], ['v', 'w'],
];

/** Буквы, которые Т9 считает «гласными» при уверенной замене: гласные и «й». */
const T9_RU_VOWEL_LIKE = new Set([...VOWELS_RU, 'й']);

/** Окончания фамилий и названий во множественном числе: Ивановы, Маршалловы. */
const RU_PLURAL_NAME_ENDING = /(?:овы|евы|ины|ыны)$/u;

/**
 * `longer` получается из `shorter` вставкой второй копии уже стоящей рядом
 * согласной? Так «маршаловы» превращается в «маршалловы», а не в «маршалов».
 * @param {string} shorter - нижний регистр.
 * @param {string} longer - нижний регистр.
 * @returns {boolean}
 */
function isDoubledLetterInsertion(shorter, longer) {
  if (longer.length !== shorter.length + 1) return false;
  for (let i = 0; i < longer.length - 1; i += 1) {
    if (longer[i] !== longer[i + 1]) continue;
    if (longer.slice(0, i) + longer.slice(i + 1) === shorter) return true;
  }
  return false;
}

/** Одинарная замена буквы правдоподобна для опечатки в данном языке? */
function isPlausibleSubstitution(from, to, language = 'ru') {
  if (from === to) return true;
  const vowels = language === 'en' ? VOWELS_EN : VOWELS_RU;
  const rows = language === 'en' ? KEYBOARD_ROWS_EN : KEYBOARD_ROWS_RU;
  const pairs = language === 'en' ? CONFUSION_PAIRS_EN : VOICING_PAIRS;
  if (vowels.has(from) && vowels.has(to)) return true;
  for (const [first, second] of pairs) {
    if ((from === first && to === second) || (from === second && to === first)) return true;
  }
  for (const row of rows) {
    const left = row.indexOf(from);
    const right = row.indexOf(to);
    if (left >= 0 && right >= 0 && Math.abs(left - right) === 1) return true;
  }
  return false;
}

/** Предел кэшей, чтобы долгая сессия не росла бесконечно. */
const CACHE_LIMIT = 20000;

/** Максимум кандидатов, попадающих в меню правой кнопки. */
const MAX_SUGGESTIONS = 8;

/**
 * Регэксп одного слова: кириллица или латиница. Дефис и апостроф намеренно
 * не входят, поэтому «какой-то» и «don't» распадаются на независимые слова —
 * так подчёркивание и подсказки относятся к конкретной части сложного слова.
 */
const TOKEN_RE = /[A-Za-zА-Яа-яЁё]+/gu;

/** Язык слова по его алфавиту; смешанные токены не проверяются. */
function languageOf(word) {
  if (/^[А-Яа-яЁё]+$/u.test(word)) return 'ru';
  if (/^[A-Za-z]+$/u.test(word)) return 'en';
  return null;
}

/** Набор символов, которые считаются «буквами» при разборе условий в .aff. */
const CONDITION_SPECIAL = new Set(['[', ']', '.', '^', '-', '\\']);

/**
 * Разбить текст на слова с их позициями в исходной строке.
 * Позиции нужны, чтобы построить Range для подсветки (CSS Custom Highlight API
 * работает с диапазонами внутри текстовых узлов, а не с индексами в строке).
 * @param {string} text - содержимое текстового узла.
 * @returns {Array<{ word: string, start: number, end: number, language: string | null }>}
 */
function tokenize(text) {
  const result = [];
  if (!text) return result;
  TOKEN_RE.lastIndex = 0;
  let match;
  while ((match = TOKEN_RE.exec(text)) !== null) {
    result.push({
      word: match[0],
      start: match.index,
      end: match.index + match[0].length,
      language: languageOf(match[0]),
    });
  }
  return result;
}

/**
 * Привести «ё» к «е» для сравнения.
 *
 * Русскоязычные пользователи массово печатают «е» вместо «ё», и в чате это
 * не считается ошибкой. Нормализация применяется только при сравнении и
 * вычислении расстояния; показываем мы всегда словарную форму с «ё».
 * @param {string} word
 * @returns {string}
 */
function normalizeYo(word) {
  return word.replace(/ё/g, 'е').replace(/Ё/g, 'Е');
}

/**
 * Расстояние Дамерау-Левенштейна (вариант «optimal string alignment»).
 *
 * Реализация намеренно простая и без зависимостей: слова короткие (до ~30
 * символов), а вызывается функция только для кандидатов при подборе
 * исправлений. `limit` позволяет оборвать вычисление, если разница уже
 * заведомо больше допустимой — это заметно ускоряет перебор.
 * @param {string} a
 * @param {string} b
 * @param {number} limit - максимальное интересующее расстояние.
 * @returns {number} расстояние либо limit + 1, если оно больше лимита.
 */
function distance(a, b, limit = MAX_SUGGEST_DISTANCE) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  const n = a.length;
  const m = b.length;
  // prev2/prev1/current — три строки матрицы; памяти O(m), а не O(n*m).
  let prev2 = new Array(m + 1).fill(0);
  let prev1 = new Array(m + 1).fill(0);
  let current = new Array(m + 1).fill(0);
  for (let j = 0; j <= m; j += 1) prev1[j] = j;
  for (let i = 1; i <= n; i += 1) {
    current[0] = i;
    let rowMin = current[0];
    for (let j = 1; j <= m; j += 1) {
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
      let value = Math.min(prev1[j] + 1, current[j - 1] + 1, prev1[j - 1] + cost);
      // Перестановка соседних символов — самая частая опечатка при быстрой печати.
      if (i > 1 && j > 1
        && a.charCodeAt(i - 1) === b.charCodeAt(j - 2)
        && a.charCodeAt(i - 2) === b.charCodeAt(j - 1)) {
        value = Math.min(value, prev2[j - 2] + 1);
      }
      current[j] = value;
      if (value < rowMin) rowMin = value;
    }
    if (rowMin > limit) return limit + 1;
    const recycled = prev2;
    prev2 = prev1;
    prev1 = current;
    current = recycled;
  }
  return prev1[m];
}

/**
 * Порядок английских подсказок среди одинаково правдоподобных кандидатов.
 *
 * В английском пропущенная буква — очень частая опечатка, поэтому
 * «helo → hello» и «adress → address» должны стоять выше случайных соседей
 * вроде «help» и «dress», даже если те встречаются в речи чаще. Это только
 * порядок в меню: решение о подчёркивании по-прежнему принимает weight.
 */
function englishSuggestionPriority(typo, candidate, d) {
  if (d !== 1) return 2;
  if (typo.length !== candidate.length) return candidate.length > typo.length ? 0.1 : 0.3;
  let differing = 0;
  let position = -1;
  for (let i = 0; i < typo.length; i += 1) {
    if (typo[i] !== candidate[i]) {
      differing += 1;
      position = i;
    }
  }
  // Равная длина и расстояние 1 при двух отличиях — перестановка соседних букв.
  if (differing === 2) return 0;
  if (differing === 1 && isPlausibleSubstitution(typo[position], candidate[position], 'en')) return 0.2;
  return 0.4;
}

/**
 * Положить значение в кэш, не давая ему расти бесконечно.
 *
 * При переполнении выбрасывается самый старый ключ (Map хранит порядок
 * вставки), а не весь кэш: полная очистка в долгой сессии означала бы
 * повторный дорогой пересчёт всех слов чата.
 * @param {Map<string, unknown>} cache
 * @param {string} key
 * @param {unknown} value
 */
function remember(cache, key, value) {
  if (cache.size >= CACHE_LIMIT) {
    const oldest = cache.keys().next();
    if (!oldest.done) cache.delete(oldest.value);
  }
  cache.set(key, value);
}

/**
 * Разобрать .aff: TRY-алфавит и правила суффиксов.
 *
 * Формат строк: заголовок блока `SFX флаг перекрёстный количество`, затем
 * правила `SFX флаг отрезать приписать условие`. Условие — упрощённый
 * шаблон hunspell: литералы, `.` (любой символ) и классы `[...]`.
 * @param {string} text
 * @returns {{ tryChars: string, rules: Array<{flag:string,strip:string,append:string,condition:RegExp|null,cross:boolean}>, maxAppend: number }}
 */
function parseAff(text) {
  const rules = [];
  let tryChars = '';
  let maxAppend = 0;
  const lines = text.split(/\r?\n/u);
  /** @type {Map<string, boolean>} флаг → перекрёстность (PFX+SFX), для полноты */
  const crossFlags = new Map();
  for (const raw of lines) {
    if (!raw) continue;
    if (raw.startsWith('TRY ')) {
      tryChars = raw.slice(4).trim();
      continue;
    }
    if (!raw.startsWith('SFX ') && !raw.startsWith('PFX ')) continue;
    const parts = raw.trim().split(/\s+/u);
    if (parts.length < 4) continue;
    const [, flag, third, fourth] = parts;
    // Заголовок блока: третий токен Y/N, четвёртый — число правил.
    if ((third === 'Y' || third === 'N') && /^\d+$/u.test(fourth)) {
      crossFlags.set(flag, third === 'Y');
      continue;
    }
    const strip = third === '0' ? '' : third;
    const append = fourth === '0' ? '' : fourth;
    const conditionText = parts.length >= 5 ? parts[4] : '';
    const condition = conditionText === '' || conditionText === '.' ? null : compileCondition(conditionText);
    rules.push({ flag, strip, append, condition, cross: crossFlags.get(flag) === true });
    if (append.length > maxAppend) maxAppend = append.length;
  }
  return { tryChars, rules, maxAppend };
}

/**
 * Превратить условие hunspell в регулярное выражение «конец основы».
 *
 * Примеры из ru_RU.aff: `чь`, `[лнртв]ый`, `[цс]кий`, `заться`.
 * Спецсимволы aside, шаблон применяется именно к концу основы словаря —
 * так же, как это делает hunspell при развёртывании аффиксов.
 * @param {string} pattern
 * @returns {RegExp}
 */
function compileCondition(pattern) {
  let source = '';
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i];
    if (ch === '[') {
      // Класс символов копируем как есть: внутри допустимы диапазоны и ^.
      const close = pattern.indexOf(']', i + 1);
      if (close < 0) {
        source += '\\[';
        continue;
      }
      source += pattern.slice(i, close + 1);
      i = close;
      continue;
    }
    if (ch === '.') {
      source += '.';
      continue;
    }
    source += CONDITION_SPECIAL.has(ch) ? `\\${ch}` : ch.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  }
  try {
    return new RegExp(`${source}$`, 'u');
  } catch {
    // Некорректное условие в словаре не должно валить весь движок:
    // правило станет «слишком строгим» и просто не сработает.
    return /$a/u;
  }
}

/**
 * Разобрать .dic: основа → строка флагов.
 * Первая строка файла — количество записей, она пропускается.
 * @param {string} text
 * @returns {Map<string, string>}
 */
function parseDic(text) {
  const stems = new Map();
  const lines = text.split(/\r?\n/u);
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line) continue;
    const slash = line.indexOf('/');
    if (slash < 0) stems.set(line, '');
    else stems.set(line.slice(0, slash), line.slice(slash + 1));
  }
  return stems;
}

/**
 * Создать движок проверки.
 *
 * @param {object} options
 * @param {'ru'|'en'} [options.language] - язык проверяемых слов (по умолчанию ru).
 * @param {string} options.dic - содержимое .dic (UTF-8).
 * @param {string} options.aff - содержимое .aff (UTF-8).
 * @param {Iterable<string>} [options.userWords] - пользовательские слова.
 * @param {Iterable<string>} [options.extraWords] - встроенные слова, которые
 *   движок принимает, но не сохраняет в пользовательский словарь.
 * @param {Iterable<string>} [options.ignore] - пропущенные слова.
 * @param {Iterable<string>} [options.frequency] - слова в порядке убывания частоты
 *   (индекс = ранг). Нужен только для порядка подсказок: среди кандидатов с
 *   одинаковым расстоянием выше поднимается частотное слово.
 */
function createEngine(options) {
  const language = options.language === 'en' ? 'en' : 'ru';
  const stems = parseDic(options.dic);
  const { tryChars, rules, maxAppend } = parseAff(options.aff);
  /** @type {Map<string, number>} слово → ранг частоты (0 — самое частое). */
  const frequencyRank = new Map();
  /** @type {Array<{ key: string, word: string, rank: number }>} для автодополнения. */
  const frequencyWords = [];
  if (options.frequency) {
    let rank = 0;
    for (const word of options.frequency) {
      const display = String(word).toLowerCase();
      const key = normalizeYo(display);
      if (!frequencyRank.has(key)) {
        frequencyRank.set(key, rank);
        frequencyWords.push({ key, word: display, rank });
      }
      rank += 1;
    }
  }

  /** @type {Map<string, Array<{flag:string,strip:string,append:string,condition:RegExp|null}>>} */
  const rulesByAppend = new Map();
  /** @type {Map<string, Array<{strip:string,append:string,condition:RegExp|null}>>} */
  const rulesByFlag = new Map();
  for (const rule of rules) {
    let byAppend = rulesByAppend.get(rule.append);
    if (!byAppend) rulesByAppend.set(rule.append, byAppend = []);
    byAppend.push(rule);
    let byFlag = rulesByFlag.get(rule.flag);
    if (!byFlag) rulesByFlag.set(rule.flag, byFlag = []);
    byFlag.push(rule);
  }

  const userWords = new Set([...(options.extraWords ?? []), ...(options.userWords ?? [])]
    .map(word => word.toLowerCase()));
  const ignoreWords = new Set([...(options.ignore ?? [])].map(word => word.toLowerCase()));

  /**
   * Алфавит для генерации вариантов: TRY-строка hunspell + «ё» (её там нет).
   * Для английского всегда добавляем всю латиницу: даже если TRY-строка
   * словаря неполна, опечатка в любой букве должна находить исправление.
   */
  const alphabet = language === 'en'
    ? [...new Set(`${tryChars.toLowerCase()}abcdefghijklmnopqrstuvwxyz`)].filter(ch => /[a-z]/u.test(ch))
    : [...new Set(`${tryChars.toLowerCase()}ё`)].filter(ch => /[а-яё]/u.test(ch));

  const checkCache = new Map();
  const suggestCache = new Map();
  const flagCache = new Map();
  const completionCache = new Map();
  let sortedFrequencyWords = null;

  // Список основ в отсортированном виде нужен только для подбора исправлений
  // по префиксу; строим лениво, чтобы не платить за сортировку там, где
  // подсказки ни разу не понадобились (например, в тексте без опечаток).
  let sortedStems = null;

  /**
   * Проверка сырой словоформы по правилам суффиксов (без учёта регистра).
   * @param {string} word
   * @returns {boolean}
   */
  const matchesRules = (word) => {
    if (stems.has(word)) return true;
    const len = word.length;
    for (let appendLength = 0; appendLength <= maxAppend && appendLength <= len; appendLength += 1) {
      const append = appendLength === 0 ? '' : word.slice(len - appendLength);
      const candidates = rulesByAppend.get(append);
      if (!candidates) continue;
      const base = word.slice(0, len - appendLength);
      for (const rule of candidates) {
        const stem = rule.strip ? base + rule.strip : base;
        const flags = stems.get(stem);
        if (flags === undefined) continue;
        if (!flags.includes(rule.flag)) continue;
        if (rule.condition !== null && !rule.condition.test(stem)) continue;
        return true;
      }
    }
    return false;
  };

  /**
   * Проверить слово с учётом регистра, «ё» и пользовательских слов.
   * @param {string} word
   * @returns {boolean}
   */
  const checkUncached = (word) => {
    if (word.length < 1) return true;
    const lower = word.toLowerCase();
    if (userWords.has(lower)) return true;
    if (ignoreWords.has(lower)) return true;
    const variants = new Set([word, lower]);
    // Заглавная буква в начале предложения и имена собственные не должны
    // считаться ошибкой, если словарная форма начинается со строчной — и наоборот.
    variants.add(lower.charAt(0).toUpperCase() + lower.slice(1));
    variants.add(normalizeYo(word));
    variants.add(normalizeYo(lower));
    for (const variant of variants) {
      if (matchesRules(variant)) return true;
    }
    return false;
  };

  /**
   * Проверить слово (с кэшем).
   * @param {string} word
   * @returns {boolean}
   */
  const check = (word) => {
    const cached = checkCache.get(word);
    if (cached !== undefined) return cached;
    const result = checkUncached(word);
    remember(checkCache, word, result);
    return result;
  };

  /** Привести основу к нижнему регистру для бинарного поиска по массиву. */
  const stemKeys = () => {
    if (sortedStems === null) {
      sortedStems = [];
      for (const stem of stems.keys()) sortedStems.push(stem);
      sortedStems.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    }
    return sortedStems;
  };

  /**
   * Развернуть одну основу в словоформы по её флагам.
   * Используется только для подбора исправлений, поэтому ограничено по объёму.
   * @param {string} stem
   * @param {string} flags
   * @param {Set<string>} sink
   */
  const expandStem = (stem, flags, sink) => {
    sink.add(stem);
    if (!flags) return;
    for (const flag of flags) {
      const list = rulesByFlag.get(flag);
      if (!list) continue;
      for (const rule of list) {
        if (rule.strip && !stem.endsWith(rule.strip)) continue;
        if (rule.condition !== null && !rule.condition.test(stem)) continue;
        const form = (rule.strip ? stem.slice(0, stem.length - rule.strip.length) : stem) + rule.append;
        if (form.length > 1) sink.add(form);
      }
    }
  };

  /**
   * Собрать словоформы основ, начинающихся с заданного префикса.
   * @param {string} prefix - префикс в нижнем регистре.
   * @param {number} maxStems - предел числа просматриваемых основ.
   * @param {Set<string>} sink
   */
  const collectByPrefix = (prefix, maxStems, sink) => {
    if (prefix.length < 2) return;
    const keys = stemKeys();
    let low = 0;
    let high = keys.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (keys[mid] < prefix) low = mid + 1;
      else high = mid;
    }
    let seen = 0;
    for (let i = low; i < keys.length && seen < maxStems; i += 1) {
      const stem = keys[i];
      if (!stem.toLowerCase().startsWith(prefix)) break;
      expandStem(stem, stems.get(stem) ?? '', sink);
      seen += 1;
    }
  };

  /**
   * Кандидаты с одной правкой: удаление, перестановка, замена, вставка.
   *
   * Это дешёвый источник (около 500 проверок для слова из 8 букв), и именно он
   * закрывает большинство реальных опечаток. Порядок перебора — TRY-строка
   * словаря, то есть частотный порядок букв языка.
   * @param {string} lower - слово в нижнем регистре.
   * @param {Set<string>} sink
   */
  const collectEditCandidates = (lower, sink) => {
    const length = lower.length;
    if (length < 2) return;
    for (let i = 0; i < length; i += 1) {
      sink.add(lower.slice(0, i) + lower.slice(i + 1));
      if (i + 1 < length) {
        sink.add(lower.slice(0, i) + lower.charAt(i + 1) + lower.charAt(i) + lower.slice(i + 2));
      }
      for (const ch of alphabet) {
        sink.add(lower.slice(0, i) + ch + lower.slice(i + 1));
        sink.add(lower.slice(0, i) + ch + lower.slice(i));
      }
    }
  };

  /**
   * Вес правдоподобия опечатки: 0 — правдоподобная (перестановка или
   * гласная/соседняя клавиша/путаница звонкости), 1 — сомнительная замена.
   *
   * Гласные в русском слове взаимозаменяемы («сабака» ↔ «собака»), поэтому
   * они дают вес 0 даже для замены, а вот согласные — только на соседних
   * клавишах или в паре звонкости. Иначе «кэш» → «куш» и «Сбера» → «сбора»
   * выглядели бы как настоящие опечатки.
   * @param {string} typo - нижний регистр.
   * @param {string} candidate - нижний регистр.
   * @returns {number}
   */
  const plausibilityWeight = (typo, candidate) => {
    if (typo.length !== candidate.length) return 0;
    const differing = [];
    for (let i = 0; i < typo.length; i += 1) {
      if (typo[i] !== candidate[i]) differing.push(i);
    }
    if (differing.length === 0) return 0;
    // Перестановка соседних букв — обычная опечатка.
    if (differing.length === 2) return 0;
    if (differing.length > 2) return 1;
    const position = differing[0];
    return isPlausibleSubstitution(typo[position], candidate[position], language) ? 0 : 1;
  };

  /**
   * Подобрать исправления для слова.
   *
   * Два независимых источника кандидатов:
   *  1) все варианты с одной правкой — закрывает обычные опечатки;
   *  2) словоформы словарных основ, близких по префиксу — закрывает ошибки в
   *     окончаниях и морфологические опечатки, где нужно две правки. Этот
   *     источник заметно дороже, поэтому в фоновой проверке текста он не
   *     используется (см. shouldFlag), а нужен для меню правой кнопки.
   * @param {string} word
   * @param {boolean} deep - включать поиск по морфологическому окружению.
   * @returns {Array<{ word: string, distance: number }>} до MAX_SUGGESTIONS вариантов.
   */
  const suggestUncached = (word, deep) => {
    const lower = word.toLowerCase();
    const target = normalizeYo(lower);
    /** @type {Set<string>} */
    const candidates = new Set();
    collectEditCandidates(lower, candidates);
    if (deep) {
      const neighborhoods = new Set();
      for (const cut of [target.length, target.length - 1, target.length - 2]) {
        if (cut < 2) continue;
        collectByPrefix(target.slice(0, cut), 40, neighborhoods);
      }
      for (const form of neighborhoods) candidates.add(form);
    }

    /** @type {Array<{ word: string, distance: number, weight: number, priority: number }>} */
    const scored = [];
    for (const candidate of candidates) {
      if (!candidate || candidate === lower) continue;
      if (!check(candidate)) continue;
      const d = distance(target, normalizeYo(candidate), MAX_SUGGEST_DISTANCE);
      if (d > MAX_SUGGEST_DISTANCE) continue;
      // Расстояние 0 после нормализации «ё» означает, что это то же слово,
      // просто с другой буквой ё — подсказывать такое бессмысленно.
      if (d === 0) continue;
      // Вес правдоподобия считается только для одной правки: на двух правках
      // любая замена выглядит «объяснимой».
      const weight = d === 1 ? plausibilityWeight(target, normalizeYo(candidate)) : 0;
      const priority = language === 'en'
        ? englishSuggestionPriority(target, normalizeYo(candidate), d)
        : 0;
      scored.push({ word: candidate, distance: d, weight, priority });
    }
    // Сортировка: правдоподобие опечатки (иначе «карова» исправлялась бы в
    // «какова»), затем английский приоритет типа опечатки, затем расстояние,
    // затем частотность, затем близость длины, затем алфавит как стабильный
    // детерминированный тай-брейкер.
    const rankOf = candidate => frequencyRank.get(normalizeYo(candidate)) ?? Number.MAX_SAFE_INTEGER;
    scored.sort((a, b) => a.weight - b.weight
      || a.priority - b.priority
      || a.distance - b.distance
      || rankOf(a.word) - rankOf(b.word)
      || Math.abs(a.word.length - lower.length) - Math.abs(b.word.length - lower.length)
      || (a.word < b.word ? -1 : a.word > b.word ? 1 : 0));

    const unique = [];
    const seen = new Set();
    for (const item of scored) {
      // «Дела» и «дёла» — одно и то же слово для пользователя: ключ без «ё».
      const key = normalizeYo(item.word);
      if (seen.has(key)) continue;
      seen.add(key);
      unique.push(item);
      if (unique.length >= MAX_SUGGESTIONS) break;
    }
    return unique;
  };

  /**
   * Подобрать исправления (с кэшем), восстановив регистр исходного слова.
   * @param {string} word
   * @param {{ deep?: boolean }} [options]
   * @returns {Array<{ word: string, distance: number }>}
   */
  const suggest = (word, options = {}) => {
    const deep = options.deep !== false;
    const cacheKey = `${deep ? 'd' : 's'}:${word}`;
    const cached = suggestCache.get(cacheKey);
    if (cached !== undefined) return cached;
    const raw = suggestUncached(word, deep);
    const isUpper = word === word.toUpperCase();
    const isCapitalized = !isUpper && word.charAt(0) !== word.charAt(0).toLowerCase();
    const result = raw.map((item) => {
      let display = item.word;
      if (isUpper) display = display.toUpperCase();
      else if (isCapitalized) display = display.charAt(0).toUpperCase() + display.slice(1);
      return { word: display, distance: item.distance };
    });
    if (suggestCache.size >= CACHE_LIMIT) suggestCache.delete(suggestCache.keys().next().value);
    suggestCache.set(cacheKey, result);
    return result;
  };

  /**
   * Автодополнение: слова, начинающиеся с уже набранного префикса.
   *
   * Индекс не строится заранее по всем словоформам: берём частотные слова
   * (отсортированный ленивый индекс) и добавляем словарные основы, которые
   * сами являются полноценными словами. Результат сортируется по частотному
   * рангу; редкие слова идут после частых, при равенстве — по алфавиту.
   * Наружу всегда отдаём не больше `limit` вариантов. Кэш ограничен, как и
   * остальные кэши движка.
   * @param {string} prefix - уже набранные буквы (минимум 2).
   * @param {number} [limit] - максимум вариантов, по умолчанию 5.
   * @returns {string[]}
   */
  const complete = (prefix, limit = 5) => {
    const raw = String(prefix ?? '').toLowerCase();
    if (raw.length < 2 || limit < 1) return [];
    const key = normalizeYo(raw);
    const cacheKey = `${key}:${limit}`;
    const cached = completionCache.get(cacheKey);
    if (cached !== undefined) return cached;

    /** @type {Map<string, string>} нормализованный ключ → слово для показа. */
    const candidates = new Map();
    const add = (word) => {
      const lower = word.toLowerCase();
      const candidateKey = normalizeYo(lower);
      if (candidateKey.length <= key.length || !candidateKey.startsWith(key)) return;
      if (candidates.has(candidateKey)) return;
      if (!check(lower)) return;
      candidates.set(candidateKey, lower);
    };

    // 1) Частотные словоформы. Это основной источник: он даёт «привет» после
    // «прив», «hello» после «hel» и правильный частотный порядок вариантов.
    if (sortedFrequencyWords === null) {
      sortedFrequencyWords = [...frequencyWords]
        .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    }
    let low = 0;
    let high = sortedFrequencyWords.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (sortedFrequencyWords[mid].key < key) low = mid + 1;
      else high = mid;
    }
    for (let index = low; index < sortedFrequencyWords.length; index += 1) {
      const entry = sortedFrequencyWords[index];
      if (!entry.key.startsWith(key)) break;
      if (entry.key.length > key.length) add(entry.word);
    }

    // 2) Словарные основы: добавляют редкие, но правильные слова вроде
    // «комбайн» после «комб», которых нет в частотном списке.
    const stemSort = stemKeys();
    low = 0;
    high = stemSort.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (stemSort[mid] < raw) low = mid + 1;
      else high = mid;
    }
    let stemsChecked = 0;
    for (let index = low; index < stemSort.length && stemsChecked < 200; index += 1) {
      const stem = stemSort[index];
      if (!stem.startsWith(raw)) break;
      add(stem);
      stemsChecked += 1;
    }

    // 3) Пользовательский словарь и встроенный запас технических слов.
    for (const word of userWords) {
      if (word.startsWith(raw)) add(word);
    }

    const ordered = [...candidates.entries()]
      .map(([candidateKey, word]) => ({
        word,
        rank: frequencyRank.get(candidateKey) ?? Number.MAX_SAFE_INTEGER,
      }))
      .sort((a, b) => a.rank - b.rank
        || (a.word < b.word ? -1 : a.word > b.word ? 1 : 0))
      .slice(0, limit)
      .map(item => item.word);

    if (completionCache.size >= CACHE_LIMIT) {
      const oldest = completionCache.keys().next();
      if (!oldest.done) completionCache.delete(oldest.value);
    }
    completionCache.set(cacheKey, ordered);
    return ordered;
  };

  /**
   * Нужно ли подчёркивать слово.
   *
   * Словарь не содержит все имена, термины и неологизмы, поэтому «слова нет в
   * словаре» само по себе не повод рисовать красную волну. Подчёркиваем только
   * когда рядом есть правдоподобное словарное исправление с расстоянием 1 —
   * это резко снижает число ложных срабатываний на именах собственных и
   * технических терминах. Проверка идёт по дешёвому набору кандидатов
   * (одна правка), потому что вызывается для каждого незнакомого слова при
   * каждом обновлении текста.
   * @param {string} word
   * @returns {boolean}
   */
  const shouldFlag = (word) => {
    const cached = flagCache.get(word);
    if (cached !== undefined) return cached;
    const result = decideFlag(word);
    if (flagCache.size >= CACHE_LIMIT) flagCache.delete(flagCache.keys().next().value);
    flagCache.set(word, result);
    return result;
  };

  /**
   * Решение о подчёркивании без кэша (см. shouldFlag).
   * @param {string} word
   * @returns {boolean}
   */
  const decideFlag = (word) => {
    if (!isCheckableWord(word, language)) return false;
    if (check(word)) return false;
    const raw = suggestUncached(word, false);
    // Нужен хотя бы один правдоподобный кандидат с одной правкой, и этому
    // кандидату нужно доверять:
    //  - длинное слово (8+ букв) принимаем и без частотного списка, иначе
    //    теряются опечатки в терминах («отабражение» → «отображение»);
    //  - короткое (до 5 букв) — только массовое слово, иначе рядом с любым
    //    заимствованием находится случайный «сосед» («кэш» → «куш»);
    //  - среднее — частотное слово из списка.
    const trusted = (candidate) => {
      if (language === 'en') {
        const rank = frequencyRank.get(candidate);
        if (rank === undefined) return false;
        return rank <= (candidate.length < 5
          ? EN_SHORT_CANDIDATE_RANK_LIMIT
          : EN_TRUSTED_CANDIDATE_RANK_LIMIT);
      }
      if (candidate.length >= 8) return true;
      const rank = frequencyRank.get(normalizeYo(candidate));
      if (rank === undefined) return false;
      return rank <= (candidate.length < 5 ? SHORT_CANDIDATE_RANK_LIMIT : TRUSTED_CANDIDATE_RANK_LIMIT);
    };
    const plausible = raw.filter(item => item.distance === 1 && item.weight === 0 && trusted(item.word));
    if (plausible.length === 0) return false;
    const isCapitalized = word.charAt(0) !== word.charAt(0).toLowerCase();
    if (!isCapitalized) return true;
    // Слово с заглавной буквы — вероятное имя или название. Требуем, чтобы
    // хотя бы одно правдоподобное исправление было частотным словом:
    // «Пажалуйста» → «пожалуйста» проходит, «Нуриевым» → «Нутриевым» — нет.
    return plausible.some((item) => {
      const rank = frequencyRank.get(normalizeYo(item.word));
      return rank !== undefined && rank < CAPITALIZED_RANK_LIMIT;
    });
  };

  /**
   * Добавить слово в пользовательский словарь (после «Добавить в словарь»).
   * Кэши сбрасываются целиком: слово могло быть в них помечено как ошибочное.
   * @param {string} word
   */
  const addUserWord = (word) => {
    const lower = word.toLowerCase();
    if (userWords.has(lower)) return;
    userWords.add(lower);
    checkCache.clear();
    suggestCache.clear();
    flagCache.clear();
    completionCache.clear();
  };

  /**
   * Больше не считать слово ошибочным в этой сессии.
   * @param {string} word
   */
  const addIgnored = (word) => {
    const lower = word.toLowerCase();
    if (ignoreWords.has(lower)) return;
    ignoreWords.add(lower);
    checkCache.clear();
    suggestCache.clear();
    flagCache.clear();
    completionCache.clear();
  };

  /**
   * Наиболее вероятное исправление для режима Т9.
   *
   * Обычное подчёркивание намеренно консервативно: оно не трогает слово,
   * если исправление недостаточно частотное. Для автоисправления этого мало:
   * «жераф», «валинок», «комбаин» и даже «камбаин» — явные опечатки, но их
   * правильные слова редки в частотном списке (или отсутствуют там), а
   * последние две требуют двух замен. Поэтому для русского языка Т9
   * дополнительно перебирает замены одной или двух гласных (включая «й»)
   * в словах из 5+ букв. Из словарных кандидатов выбирается самый частый;
   * если частотного списка нет, принимается единственный оставшийся вариант
   * (или единственный с минимальным числом замен). Согласные, вставки,
   * удаления и короткие слова по-прежнему требуют обычной проверки
   * shouldFlag, чтобы не превращать «деплой» в «теплой», а «кэш» в «куш».
   * @param {string} word
   * @returns {string | null} исправленное слово (регистр сохраняет клиент) или null.
   */
  const russianT9VowelCandidates = (lower) => {
    const candidates = new Set();
    if (language !== 'ru' || lower.length < 5) return candidates;
    const positions = [];
    for (let i = 0; i < lower.length; i += 1) {
      if (T9_RU_VOWEL_LIKE.has(lower[i])) positions.push(i);
    }
    if (positions.length === 0) return candidates;
    const letters = [...T9_RU_VOWEL_LIKE];
    const replaceAt = (source, index, letter) => source.slice(0, index) + letter + source.slice(index + 1);
    // Одна замена.
    for (const position of positions) {
      for (const letter of letters) {
        if (letter === lower[position]) continue;
        candidates.add(replaceAt(lower, position, letter));
      }
    }
    // Две замены: «камбаин» → «комбайн», «малако» → «молоко».
    for (let first = 0; first < positions.length; first += 1) {
      for (let second = first + 1; second < positions.length; second += 1) {
        for (const firstLetter of letters) {
          if (firstLetter === lower[positions[first]]) continue;
          const once = replaceAt(lower, positions[first], firstLetter);
          for (const secondLetter of letters) {
            if (secondLetter === lower[positions[second]]) continue;
            candidates.add(replaceAt(once, positions[second], secondLetter));
          }
        }
      }
    }
    return candidates;
  };

  const autocorrect = (word) => {
    if (!isCheckableWord(word, language)) return null;
    if (check(word)) return null;
    const lower = word.toLowerCase();
    // «Ивановы», «Маршалловы» и подобные фамилии/названия не должны
    // превращаться в «Иваново» или «маршалов». Разрешаем только дописать
    // вторую согласную, если она и есть правильное написание.
    if (language === 'ru' && RU_PLURAL_NAME_ENDING.test(lower)) {
      const doubled = suggest(word)
        .find(item => isDoubledLetterInsertion(lower, item.word.toLowerCase()));
      return doubled ? doubled.word : null;
    }
    if (shouldFlag(word)) {
      const options = suggest(word);
      const best = options[0];
      if (!best) return null;
      if (language === 'ru' && best.word.length < lower.length) {
        // Не укорачиваем слово удалением окончания или одной из удвоенных
        // букв: так теряются «ы» у «маршаловы» и имена собственные.
        const doubled = options
          .find(item => isDoubledLetterInsertion(lower, item.word.toLowerCase()));
        return doubled ? doubled.word : null;
      }
      return best.word;
    }
    if (language !== 'ru') return null;
    let bestRanked = null;
    let bestRankedRank = Infinity;
    let bestRankedEdits = Infinity;
    const unranked = [];
    const seenCandidates = new Set();
    for (const candidate of russianT9VowelCandidates(lower)) {
      if (candidate === lower || !check(candidate)) continue;
      const key = normalizeYo(candidate);
      if (seenCandidates.has(key)) continue;
      seenCandidates.add(key);
      let edits = 0;
      for (let i = 0; i < lower.length; i += 1) {
        if (lower[i] !== candidate[i]) edits += 1;
      }
      const rank = frequencyRank.get(key);
      if (rank === undefined) {
        unranked.push({ candidate, edits });
        continue;
      }
      if (rank < bestRankedRank || (rank === bestRankedRank && edits < bestRankedEdits)) {
        bestRanked = candidate;
        bestRankedRank = rank;
        bestRankedEdits = edits;
      }
    }
    if (bestRanked !== null) return bestRanked;
    if (unranked.length === 1) return unranked[0].candidate;
    if (unranked.length > 1) {
      const minEdits = Math.min(...unranked.map(item => item.edits));
      const minimal = unranked.filter(item => item.edits === minEdits);
      if (minimal.length === 1) return minimal[0].candidate;
      // Если частотного списка нет и осталось несколько равных вариантов,
      // берём тот, который движок уже поставил первым в обычных подсказках.
      // Для «булова» это «булава», а не «булева».
      const top = suggest(word)[0];
      if (top) {
        const topKey = normalizeYo(top.word.toLowerCase());
        const preferred = minimal.find(item => normalizeYo(item.candidate) === topKey);
        if (preferred) return preferred.candidate;
      }
    }
    return null;
  };

  return {
    check,
    suggest,
    complete,
    shouldFlag,
    autocorrect,
    addUserWord,
    addIgnored,
    language,
    stats: () => ({ stems: stems.size, rules: rules.length, alphabet: alphabet.length }),
  };
}

/**
 * Годится ли токен для проверки орфографии.
 *
 * Отсекаем то, что заведомо не является словом проверяемого языка: аббревиатуры,
 * идентификаторы с цифрами, camelCase, слишком короткие токены.
 * @param {string} word
 * @param {'ru'|'en'|null} [language] - язык; по умолчанию определяется по алфавиту.
 * @returns {boolean}
 */
function isCheckableWord(word, language = languageOf(word)) {
  if (word.length < MIN_WORD_LENGTH) return false;
  if (language === 'ru') {
    if (!/^[А-Яа-яЁё]+$/u.test(word)) return false;
  } else if (language === 'en') {
    if (!/^[A-Za-z]+$/.test(word)) return false;
  } else {
    return false;
  }
  // Аббревиатуры и названия вида ВШЭ, ИТ — не проверяем.
  if (word === word.toUpperCase()) return false;
  // Внутренние заглавные буквы — это идентификатор, а не слово.
  const tail = word.slice(1);
  if (tail !== tail.toLowerCase() && tail !== tail.toUpperCase()) return false;
  return true;
}

/**
 * Применить исправление к строке по позициям токена.
 * Чистая функция: используется и подсветкой, и тестами.
 * @param {string} text
 * @param {number} start
 * @param {number} end
 * @param {string} replacement
 * @returns {string}
 */
function replaceRange(text, start, end, replacement) {
  return text.slice(0, start) + replacement + text.slice(end);
}

export { createEngine, isCheckableWord, languageOf, replaceRange, tokenize };
