import java.io.File
import java.security.MessageDigest
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

enum class ExtensionStatus { Missing, Outdated, Installed, NoSpicetify, Unknown }

/** Installs the bundled Spotify extension through the project's own PowerShell scripts. */
class Extension(
    private val home: File? = System.getProperty("compose.application.resources.dir")?.let(::File),
    private val userData: File = System.getenv("SPICETIFY_CONFIG")?.let(::File)
        ?: File(System.getenv("APPDATA").orEmpty(), "spicetify"),
) {
    fun status(): ExtensionStatus {
        val bundled = home?.resolve("dist/spotify-liberty.js")?.takeIf { it.isFile } ?: return ExtensionStatus.Unknown
        if (!userData.isDirectory) return ExtensionStatus.NoSpicetify
        val installed = userData.resolve("Extensions/spotify-liberty.js")
        return when {
            !installed.isFile -> ExtensionStatus.Missing
            hash(installed) == hash(bundled) -> ExtensionStatus.Installed
            else -> ExtensionStatus.Outdated
        }
    }

    /** Blocking. Returns null on success, otherwise the tail of the script output. */
    fun run(script: String): String? {
        require(script == "install.ps1" || script == "uninstall.ps1")
        val file = home?.resolve("scripts/$script")?.takeIf { it.isFile } ?: return "Не найден файл $script"
        val shell = File(System.getenv("SystemRoot") ?: "C:\\Windows", "System32\\WindowsPowerShell\\v1.0\\powershell.exe")
        // Arguments are passed as a list, so paths are never parsed as commands.
        val process = ProcessBuilder(
            shell.path, "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", file.path,
        ).redirectErrorStream(true).start()
        process.outputStream.close()
        val output = StringBuffer()
        val reader = thread(isDaemon = true) {
            runCatching { process.inputStream.bufferedReader(charset(System.getProperty("stdout.encoding") ?: "UTF-8")).forEachLine {
                output.appendLine(it)
                if (output.length > 4096) output.delete(0, output.length - 4096)
            } }
        }
        if (!process.waitFor(3, TimeUnit.MINUTES)) {
            process.descendants().forEach { it.destroyForcibly() }
            process.destroyForcibly()
            return "Скрипт не ответил за 3 минуты и был остановлен."
        }
        reader.join(2000)
        return if (process.exitValue() == 0) null else output.trim().takeLast(400).toString().ifBlank { "Код ошибки ${process.exitValue()}" }
    }

    private fun hash(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buffer = ByteArray(65536)
            while (true) {
                val count = input.read(buffer)
                if (count < 0) break
                digest.update(buffer, 0, count)
            }
        }
        return digest.digest().toHexString()
    }
}
