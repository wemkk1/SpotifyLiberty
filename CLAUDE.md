# Правила UI

Перед задачами по интерфейсу используй навыки `material-design-3` и `m3-expressive`: точные размеры, формы и пружины бери из них, а не на глаз.

## Окно Liberty для Windows (`desktop/`, Compose)

- **Стек:** `androidx.compose.material3` 1.5.0 или новее (сейчас JetBrains `material3` 1.13.0). Корень приложения обёрнут в `MaterialExpressiveTheme(motionScheme = MotionScheme.expressive())`.
- **Запрещено** для движения, размеров и скруглений: `tween()`, `keyframes()`, `CubicBezierEasing`.
- **Пружины** только из `MaterialTheme.motionScheme`:
  - `fastSpatialSpec()`: кнопки, переключатели, морфинг форм, иконки.
  - `defaultSpatialSpec()`: карточки, вкладки, выезжающие меню.
  - `slowSpatialSpec()`: экраны и `ModalBottomSheet`.
  - `fastEffectsSpec()` / `defaultEffectsSpec()`: только цвет и прозрачность.
- **Нажатие и выбор:** морфинг углов через `animateDpAsState` с `fastSpatialSpec()` (например, `CircleShape` → `16.dp`), сжатие `scale = 0.96f` при удержании и `HapticFeedbackType.TextHandleMove` (на ПК без вибромотора отклика не будет).
- **Компоненты:** `ButtonGroup`, волнистый `LoadingIndicator`, `SplitButton`, `HorizontalFloatingToolbar` там, где они подходят по смыслу.

## Тема Spotify (`src/spotify-liberty/ui/expressive.ts`, CSS)

- Compose здесь нет. Те же пружины заданы через `linear()` в `--m3-fast`, `--m3-default`; цвет и прозрачность без отскока.
- Стиль действует только под `body.sl-m3e`, «Классика» не меняется.
- Учитывай `prefers-reduced-motion` и `body.sl-no-transitions`.
