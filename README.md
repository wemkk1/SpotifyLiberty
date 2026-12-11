# SpotifyLiberty

Расширение для **Spotify Desktop (Windows)** на базе **Spicetify** с прямой интеграцией в **штатную панель плеера Spotify**, подключением к централизованной базе **[SpotifyLibertyDB](https://github.com/wemkk1/SpotifyLibertyDB)** и личной музыкальной библиотекой.

## Основные возможности

1. **Единый сценарий со штатным плеером Spotify (без отдельной плавающей панели)**:
   - Play/Pause (штатная кнопка и клавиша `Space`);
   - Живой прогресс воспроизведения, отображение прошедшего времени/длительности и перемотка кликом/перетаскиванием по штатной полосе прогресса;
   - Громкость и Mute через штатный ползунок Spotify;
   - Следующий/предыдущий трек (включая возврат к `0:00` при позиции > 3 с), очередь, повтор (в т.ч. Repeat One) и перемешивание;
   - Штатное отображение названия, исполнителей и обложки трека (включая зеркалирование метаданных для треков личной библиотеки);
   - Защита от двойного звука (200 мс watchdog-пауза) и от гонок при быстром переключении треков.
2. **Централизованная база `SpotifyLibertyDB`**:
   - Прямой источник: `https://raw.githubusercontent.com/wemkk1/SpotifyLibertyDB/main/list.json`.
   - Валидация схемы JSON, локальный кеш последней корректной базы, ручное обновление и автообновление при запуске (с ограничением частоты раз в 30 мин).
   - При сетевой ошибке или повреждённом JSON сохраняется последний корректный кеш.
   - **Приоритет пользовательских данных**: личная библиотека, ручные замены и пользовательские отключения всегда имеют приоритет над удалённой базой и сохраняются при её обновлении.
3. **Проверка Spotify Track ID и личная библиотека**:
   - Раздельные поля `spotifyTrackId` и `yandexTrackId`, проверка по каталогу Spotify (GraphQL `searchTracks` + `getTrack`) с сохранением различий `original/remix/live/remaster/clean/explicit`.
   - Личная библиотека (локальные файлы с авточтением ID3v2/ID3v1/FLAC-тегов и прямые HTTPS URL); удаление записи не трогает исходный файл на диске.

---

## Сборка и установка (Windows)

```powershell
npm.cmd install
npm.cmd run typecheck
npm.cmd run test
npm.cmd run build

# Установка в Spicetify (сохраняет бэкап config-xpui.ini, не трогает чужие расширения)
powershell -ExecutionPolicy Bypass -File .\scripts\install.ps1
```

---

## Отключение и удаление

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\uninstall.ps1
```

---

## Лицензия

MIT License ([LICENSE](./LICENSE)). Совместимость формата и исходные ссылки на оригиналы: [gagayhhad-tech/ym-liberty-db](https://github.com/gagayhhad-tech/ym-liberty-db) и [gagayhhad-tech/YandexMusicLiberty](https://github.com/gagayhhad-tech/YandexMusicLiberty) (MIT License).
