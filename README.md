# SpotifyLiberty

Расширение для **Spotify Desktop (Windows)** на базе **Spicetify** и версионированная база **LibertyDB** (схема v2 с автомиграцией v1) для замены версий треков Spotify и личной музыкальной библиотеки.

## Возможности

1. **Замена версий треков Spotify по проверенному Spotify Track ID**:
   - Поля `spotifyTrackId` и `yandexTrackId` хранятся раздельно.
   - Автоматическое и ручное сопоставление с каталогом Spotify через сессию клиента (`Spicetify.CosmosAsync`) — без паролей, cookies и Spotify Developer API.
   - Проверка существования Spotify Track ID и соответствия метаданных (название, исполнители с учётом транслитерации, версия, длительность, ISRC).
   - Нормализация сохраняет различия версий: `original`, `remix`, `live`, `remaster`, `acoustic`, `instrumental`, `clean`, `explicit`.
   - Автоматически подтверждаются только однозначные совпадения; для остальных сохраняются кандидаты и статус (`ambiguous`, `not_found`, `mismatch`, `unverified`, `error`) с ручным подтверждением.
   - Действие **«Перепроверить Spotify ID»** для отдельной записи и всей базы с поддержкой отмены, сохранения прогресса и обработки 429 / временных ошибок.
   - Источники аудио: локальный файл (`FileSystemFileHandle` / `IndexedDB Blob`) или прямой HTTPS URL.
2. **Личная библиотека**:
   - Локальные файлы (авточтение ID3v2 / ID3v1 / FLAC-тегов и обложки) и прямые HTTPS URL.
   - Поиск, сортировка, последовательное воспроизведение, назначение заменой трека Spotify.
   - Удаление записи из LibertyDB **не удаляет исходный файл с диска**.
3. **Совместимость с YM Liberty (`list.json`)**:
   - Импорт каталога `{ "tracks": { "YANDEX_TRACK_ID": "AUDIO_URL" } }` без автоматического скачивания аудиофайлов.
   - Сохранение `yandexTrackId`, `origin: "ym-liberty-db"` и `originUrl`, последующее сопоставление со Spotify Track ID.

---

## Сборка и установка (Windows)

Требования: **Spotify Desktop** (`%APPDATA%\Spotify`), **Spicetify CLI** (`https://spicetify.app`), **Node.js 20+**.

```powershell
npm.cmd install
npm.cmd run typecheck
npm.cmd run test
npm.cmd run build

# Установка в Spicetify (сохраняет бэкап config-xpui.ini, не трогает чужие расширения)
powershell -ExecutionPolicy Bypass -File .\scripts\install.ps1
```

Перезапустите **Spotify Desktop** (или добавьте флаг `-RestartSpotify`).

---

## Настройка LibertyDB и проверка Spotify ID

1. Откройте **SpotifyLiberty** (значок куба в верхней панели или рядом с треком в нижней панели).
2. На вкладке **«Импорт / Экспорт»** импортируйте `liberty-db/liberty-db.v2.json` или каталог YM Liberty (`list.json`).
3. На вкладке **«Замены»** нажмите **«Перепроверить Spotify ID (вся база)»** (или **«Перепроверить Spotify ID»** у конкретной записи):
   - Однозначные совпадения получат статус **«✓ Проверен»** и активируются.
   - Для неоднозначных совпадений (`Нужен выбор`) появятся кандидаты Spotify с длительностью, версией и кнопкой **«Подтвердить»**.
   - При несовпадении ID и метаданных запись получит статус **«Несовпадение ID»** и не будет подменять чужой трек.
4. Для добавления собственной музыки (включая треки, отсутствующие в Spotify) используйте вкладку **«Личная библиотека»**.

---

## Отключение и удаление

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\uninstall.ps1
```

Удаляет только `spotify-liberty.js` из Spicetify, не затрагивая другие расширения и ваши аудиофайлы.

---

## Лицензия

MIT License ([LICENSE](./LICENSE)). Формат импорта совместим с открытой базой YM Liberty (`gagayhhad-tech/YandexMusicLiberty`, MIT License).
