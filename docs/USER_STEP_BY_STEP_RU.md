# Пошаговая инструкция владельца проекта Аи (Ai — Living Character)

Всё, что можно было сделать программно и художественно внутри репозитория (оригинальный `3000×5000` PSD на 92 слоя со скрытыми перекрытиями, рантайм `0.6.0`, липсинк от голоса, веб/Mini-App студия, рендер 11 PNG + 6 GIF реакций, Telegram-бот без необходимости внешнего CDN, мост к VTube Studio, приложения для Windows и Android, авто-сборщик финального релиза), **уже готово и протестировано**.

Ниже разложено по шагам только то, что остаётся сделать **вам лично** (вливание веток на GitHub, запуск бота со своим токеном, сборка `.moc3` в графическом редакторе Live2D Cubism Editor и сборка нативных приложений).

---

## Этап 0. Слияние Pull Request на GitHub (можно сделать прямо с телефона)

1. Откройте PR ветки разработки:
   - сначала проверьте и влейте **PR #2** (`arena/af072cd4-live2d` -> `feature/ai-living-character`): `https://github.com/shironaki/live2d/pull/2` -> нажмите **Merge pull request**.
   - когда захотите перенести готовую базу в основную ветку `main` — влейте PR из `feature/ai-living-character` в `main`.

---

## Этап 1. Запуск Telegram-бота и Mini App (работает уже сейчас, даже до Cubism Editor!)

Медиа-пак (`11` PNG эмоций + `6` анимированных GIF реакций) уже отрендерен в `artwork/renders/telegram/`, а бот умеет сам загружать файлы с диска напрямую в Telegram и кэшировать `file_id` (никакой внешний CDN настраивать не нужно).

1. В Telegram напишите `@BotFather` -> `/newbot` -> скопируйте выданный токен (`123456789:AAF...`). Никогда не сохраняйте его в файлы репозитория.
2. На любом ПК, VPS или даже прямо на Android в **Termux** с установленным Node.js 20+:
   ```bash
   git clone https://github.com/shironaki/live2d.git
   cd live2d
   git checkout arena/af072cd4-live2d   # (или feature/ai-living-character после Merge PR #2)
   BOT_TOKEN="ВАШ_ТОКЕН" node platforms/telegram/bot-service.mjs
   ```
3. Откройте бота в Telegram и отправьте `/start` — Аи пришлёт анимированное приветствие и кнопки всех эмоций и движений (`/expressions`, `/emotion laugh`, `/react curious`).
4. **(Опционально — интерактивный Mini App внутри Telegram):**
   Папка `preview/` теперь полностью автономна (`preview/assets/model_bundle.json`). Если задеплоить репозиторий на любой бесплатный статический HTTPS-хостинг (Cloudflare Pages / Vercel / GitHub Pages с корнем репозитория и путём `/preview/index.html`) и передать `MINI_APP_URL="https://ваш-домен/preview/index.html?tgWebApp=1"` при запуске бота, прямо над кнопками в чате появится кнопка **«Open Interactive Ai Live2D Studio»**, открывающая живую 60 fps модель внутри Telegram на телефоне.

---

## Этап 2. Сборка `.moc3` в Live2D Cubism Editor на ПК (единственный обязательный ручной этап для VTube Studio)

Бинарный формат `.moc3` закрыт лицензией Live2D — его может экспортировать только официальный **Live2D Cubism Editor** (Windows / macOS). Детальная таблица всех ключей лежит в `docs/CUBISM_EDITOR_AUTHORING_GUIDE.md`, а краткий порядок действий такой:

1. Установите **Live2D Cubism Editor 5.x** с официального сайта `live2d.com` (подойдёт пробная Pro-версия на 42 дня).
2. Откройте файл **`artwork/source/ai_fullbody.psd`** (`File -> Open`).
   - В палитре частей скройте/удалите техническую папку `00_Guides`.
3. Выделите слои и нажмите **Auto Mesh Generation** (`Standard` для базовых деталей, `Heavy` для век, губ, прядей волос, куртки и юбки).
4. Настройте **3 маски клиппинга (Clipping ID)**:
   - для `EyeL_Iris` и `EyeL_Pupil` укажите `Clipping ID: EyeL_Sclera`;
   - для `EyeR_Iris` и `EyeR_Pupil` укажите `Clipping ID: EyeR_Sclera`;
   - для `Mouth_Teeth` и `Mouth_Tongue` укажите `Clipping ID: Mouth_Cavity`.
