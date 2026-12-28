@file:OptIn(ExperimentalMaterial3Api::class, ExperimentalMaterial3ExpressiveApi::class)

import androidx.compose.foundation.VerticalScrollbar
import androidx.compose.foundation.background
import androidx.compose.foundation.defaultScrollbarStyle
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollbarAdapter
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.input.key.*
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.DpSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Window
import androidx.compose.ui.window.application
import androidx.compose.ui.window.rememberWindowState
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.awt.Dimension
import java.nio.file.Path
import java.util.prefs.Preferences
import javax.swing.JFileChooser
import javax.swing.UIManager

sealed interface Library {
    data object Loading : Library
    data object Failed : Library
    data class Ready(val tracks: List<Track>) : Library
}

fun main() {
    UIManager.setLookAndFeel(UIManager.getSystemLookAndFeelClassName())
    val prefs = Preferences.userRoot().node("io/github/wemkk1/liberty")
    val player = Player()
    application {
        val window = rememberWindowState(size = DpSize(1080.dp, 720.dp))
        var folder by remember { mutableStateOf(Path.of(prefs.get("folder", System.getProperty("user.home") + "\\Music"))) }
        var festive by remember { mutableStateOf(prefs.getBoolean("festive", true)) }
        Window(
            onCloseRequest = { player.close(); exitApplication() },
            state = window,
            title = "Liberty",
            icon = painterResource("logo.xml"),
            // Reached only when no focused control has used the key.
            onKeyEvent = { event ->
                if (event.type != KeyEventType.KeyDown) return@Window false
                when {
                    event.key == Key.Spacebar || event.key == Key.MediaPlayPause -> player.toggle()
                    event.key == Key.MediaNext || event.isCtrlPressed && event.key == Key.DirectionRight -> player.next()
                    event.key == Key.MediaPrevious || event.isCtrlPressed && event.key == Key.DirectionLeft -> player.previous()
                    else -> return@Window false
                }
                true
            },
        ) {
            LaunchedEffect(Unit) { this@Window.window.minimumSize = Dimension(640, 520) }
            App(
                player, remember { Extension() }, folder, festive,
                animated = systemAnimations && !window.isMinimized,
                onFestive = { festive = it; prefs.putBoolean("festive", it) },
                onPickFolder = {
                    val chooser = JFileChooser(folder.toFile()).apply {
                        fileSelectionMode = JFileChooser.DIRECTORIES_ONLY
                        dialogTitle = "Папка с музыкой"
                    }
                    if (chooser.showOpenDialog(this@Window.window) == JFileChooser.APPROVE_OPTION) {
                        folder = chooser.selectedFile.toPath()
                        prefs.put("folder", folder.toString())
                    }
                },
            )
        }
    }
}

@Composable
fun App(
    player: Player, extension: Extension, folder: Path, festive: Boolean, animated: Boolean,
    onFestive: (Boolean) -> Unit, onPickFolder: () -> Unit,
) = LibertyTheme(festive) {
    var library by remember { mutableStateOf<Library>(Library.Loading) }
    var reload by remember { mutableIntStateOf(0) }
    val snackbar = remember { SnackbarHostState() }

    LaunchedEffect(folder, reload) {
        library = Library.Loading
        library = try {
            Library.Ready(withContext(Dispatchers.IO) { scan(folder) })
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            Library.Failed
        }
    }
    LaunchedEffect(player.failed) {
        player.failed?.let { snackbar.showSnackbar("Не удалось воспроизвести «$it»"); player.failed = null }
    }

    Scaffold(
        snackbarHost = { SnackbarHost(snackbar) },
        bottomBar = { if (player.current != null) PlayerBar(player) },
    ) { padding ->
        Box(Modifier.fillMaxSize().padding(padding)) {
            if (festive) WinterScene(animated, Modifier.fillMaxSize())
            BoxWithConstraints(Modifier.fillMaxSize().padding(start = 24.dp, end = 24.dp, top = 36.dp)) {
                val wide = maxWidth >= 860.dp
                Row(horizontalArrangement = Arrangement.spacedBy(24.dp)) {
                    Column(Modifier.weight(1f)) {
                        Header(folder, festive, onFestive, onPickFolder) { reload++ }
                        if (!wide) ExtensionCard(extension, snackbar, Modifier.fillMaxWidth().padding(bottom = 12.dp), compact = true)
                        when (val state = library) {
                            Library.Loading -> Box(Modifier.fillMaxSize(), Alignment.Center) { LoadingIndicator(Modifier.size(72.dp)) }
                            Library.Failed -> Message("Папка недоступна: $folder", "Выбрать другую", onPickFolder)
                            is Library.Ready ->
                                if (state.tracks.isEmpty()) {
                                    Message("В этой папке нет MP3, M4A, AAC, WAV или AIFF.", "Выбрать папку", onPickFolder)
                                } else {
                                    TrackList(state.tracks, player)
                                }
                        }
                    }
                    if (wide) ExtensionCard(extension, snackbar, Modifier.width(300.dp).padding(top = 4.dp))
                }
            }
        }
    }
}

