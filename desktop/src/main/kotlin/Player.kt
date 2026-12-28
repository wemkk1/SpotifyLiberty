import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import javafx.application.Platform
import javafx.scene.media.Media
import javafx.scene.media.MediaPlayer
import javafx.util.Duration
import java.awt.EventQueue

/** Queue and playback. Public state lives on the UI thread; JavaFX calls hop to the FX thread. */
class Player {
    var current by mutableStateOf<Track?>(null); private set
    var playing by mutableStateOf(false); private set
    var shuffle by mutableStateOf(false)
    var positionMs by mutableLongStateOf(0); private set
    var durationMs by mutableLongStateOf(0); private set
    var volume by mutableDoubleStateOf(0.8); private set
    var failed by mutableStateOf<String?>(null)

    private var queue = emptyList<Track>()
    private val history = ArrayDeque<Track>()
    private var media: MediaPlayer? = null // FX thread only
    private var generation = 0
    private var started = false

    fun play(tracks: List<Track>, track: Track) {
        queue = tracks
        open(track)
    }

    fun toggle() {
        if (current == null) return
        val resume = !playing
        fx { media?.run { if (resume) play() else pause() } }
    }

    fun next(auto: Boolean = false) {
        val at = queue.indexOf(current)
        val target = when {
            queue.isEmpty() -> null
            shuffle && queue.size > 1 -> queue.filter { it != current }.random()
            at + 1 < queue.size -> queue[at + 1]
            auto -> null
            else -> queue.first()
        }
        if (target != null) open(target) else { playing = false; seek(0); fx { media?.pause() } }
    }

    fun previous() {
        if (positionMs > 3000 || history.isEmpty()) return seek(0)
        open(history.removeLast(), remember = false)
    }

    fun seek(ms: Long) {
        positionMs = ms
        fx { media?.seek(Duration.millis(ms.toDouble())) }
    }

    fun changeVolume(value: Double) {
        volume = value.coerceIn(0.0, 1.0)
        val level = volume
        fx { media?.volume = level * level }
    }

    fun close() {
        if (started) { fx { media?.dispose() }; Platform.exit() }
    }

    private fun open(track: Track, remember: Boolean = true) {
        if (remember) current?.let { history.addLast(it); if (history.size > 100) history.removeFirst() }
        current = track
        positionMs = 0
        durationMs = 0
        failed = null
        val mine = ++generation
        val level = volume
        fun ui(block: () -> Unit) = EventQueue.invokeLater { if (mine == generation) block() }
        fun fail() = ui { playing = false; failed = track.title }
        fx {
            media?.dispose()
            media = null
            try {
                media = MediaPlayer(Media(track.path.toUri().toString())).apply {
                    volume = level * level
                    setOnReady { val total = totalDuration.toMillis(); ui { durationMs = if (total.isFinite()) total.toLong() else 0 } }
                    setOnPlaying { ui { playing = true } }
                    setOnPaused { ui { playing = false } }
                    setOnEndOfMedia { ui { next(auto = true) } }
                    setOnError { fail() }
                    currentTimeProperty().addListener { _, _, now -> val ms = now.toMillis().toLong(); ui { positionMs = ms } }
                    play()
                }
            } catch (_: Exception) {
                fail()
            }
        }
    }

    private fun fx(block: () -> Unit) {
        if (!started) {
            started = true
            Platform.startup {}
            Platform.setImplicitExit(false)
        }
        Platform.runLater(block)
    }
}