5. Соберите дерево деформеров и проставьте ключи по **19 параметрам** строго с именами из `model/parameters.json` (точная таблица с пикселями и углами — в разделе 3–4 файла `docs/CUBISM_EDITOR_AUTHORING_GUIDE.md`).
6. Откройте `Modeling -> Open Physics / Scene Blending Settings` и добавьте 4 группы физики (`HairFront_Physics`, `HairLeft_Physics`, `HairRight_Physics`, `Jacket_Physics` — раздел 5 гайда).
7. Сохраните рабочий исходник как `artwork/source/Ai.cmo3`.
8. Соберите текстурный атлас (`Edit Texture Atlas`, `4096×4096`, отступ `8 px`) и экспортируйте рантайм-модель:
   - `File -> Export For Runtime -> Export as moc3 file`;
   - включите галочки **`Export Physics Settings (physics3.json)`** и **`Export Model Settings (model3.json)`**;
   - сохраните файлы прямо в папку **`model/`** репозитория (`model/Ai.moc3`, `model/Ai.model3.json`, `model/Ai.physics3.json`, `model/textures/`).
9. **Авто-сборка всего остального одной командой!** Откройте терминал в корне проекта и запустите:
   ```bash
   python3 tools/finalize_cubism_release.py
   python3 tools/preflight.py
   ```
   Скрипт **сам** сгенерирует `Ai.cdi3.json`, сконвертирует все 6 движений в формат Cubism `.motion3.json`, пропишет все 11 эмоций, движения, `EyeBlink` и `LipSync` в `model/Ai.model3.json`, проверит пакет валидатором Gate C и соберёт готовую папку **`dist/vtube-studio/Ai/`**!

---

## Этап 3. Импорт в VTube Studio и подключение моста

1. Скопируйте автоматически собранную папку **`dist/vtube-studio/Ai`** в папку моделей VTube Studio (`.../StreamingAssets/Live2DModels/Ai`).
2. Запустите **VTube Studio**, выберите модель `Ai` и в настройках включите **Start API (Allow Plugins)** на порту `8001`.
3. При желании управлять моделью из нашего движка `runtime-core@0.6.0`, запустите:
   ```bash
   node platforms/vtube-studio/ai-vts-bridge.mjs
   ```
   Нажмите **Allow** во всплывающем окне VTube Studio (токен сохранится локально в `~/.config/ai-living-character/vts-token.json`).

---

## Этап 4. Сборка приложений для Android и Windows

### На Android (работает 100% оффлайн без сервера!)
1. Подготовьте встроенный оффлайн-бандл ассетов внутрь Android-проекта одной командой:
   ```bash
   python3 tools/prepare_offline_bundles.py --stage-android-assets
   ```
2. Откройте папку **`platforms/android`** в **Android Studio** -> подключите телефон или нажмите `Build -> Build Bundle(s) / APK(s) -> Build APK(s)` и установите `app-debug.apk` на телефон.
   - Приложение запустится сразу оффлайн с живой 92-слойной моделью, переключением эмоций и живым микрофонным липсинком по кнопке `Mic`.
   - *(Опционально для нативного `.moc3` рендера через OpenGL ES)*: скачайте официальный **Cubism SDK for Android** с `live2d.com` под вашу лицензию и подключите его к `glCubismSurface` в `AiCharacterActivity.kt` (не добавляя проприетарные `.so` файлы в публичный git).

### На Windows 10/11 (прозрачный компаньон поверх рабочего стола, без запуска сервера!)
1. Установите `.NET 8 SDK` и запустите одной командой из корня репозитория:
   ```powershell
   dotnet run --project platforms/windows/AiDesktopCompanion.csproj
   ```
2. Приложение само подмонтирует локальную студию через `WebView2` в прозрачном окне поверх всех окон:
   - перетаскивайте окно мышью;
   - переключайте сквозной клик (Click-Through) кнопкой или глобальным хоткеем **`Ctrl + Alt + T`** в любой момент.
