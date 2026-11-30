# Журнал Top Academy — браузерное расширение (база)

Базовая основа (Manifest V3) расширения для журнала колледжа
[journal.top-academy.ru](https://journal.top-academy.ru/). Структура подготовлена
так, чтобы функционал можно было добавлять точечно по запросу.

## Структура

```
browser-extension/
├── manifest.json         # Manifest V3, разрешения, content scripts (i18n: __MSG_*__)
├── _locales/ru/messages.json  # строки интерфейса (chrome.i18n)
├── background.js         # service worker (lifecycle, сообщения, бейдж)
├── lib/
│   ├── storage.js        # хелперы chrome.storage.local (глобал JournalExt.storage)
│   └── messaging.js      # хелперы chrome.runtime/tabs messaging (JournalExt.messaging)
├── content/
│   ├── content.js        # выполняется на страницах журнала
│   ├── content.css       # стили injected-элементов (плавающий бейдж)
│   ├── login-early.js    # document_start на странице входа: прячет оригинал
│   ├── login.js          # document_idle: подмена страницы входа на кастомный UI
│   └── login.css         # стили кастомного UI входа (скоуп под .je-login-ui)
├── popup/                # UI по клику на иконку
│   ├── popup.html
│   ├── popup.js
│   └── popup.css
├── options/              # страница настроек
│   ├── options.html
│   ├── options.js
│   └── options.css
├── icons/                # иконки расширения
└── assets/
    └── login-bg.jpg      # фоновая карточка для кастомного UI входа
```

## Разрешения

- `storage` — настройки и кэш (`chrome.storage.local`)
- `tabs`, `activeTab` — чтение активной вкладки, обновление, бейдж
- `scripting` — программное внедрение скриптов (для будущих функций)
- `notifications` — будущие уведомления
- host: `https://journal.top-academy.ru/*` и `https://*.top-academy.ru/*`

## Как загрузить расширение (режим разработчика)

1. Открой `chrome://extensions/` (или `edge://extensions/`, `brave://extensions/`).
2. Включи **«Режим разработчика»** (Developer mode) в правом верхнем углу.
3. Нажми **«Загрузить распакованное»** (Load unpacked).
4. Выбери папку `browser-extension/`.
5. Иконка расширения появится на панели. Закрепи её, если нужно.

После загрузки:
- На иконке будет бейдж **ON**, когда активна вкладка с журналом.
- Клик по иконке открывает popup со статусом и быстрыми действиями.
- На страницах журнала в правом нижнем углу — плавающий бейдж `JE · …`
  (отключается в настройках).
- Настройки: `chrome://extensions/` → карточка расширения → «Подробнее» →
  «Параметры» (или кнопка ⚙ в popup).

## Каноничный обмен сообщений

Используй `lib/messaging.js` для связи между частями расширения:

```js
// из popup/content → background
await JournalExt.messaging.send("ping");           // { ok, data: { pong, version } }
await JournalExt.messaging.send("get-settings");   // { ok, data: {...} }

// из popup → content script активной вкладки
await JournalExt.messaging.sendToTab(tabId, "content:get-page"); // { ok, data: info }

// регистрация обработчика в background/content
JournalExt.messaging.on("my-action", async (payload, sender) => {
  return { hello: "world" };
});
```

Ответы всегда оборачиваются в `{ ok: boolean, data?, error? }`.

## Подмена страницы входа (custom login UI)

Расширение автоматически подменяет страницу входа
`journal.top-academy.ru/…/auth/login/…` на собственный UI (стеклянная карточка
на тёмном фоне с картинкой `assets/login-bg.jpg`).

Как это работает:
- `content/login-early.js` (`document_start`) вешает класс `je-login-pending`
  на `<html>`, чтобы сразу скрыть оригинал (без вспышки).
- `content/login.js` (`document_idle`) ждёт появления поля пароля, захватывает
  у оригинальной формы `action`, `method`, скрытые поля (CSRF) и имена полей
  логина/пароля, затем заменяет `<body>` на кастомный HTML и **привязывает
  кастомную форму к реальному эндпоинту журнала** — вход остаётся рабочим.
- `content/login.css` скоуплен под класс `.je-login-ui` (стили применяются
  только после подмены, остальные страницы журнала не затрагиваются).

Управление:
- Настройка **«Подменять страницу входа на свой UI»** на странице параметров
  (по умолчанию вкл.). Выключи — и увидишь оригинальную страницу журнала.
- Чтобы заменить фон: положи свою картинку в `assets/login-bg.jpg`
  (или поменяй `url("../assets/login-bg.jpg")` в `content/login.css`).
- Чтобы поменять текст/структуру формы — отредактируй `CUSTOM_HTML` в
  `content/login.js` (инпутам НЕ задавай `name` вручную — их проставляет
  скрипт из оригинальной формы, чтобы логин работал).

Если в консоли страницы видно `real login form not found; fallback POST`,
значит оригинальная форма не была найдена (рендерится в iframe/Shadow DOM или
позже 8 с) — тогда форма сабмитится на текущий URL; нужно уточнить тайминги
или селекторы под реальную вёрстку журнала.

## Заметки

- Все скрипты (`lib/*`, `content/*`) — plain JS, грузятся напрямую без сборки.
- Хелперы доступны через глобальный объект `JournalExt` (`JournalExt.storage`,
  `JournalExt.messaging`, `JournalExt.page`).
- Бейдж `chrome.alarms` оставлен как плейсхолдер (no-op без разрешения `alarms`);
  добавь `"alarms"` в `permissions` перед использованием.
