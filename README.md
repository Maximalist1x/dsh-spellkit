# SpellKit

English | [Русский](README.ru.md)

<p align="center"><img src="https://raw.githubusercontent.com/Maximalist1x/dsh-spellkit/main/assets/icon-180.png" alt="SpellKit icon" width="96"></p>

**SpellKit** is a DeepSeek Harness bundle that checks **Russian and English**
spelling in the chat transcript and in the message input. A misspelled word gets
**only a red wavy underline** — there is no coloured background behind it.
Right-click an underlined word to open the harness context menu with up to five
replacement candidates, plus **Add to dictionary** and **Ignore until reload**.

Choosing a replacement is silent: the corrected word is already visible in the
chat or input, so SpellKit does not show a “word corrected” notification.
A failure notification still appears if the text changed before the replacement
could be applied.

**T9 autocorrect** is on by default and replaces a typo with the most likely
suggestion automatically when you finish a word with Space, Tab or Enter in the
message input.

Two more optional **autocomplete** switches (also off by default) show a small
list of likely words after three typed letters and let Enter or Tab accept the
highlighted completion. Autocomplete and T9 can be enabled at the same time.

## Demo

<p align="center"><img src="https://raw.githubusercontent.com/Maximalist1x/dsh-spellkit/main/assets/demo-en.gif" alt="Animated illustrative demo: T9 autocorrects helo to hello, autocomplete opens after three letters, and Ctrl+Alt+V shows the status of every option" width="760"></p>

<p align="center"><em>Illustrative animation — not a capture of a specific DSH window. <a href="https://raw.githubusercontent.com/Maximalist1x/dsh-spellkit/main/assets/demo-en-preview.png">Still frame</a>. The Russian demo and README are <a href="README.ru.md">here</a>.</em></p>

## UI previews

<p align="center"><em>Illustrative UI previews — not captures of a specific DSH window.</em></p>

<table>
<tr>
<td width="50%"><img src="https://raw.githubusercontent.com/Maximalist1x/dsh-spellkit/main/assets/screenshots/01-chat-en.png" alt="English spell-check menu over a chat message with underlined typos"></td>
<td width="50%"><img src="https://raw.githubusercontent.com/Maximalist1x/dsh-spellkit/main/assets/screenshots/02-chat-ru.png" alt="Russian spell-check menu over a chat message with underlined typos"></td>
</tr>
<tr>
<td width="50%"><img src="https://raw.githubusercontent.com/Maximalist1x/dsh-spellkit/main/assets/screenshots/03-autocomplete.png" alt="Autocomplete popup above the message input"></td>
<td width="50%"><img src="https://raw.githubusercontent.com/Maximalist1x/dsh-spellkit/main/assets/screenshots/04-status.png" alt="Ctrl+Alt+V status card showing every option"></td>
</tr>
<tr>
<td colspan="2" align="center"><img src="https://raw.githubusercontent.com/Maximalist1x/dsh-spellkit/main/assets/screenshots/05-settings.png" alt="SpellKit settings page with six switches and configurable hotkeys" width="720"></td>
</tr>
</table>

The same five PNGs are declared for the Plugin Market storefront in
[`screenshots.json`](screenshots.json), beside the npm package manifest.

## Feedback

