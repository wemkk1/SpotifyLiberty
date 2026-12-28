import java.io.IOException
import java.nio.file.FileVisitResult
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.SimpleFileVisitor
import java.nio.file.attribute.BasicFileAttributes
import kotlin.io.path.extension
import kotlin.io.path.nameWithoutExtension

/** Formats JavaFX Media can decode on Windows. */
private val playable = setOf("mp3", "m4a", "aac", "wav", "aif", "aiff")

data class Track(val path: Path, val title: String, val artist: String?)

/** "Artist - Title.mp3" is the common naming; a leading track number is dropped. */
fun trackOf(path: Path): Track {
    val name = path.nameWithoutExtension.replace(Regex("^\\d{1,3}[.)]?\\s+(?=\\S)"), "").replace('_', ' ').trim()
    val parts = name.split(Regex("\\s+[-–—]\\s+"), limit = 2)
    return if (parts.size == 2) Track(path, parts[1].trim(), parts[0].trim()) else Track(path, name, null)
}

/** Blocking. Folders that cannot be read are skipped; an unreadable root throws. */
fun scan(root: Path): List<Track> {
    Files.newDirectoryStream(root).close()
    val found = mutableListOf<Track>()
    Files.walkFileTree(root, emptySet(), 8, object : SimpleFileVisitor<Path>() {
        override fun visitFile(file: Path, attrs: BasicFileAttributes): FileVisitResult {
            if (attrs.isRegularFile && file.extension.lowercase() in playable) found += trackOf(file)
            return FileVisitResult.CONTINUE
        }
        override fun visitFileFailed(file: Path, exc: IOException) = FileVisitResult.CONTINUE
        override fun postVisitDirectory(dir: Path, exc: IOException?) = FileVisitResult.CONTINUE
    })
    return found.sortedWith(compareBy(String.CASE_INSENSITIVE_ORDER) { "${it.artist.orEmpty()} ${it.title}" })
}

fun List<Track>.matching(query: String): List<Track> {
    val words = query.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }
    return filter { t -> words.all { t.title.contains(it, true) || t.artist?.contains(it, true) == true } }
}

fun formatTime(ms: Long): String {
    val s = ms.coerceAtLeast(0) / 1000
    return if (s >= 3600) "%d:%02d:%02d".format(s / 3600, s / 60 % 60, s % 60) else "%d:%02d".format(s / 60, s % 60)
}