@Composable
private fun Header(folder: Path, festive: Boolean, onFestive: (Boolean) -> Unit, onPickFolder: () -> Unit, onReload: () -> Unit) {
    Row(Modifier.fillMaxWidth().padding(bottom = 12.dp), Arrangement.spacedBy(4.dp), Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text("Моя музыка", style = MaterialTheme.typography.headlineMediumEmphasized, modifier = Modifier.semantics { heading() })
            Text(folder.toString(), maxLines = 1, overflow = TextOverflow.Ellipsis, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Hint("Выбрать папку") { IconButton(onPickFolder, IconButtonDefaults.shapes()) { Glyph("folder", it) } }
        Hint("Обновить список") { IconButton(onReload, IconButtonDefaults.shapes()) { Glyph("refresh", it) } }
        Hint("Новогоднее оформление") {
            FilledTonalIconToggleButton(festive, onFestive, IconButtonDefaults.toggleableShapes()) { Glyph("snow", it) }
        }
    }
}

@Composable
private fun Hint(text: String, content: @Composable (String) -> Unit) = TooltipBox(
    positionProvider = TooltipDefaults.rememberTooltipPositionProvider(TooltipAnchorPosition.Below),
    tooltip = { PlainTooltip { Text(text) } },
    state = rememberTooltipState(),
) { content(text) }

@Composable
private fun Glyph(name: String, description: String?, size: Dp = 24.dp) =
    Icon(painterResource("$name.xml"), description, Modifier.size(size))

@Composable
private fun TrackList(tracks: List<Track>, player: Player) {
    var query by remember { mutableStateOf("") }
    val shown = remember(tracks, query) { tracks.matching(query) }
    val scroll = rememberLazyListState()
    OutlinedTextField(
        query, { query = it }, Modifier.fillMaxWidth(),
        singleLine = true, shape = CircleShape,
        placeholder = { Text("Найти среди ${tracks.size}") },
        trailingIcon = if (query.isEmpty()) null else {
            { IconButton({ query = "" }, IconButtonDefaults.shapes()) { Glyph("close", "Очистить поиск") } }
        },
    )
    if (shown.isEmpty()) return Message("По запросу «$query» ничего нет", "Очистить поиск") { query = "" }
    Box(Modifier.fillMaxSize()) {
        LazyColumn(
            Modifier.fillMaxSize().padding(end = 14.dp), scroll,
            contentPadding = PaddingValues(vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(3.dp),
        ) {
            itemsIndexed(shown, key = { _, track -> track.path.toString() }) { index, track ->
                val current = track == player.current
                val top = if (index == 0) 24.dp else 6.dp
                val bottom = if (index == shown.lastIndex) 24.dp else 6.dp
                Surface(
                    onClick = { player.play(shown, track) },
                    modifier = Modifier.fillMaxWidth().semantics { selected = current },
                    shape = RoundedCornerShape(top, top, bottom, bottom),
                    color = MaterialTheme.colorScheme.run { if (current) primaryContainer else surfaceContainer },
                ) {
                    Row(Modifier.padding(10.dp), Arrangement.spacedBy(14.dp), Alignment.CenterVertically) {
                        Cover(track.title)
                        Names(track, Modifier.weight(1f))
                    }
                }
            }
        }
        val ink = MaterialTheme.colorScheme.outline
        VerticalScrollbar(
            rememberScrollbarAdapter(scroll), Modifier.align(Alignment.CenterEnd).fillMaxHeight().padding(vertical = 12.dp),
            style = defaultScrollbarStyle().copy(unhoverColor = ink.copy(alpha = .5f), hoverColor = ink),
        )
    }
}

@Composable
private fun Names(track: Track, modifier: Modifier) = Column(modifier) {
    Text(track.title, style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
    Text(
        track.artist ?: "Исполнитель не указан", maxLines = 1, overflow = TextOverflow.Ellipsis,
        style = MaterialTheme.typography.bodyMedium, color = LocalContentColor.current.copy(alpha = .78f),
    )
}

@Composable
private fun Cover(title: String) = Box(
    Modifier.size(46.dp).clip(MaterialShapes.Cookie9Sided.toShape())
        .background(MaterialTheme.colorScheme.secondaryContainer).clearAndSetSemantics {},
    Alignment.Center,
) {
    Text(
        title.firstOrNull { it.isLetterOrDigit() }?.uppercase() ?: "♪",
        color = MaterialTheme.colorScheme.onSecondaryContainer, style = MaterialTheme.typography.titleLarge,
    )
}

@Composable
private fun PlayerBar(player: Player) {
    val track = player.current ?: return
    var drag by remember(track) { mutableStateOf<Float?>(null) }
    val total = player.durationMs.coerceAtLeast(1).toFloat()
    val position = drag ?: player.positionMs.toFloat().coerceIn(0f, total)
    val time = "${formatTime(position.toLong())} / ${formatTime(player.durationMs)}"
    Surface(color = MaterialTheme.colorScheme.surfaceContainerHigh, shape = RoundedCornerShape(topStart = 28.dp, topEnd = 28.dp)) {
        Column(Modifier.padding(start = 24.dp, end = 24.dp, top = 8.dp, bottom = 14.dp)) {
            Slider(
                position, { drag = it }, Modifier.fillMaxWidth().semantics { contentDescription = "Позиция в треке"; stateDescription = time },
                enabled = player.durationMs > 0, valueRange = 0f..total,
                onValueChangeFinished = { drag?.let { player.seek(it.toLong()) }; drag = null },
            )
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                Cover(track.title)
                Names(track, Modifier.weight(1f))
                Text(time, style = MaterialTheme.typography.labelLarge)
                Hint("Перемешивание") {
                    IconToggleButton(player.shuffle, { on -> player.shuffle = on }, IconButtonDefaults.toggleableShapes()) { Glyph("shuffle", it) }
                }
                Hint("Предыдущий трек (Ctrl+←)") {
                    FilledTonalIconButton({ player.previous() }, IconButtonDefaults.shapes(), Modifier.size(48.dp)) { Glyph("previous", it) }
                }
                Hint(if (player.playing) "Пауза (пробел)" else "Воспроизвести (пробел)") {
                    FilledIconButton({ player.toggle() }, IconButtonDefaults.shapes(), Modifier.size(60.dp)) {
                        Glyph(if (player.playing) "pause" else "play", it, 32.dp)
                    }
                }
                Hint("Следующий трек (Ctrl+→)") {
                    FilledTonalIconButton({ player.next() }, IconButtonDefaults.shapes(), Modifier.size(48.dp)) { Glyph("next", it) }
                }
                Slider(
                    player.volume.toFloat(), { player.changeVolume(it.toDouble()) },
                    Modifier.width(110.dp).semantics { contentDescription = "Громкость" },
                )
            }
        }
    }
}

@Composable
private fun ExtensionCard(extension: Extension, snackbar: SnackbarHostState, modifier: Modifier, compact: Boolean = false) {
    val scope = rememberCoroutineScope()
    var status by remember { mutableStateOf<ExtensionStatus?>(null) }
    var busy by remember { mutableStateOf(false) }
    var confirm by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { status = withContext(Dispatchers.IO) { extension.status() } }

    fun run(script: String, done: String) {
        scope.launch {
            busy = true
            val error = withContext(Dispatchers.IO) { runCatching { extension.run(script) }.getOrElse { it.message ?: "Ошибка запуска" } }
            status = withContext(Dispatchers.IO) { extension.status() }
            busy = false
            snackbar.showSnackbar(error ?: done, withDismissAction = true, duration = SnackbarDuration.Long)
        }
    }

    val details = @Composable { space: Modifier ->
        Column(space, Arrangement.spacedBy(if (compact) 2.dp else 10.dp)) {
            Text(
                "Расширение для Spotify", modifier = Modifier.semantics { heading() },
                style = MaterialTheme.typography.run { if (compact) titleMedium else titleLargeEmphasized },
            )
            Text(
                when (status) {
                    null -> "Проверяю установку…"
                    ExtensionStatus.Installed -> "Установлено, версия актуальна."
                    ExtensionStatus.Outdated -> "Установлена другая версия. Можно обновить до той, что идёт с этим приложением."
                    ExtensionStatus.Missing -> "Не установлено. После установки перезапусти Spotify."
                    ExtensionStatus.NoSpicetify -> "Сначала установи Spicetify: spicetify.app"
                    ExtensionStatus.Unknown -> "Файлы расширения не найдены рядом с приложением."
                },
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
            )
            if (busy) LinearWavyProgressIndicator(Modifier.fillMaxWidth())
        }
    }
    val actions = @Composable {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (status == ExtensionStatus.Missing || status == ExtensionStatus.Outdated) {
                Button(
                    { run("install.ps1", "Готово. Перезапусти Spotify, чтобы загрузить расширение.") },
                    ButtonDefaults.shapes(), enabled = !busy,
                ) { Text(if (status == ExtensionStatus.Missing) "Установить" else "Обновить") }
            }
            if (status == ExtensionStatus.Installed || status == ExtensionStatus.Outdated) {
                OutlinedButton({ confirm = true }, ButtonDefaults.shapes(), enabled = !busy) { Text("Удалить") }
            }
        }
    }
    Surface(modifier, RoundedCornerShape(28.dp), MaterialTheme.colorScheme.surfaceContainerHigh) {
        if (compact) {
            Row(Modifier.padding(horizontal = 20.dp, vertical = 12.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
                details(Modifier.weight(1f)); actions()
            }
        } else {
            Column(Modifier.padding(20.dp), Arrangement.spacedBy(14.dp)) { details(Modifier); actions() }
        }
    }
    if (confirm) {
        AlertDialog(
            onDismissRequest = { confirm = false },
            title = { Text("Удалить расширение из Spotify?") },
            text = { Text("Музыка на диске и настройки этого приложения останутся.") },
            confirmButton = {
                TextButton({ confirm = false; run("uninstall.ps1", "Расширение удалено. Перезапусти Spotify.") }, ButtonDefaults.shapes()) { Text("Удалить") }
            },
            dismissButton = { TextButton({ confirm = false }, ButtonDefaults.shapes()) { Text("Оставить") } },
        )
    }
}

@Composable
private fun Message(text: String, action: String, onAction: () -> Unit) = Column(
    Modifier.fillMaxSize().padding(32.dp), Arrangement.spacedBy(16.dp, Alignment.CenterVertically), Alignment.CenterHorizontally,
) {
    Text(text, textAlign = TextAlign.Center)
    Button(onAction, ButtonDefaults.shapes()) { Text(action) }
}