Found a word that should not be flagged, a typo that was missed, or a T9
correction that is wrong?
[Report an issue](https://github.com/Maximalist1x/dsh-spellkit/issues/new/choose)
and include the word, language, SpellKit version (Plugins → SpellKit), what you
expected and what happened.

## Install

The bundle is a DSH plugin package named **`dsh-spellkit`**. Repository:
<https://github.com/Maximalist1x/dsh-spellkit>.

| Route | What to do |
|---|---|
| Local folder | **Plugins → Add plugin**, then specify the absolute path to this `dsh-spellkit` folder. The Plugin Manager links the checkout, so later edits to the bundle are picked up after recomposition. |
| Release tarball | download `dsh-spellkit-3.0.3.tgz` and install it with target `file:<path>/dsh-spellkit-3.0.3.tgz` |
| npm registry | `dsh-spellkit@3.0.3` |

When the bundle is enabled, a plugin row and details page named **SpellKit**
appear in **Plugins**. If a previous spell-check bundle is still installed,
remove or disable it first so two highlights and two context menus do not
compete.

Requirements: any current DSH desktop or web profile with the stock settings
and Plugins UI (the underline needs the CSS Custom Highlight API, i.e. a current
Electron/Chromium). The dictionaries travel inside the package; no network
access is used at runtime.

## Language settings

Open **Plugins → SpellKit**. Under **Spell-check languages** there are two
independent switches:

- **Russian** (`checkRussian`)
- **English** (`checkEnglish`)

Both are on by default. Turning one off immediately removes its underlines and
right-click menu in every open chat and composer, without reloading the page or
restarting DSH. Turning it back on immediately restores checking and reuses the
already loaded dictionary. Turning both off leaves text unchecked until at
least one language is enabled again.

Under **T9 autocorrect** there are two more independent switches, both **on by
default**:

- **T9: Russian** (`autocorrectRussian`)
- **T9: English** (`autocorrectEnglish`)

T9 works only in the message input (never in the chat transcript) and only for
a language whose checking switch is on. If a language's checking is off, its T9
switch is disabled in the UI and the saved value has no effect until checking is
turned back on.

Under **Autocomplete** there are two further independent switches, both **off by
default**:

- **Autocomplete: Russian** (`autocompleteRussian`)
- **Autocomplete: English** (`autocompleteEnglish`)

Autocomplete also works only in the composer and only while the language's
checking switch is on; otherwise its switch is disabled.

All six switches live in the plugin's own `Config` as `.volatile()` booleans,
so DSH persists them in the active profile patch and applies them live. They
therefore survive restarts and are shared by all windows using the profile. The
settings page is contributed through the stock `plugins.bundle.config` slot; the
browser reads and writes the values through `ctx.configForms`, so it does not
edit the profile patch itself.

### Defaults on a fresh install

- Spelling checks: Russian **on**, English **on**.
- T9: Russian **on**, English **on**.
- Autocomplete: Russian **off**, English **off**.
- Hotkeys: the defaults in the table below.

The plugin UI follows the Harness locale: English is the fallback, and the
Russian and Chinese dictionaries are selected when that interface language is
active. The static plugin title is **SpellKit** in all languages.

### English-only setup

SpellKit works as an English-only tool without any code changes:

1. Open **Plugins → SpellKit**.
2. Under **Spell-check languages**, turn **Russian** off and leave **English** on.
3. **T9: English** is already on by default. If you want word suggestions, turn
   on **Autocomplete: English**.

The Russian checker, T9 and autocomplete then stay out of the way. The shared
user dictionary and the English technical allowlist continue to work as usual.

### Hotkeys and status

The **Hotkeys** section is at the bottom of the SpellKit settings page. All
shortcuts are configurable: click a shortcut button and press the new
combination. Escape cancels recording; Backspace/Delete without modifiers clears
the shortcut (disables that action); the Reset button restores the default.
Conflicts with another SpellKit action are rejected.

Shortcuts apply to a whole feature, not to one language: `Ctrl+Alt+V`, for
example, shows both RU and EN in the same status card.

Defaults:

| Shortcut | Action |
|---|---|
| `Ctrl+Alt+P` | Pause all three features (spell check, T9, autocomplete); press again to restore the previous session state. |
| `Ctrl+Alt+T` | Temporarily toggle T9. |
| `Ctrl+Alt+A` | Temporarily toggle autocomplete. |
| `Ctrl+Alt+S` | Temporarily toggle spell checking. |
| `Ctrl+Alt+D` | Add the word at the caret to the user dictionary. |
| `Ctrl+Alt+Z` | Undo the last T9 correction and add the original word to the dictionary. |
| `Ctrl+Alt+V` | Show the status of every option. |

The toggles (`P`, `T`, `A`, `S`) are **session-only**: they never rewrite the
saved profile settings, and after a page reload the saved settings apply again.
Master pause remembers individual session toggles and restores them when
released. While paused, the individual `T`/`A`/`S` shortcuts leave the pause
active and show the status panel instead of changing the saved settings.

`Ctrl+Alt+V` opens a short status card listing spelling, T9 and autocomplete for
both Russian and English — using the currently effective state, including
session toggles and pause. The same card (with a short title such as «Т9
выключен» or «Пауза снята») appears after every hotkey toggle so it is clear
what is active. The card is non-interactive, does not take focus, and hides
itself after a few seconds.

`Ctrl+Alt+D` adds the word under the caret to the shared user dictionary and
removes its red underline. `Ctrl+Alt+Z` is the one-key rescue for a wrong T9
correction: if the corrected word is still in its place, it is restored to the
original spelling and that original is added to the dictionary, so T9 will not
change it again. If the text has changed, it reports that there is nothing to
undo.

Shortcuts are matched by physical key code (`event.code`), so they work in both
Russian and English keyboard layouts. They do not fire inside other text fields
or while a shortcut is being recorded in the settings. Defaults use
`Ctrl+Alt+letter`; if another application or an AltGr layout intercepts one,
record a different combination in the settings.

### How T9 behaves

When the caret is at the end of a word in the composer and you press **Space**,
**Tab**, or **Enter** (including Shift+Enter), the plugin checks that word. If
it is a typo with a plausible correction, the word is replaced by the first
(most likely) suggestion, and then the normal key action continues: Space and
Enter insert their whitespace as usual, while Tab moves focus out of the
composer. No success notification is shown. For example, with English T9 on,
`helo` + space becomes `hello `, `adress` + Enter becomes `address` followed
by a newline, and `helo` + Tab becomes `hello` without an inserted character.
The sentence case is preserved (`Teh` becomes `The`).

T9 does nothing while the caret is still inside a word, during an IME
composition, when there is a text selection, or while the caret is in the chat
transcript. Valid words, words in the user dictionary, ignored words and the
built-in technical allowlist are never auto-replaced. There is no T9 timeout:
the trigger is strictly the Space, Tab, or Enter key at the end of the word.
With T9 off, the same Tab key moves focus out of the composer, so the word that
was under the caret becomes eligible for the normal red underline.

T9 is a little more decisive than the red underline. For Russian it also
considers **one or two replacements among vowels (including «й»)** in a word of
**five or more letters**, even when the correct word is rare or absent from the
frequency list. It chooses the most frequent valid candidate; if none is
ranked, it accepts the single remaining candidate or uses the normal first
suggestion as a tie-breaker. Thus «жераф» becomes «жираф», «валинок» becomes
«валенок», «комбаин» and «камбаин» become «комбайн», «малако» becomes
«молоко», and «булова» becomes «булава» automatically, although these words
are too rare for the conservative underline threshold. Consonant substitutions,
insertions/deletions and shorter words still need the normal confidence check,
so accepted terms such as «деплой», «бандл», «кэш», «фича», «юнит» and
«коммит» are not auto-corrected.

Both «борон» (genitive plural of «борона», a harrow) and «барон» (a baron) are
valid Russian words. T9 checks spelling only, not context, so it never replaces
one valid word with another.

Names ending in the surname-like plural pattern `-овы / -евы / -ины / -ыны` are
protected from shortening. If the real problem is a missing doubled consonant,
T9 adds it: «маршаловы» becomes «маршалловы» and «Маршаловы» becomes
«Маршалловы» (the correct geographical adjective), never «маршалов» with the
final «ы» eaten. If no such doubled-letter correction exists, the word is left
alone; for example, «Ивановы» is not turned into «Иваново». The correctly
spelled «маршалловы» is already in the dictionary and is not changed.

For English the confusion model also treats **v ↔ w** as a plausible
substitution, and a plausible substitution is preferred to deleting a final
letter when both are one edit away. Therefore `windovs` becomes `windows`.

### How autocomplete behaves

After **three letters** in a word in the composer, a small list (up to five
likely words) appears next to the caret — but **only while the typed text is
not yet a valid word**. The most popular option is always preselected, so an
open list never hangs without a highlighted entry. Candidates come from the
frequency lists plus correct dictionary words (so rare words such as «комбайн»
also appear), ranked by frequency. The list hides when the caret leaves the
word, when the word is shortened below three letters, on Escape, on focus
loss, or when a different position is clicked.

- **Arrow Down / Arrow Up** move the highlight; the mouse can hover or click an
  item as well.
- **Enter** accepts the highlighted completion. This replaces only the prefix
  with the whole word, without adding a trailing space.
- If the typed text is **already a valid word** (for example, `help`), no list
  is shown; **Enter sends the message as usual**. To get a longer form such as
  `helping`, type one more letter (`helpi`) and the list reappears with its
  first item preselected.
- **Tab** accepts a highlighted completion. If there is no open list, Tab keeps
  its normal behavior: it is a word boundary for T9 and moves focus out.
- **Escape** closes the list; Shift+Enter/Shift+Tab are not intercepted.
- Autocomplete and T9 can be on at the same time. The open list gets the first
  chance at Enter, Tab and the arrow keys. If the user accepts a completion, the
  word is already valid, so T9 does nothing more with it. If the user dismisses
  the list and types a Space/Tab/Enter boundary, T9 still corrects the word as
  before. A word with no completion candidates (for example, `adress`) goes
  straight to T9 at the boundary.

The popup is plugin-owned and does not take focus; accepting a suggestion uses
the same native `insertText` editing command as T9 and right-click replacement,
so the Lexical draft model and Ctrl+Z stay consistent. Completion is deliberately
not enabled for pasted or IME-composed text until the user edits the word again.

## What gets underlined

Both the chat transcript and the composer (the message input) are checked. A
word is underlined only when it is absent from the dictionary **and** a
plausible one-edit correction exists:

- the edit is an insertion, a deletion, a transposition, or a substitution that
  typists actually make (same vowel family, common confusion pair, or adjacent
  QWERTY/ЙЦУКЕН keys);
- the candidate is a frequent word (for very short candidates, a truly common
  word). For Russian, a long candidate may pass without a frequency rank; for
  English the candidate must be in the top part of the frequency list.

The consequence is deliberate: loanwords, names and technical terms that merely
resemble another word are left alone, while real typos — including inside long
technical words — are flagged. Words with a capital letter are treated as names
unless the correction is a very frequent word. Code blocks, inline code,
reference chips, camelCase identifiers, all-caps abbreviations, mixed-script
tokens and tokens shorter than three letters are skipped.

Examples that are underlined: «карова» → «корова», «отабражение» →
«отображение», `helo` → `hello`, `teh` → `the`, `adress` → `address`,
`recieve` → `receive`, `definately` → `definitely`, `enviroment` →
`environment`.

Examples that are not underlined: «кэш», «бандл», «деплой», «фича», `running`,
`reprocessing`, `API`, `camelCase`, `x`. English also has a small built-in
allowlist for technical chat vocabulary and contractions written without an
apostrophe (`dsh`, `json`, `backend`, `macos`, `llm`, `dont`, `im`, …); those
words are accepted but are not written into the user dictionary. A word that
needs at least two edits and has no plausible one-edit neighbour is not
underlined (the same rule as the Russian checker).

## Dictionaries

- **Russian** — hunspell `ru_RU.dic` / `ru_RU.aff` from LibreOffice
  dictionaries (146 269 stems and 1 581 suffix rules). The browser engine applies
  the suffix rules on demand instead of expanding every form.
- **English** — `en_US` hunspell dictionary from `dictionary-en` 4.0.0 / SCOWL
  size 60. The build expands its prefix/suffix rules into 87 287 word forms and
  adds no affix rules at runtime.
- Frequency data from the FrequencyWords OpenSubtitles 2018 lists is used for
  suggestion ordering and for the “is this correction plausible?” threshold.
  Entries the dictionary does not recognise are filtered out at build time.
- The English typo model prefers a missing letter over a random common
  neighbour, so `helo` suggests `hello` first and `adress` suggests `address`
  first.

See [LICENSES.md](LICENSES.md) and
[THIRD_PARTY_EN_DICTIONARY_LICENSE.txt](THIRD_PARTY_EN_DICTIONARY_LICENSE.txt)
for attribution and the full upstream English dictionary notice.

## Behaviour notes

- **Underline**: the `::highlight()` rule draws a pure red (`#ff0000`) wavy
  underline. It sets no `background-color`, so the word keeps the normal chat
  background.
- **Composer**: Chromium's own spell checker is switched off on the composer
  element (`spellcheck="false"`) once a dictionary is loaded, otherwise two
  different verdicts and two waves would compete, and the native menu has no
  replacement variants. A chosen replacement is inserted with the native
  `insertText` editing command, so the Lexical draft model stays consistent and
  `Ctrl+Z` undoes it as a normal edit. The attribute is restored when the bundle
  is turned off. A word that currently contains the text caret is not
  underlined while it is being typed; it is checked after the caret leaves it
  (a space, a click elsewhere, or the composer losing focus).
- **T9**: the automatic replacement uses the same native `insertText` command as
  a right-click suggestion, so the Lexical draft model stays consistent. The
  Space/Tab/Enter key event is not cancelled: the plugin replaces the word first
  and then lets the normal key action continue (Space/Enter insert whitespace,
  Tab moves focus). T9 is not applied to the transcript. Because it relies on
  the composer key event, text inserted by paste or by an IME is not
  auto-corrected.
- **Autocomplete**: the popup is a plugin-owned, focus-preserving list anchored
  near the caret. Its capture-phase key handler runs before T9 and stops
  propagation only for keys it consumes. Enter is left alone whenever the list
  is closed (including for an already valid word). Selecting an item with the mouse uses
  `mousedown` + `preventDefault`, so the composer keeps focus. Accepting uses
  the same native editing command as the other replacement paths.
- **Transcript**: the session log is immutable. A chosen correction rewrites only
  the clicked occurrence on screen; if React re-renders that message the fix
  disappears. No success toast or Undo button is shown after the replacement.
- **Feedback**: only a failed replacement (for example, the text was redrawn
  between opening the menu and choosing a variant) raises a notification.
- **Add to dictionary** persists in `localStorage` under
  `spellkit.userWords` and is shared by the Russian and English checkers.
  Words saved under `my-spellcheck.userWords` or `dsh.spellcheck.userWords`
  are migrated on first run.
  **Ignore until reload** lives only until the page is reloaded.
- Requires the CSS Custom Highlight API (any current Electron/Chromium). Without
  it the underline is skipped and the context menu still works.

## Files

| File | Responsibility |
|---|---|
| `client.js` | Self-contained built browser artifact: both checkers, T9 autocorrect, autocomplete, compressed dictionaries, underline painting, context-menu actions and the settings page. Do not edit by hand. |
| `src/spellcore.mjs` | Pure multilingual spell-check core (tokenizer, Russian affix matcher, English typo model, suggestions, completion index, thresholds). |
| `src/client.template.js` | Browser plugin template: engine loading, settings UI, DOM scanning, T9/autocomplete key handling, completion popup, menu and replacement logic. |
| `assets/` | Compressed dictionary and frequency data used by the build. |
| `tools/build.mjs` | Zero-dependency build script that produces `client.js` from the files above. |
| `index.js` | Host half: exports the volatile `Config` fields and resolves Schemastery from the running DSH installation. |
| `cordis.patch.yml` | Inserts the `spellkit` row for module `dsh-spellkit`. |
| `locale/` | Display metadata for English, Russian and Chinese. |
| `icon.svg`, `docs/` | Plugin Manager icon and details illustration. |

There is no Host work beyond schema declaration: nothing is written to the
session log and no network request is made at runtime.

## Development

Edit `src/spellcore.mjs` or `src/client.template.js`, then rebuild and test:

```sh
node tools/build.mjs
node --test tests/*.test.mjs
```

On Windows without `node` on `PATH`, use the Node executable shipped with DSH.
The build script has no dependencies. The test suite covers the Russian
regression cases, the English dictionary and typo cases, right-click
replacement, the caret rule in the composer, live language switches, and the
settings page registration, T9's per-language defaults, word-boundary,
space/newline/Tab and transcript-exclusion rules, autocomplete's default-off
switches, three-letter prefix, frequency ranking and Enter-for-send safety,
configurable hotkeys, session-only toggles, master pause, status card,
dictionary actions, undo-T9-and-add, and migration of the old dictionary key.
