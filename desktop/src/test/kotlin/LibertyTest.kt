import java.nio.file.Files
import java.nio.file.Path
import kotlin.io.path.createDirectories
import kotlin.io.path.writeText
import kotlin.test.*

class LibertyTest {
    @Test fun fileNamesBecomeArtistAndTitle() {
        assertEquals("Снегопад" to "Оркестр", trackOf(Path.of("01. Оркестр - Снегопад.mp3")).run { title to artist })
        assertEquals("Metel" to null, trackOf(Path.of("Metel.wav")).run { title to artist })
        assertEquals("1999", trackOf(Path.of("1999.mp3")).title)
    }

    @Test fun scanFindsNestedAudioOnly() {
        val root = Files.createTempDirectory("liberty")
        root.resolve("a/b").createDirectories().resolve("X - Y.MP3").writeText("")
        root.resolve("notes.txt").writeText("")
        assertEquals(listOf("Y"), scan(root).map { it.title })
        assertFails { scan(root.resolve("missing")) }
        root.toFile().deleteRecursively()
    }

    @Test fun searchNeedsEveryWord() {
        val tracks = listOf(trackOf(Path.of("Зимний оркестр - Снегопад.mp3")), trackOf(Path.of("Metel.mp3")))
        assertEquals(1, tracks.matching(" снегопад  ОРКЕСТР ").size)
        assertEquals(0, tracks.matching("metel оркестр").size)
    }

    @Test fun timeShowsHoursOnlyWhenNeeded() {
        assertEquals(listOf("0:00", "3:05", "1:01:01"), listOf(-5L, 185_900L, 3_661_000L).map(::formatTime))
    }

    @Test fun extensionStatusFollowsInstalledFile() {
        val root = Files.createTempDirectory("liberty").toFile()
        val home = root.resolve("app").apply { resolve("dist").mkdirs() }
        home.resolve("dist/spotify-liberty.js").writeText("new")
        val data = root.resolve("spicetify")
        val extension = Extension(home, data)
        assertEquals(ExtensionStatus.NoSpicetify, extension.status())
        data.resolve("Extensions").mkdirs()
        assertEquals(ExtensionStatus.Missing, extension.status())
        data.resolve("Extensions/spotify-liberty.js").writeText("old")
        assertEquals(ExtensionStatus.Outdated, extension.status())
        data.resolve("Extensions/spotify-liberty.js").writeText("new")
        assertEquals(ExtensionStatus.Installed, extension.status())
        assertFails { extension.run("../evil.ps1") }
        root.deleteRecursively()
    }
}
