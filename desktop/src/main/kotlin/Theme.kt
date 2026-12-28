@file:OptIn(ExperimentalMaterial3ExpressiveApi::class)

import androidx.compose.foundation.Canvas
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.MaterialExpressiveTheme
import androidx.compose.material3.MotionScheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.unit.dp
import java.awt.Toolkit
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin
import kotlin.random.Random

private val WinterNight = darkColorScheme(
    primary = Color(0xFFF2B84B), onPrimary = Color(0xFF3A2700),
    primaryContainer = Color(0xFF5A3F00), onPrimaryContainer = Color(0xFFFFDEA6),
    secondary = Color(0xFF9BD1C3), onSecondary = Color(0xFF00382E),
    secondaryContainer = Color(0xFF1F4E43), onSecondaryContainer = Color(0xFFB8EEDF),
    background = Color(0xFF0C1A16), onBackground = Color(0xFFF6F1E4),
    surface = Color(0xFF0C1A16), onSurface = Color(0xFFF6F1E4),
    surfaceVariant = Color(0xFF26392F), onSurfaceVariant = Color(0xFFBDCDC1),
    surfaceContainerLow = Color(0xFF11221C), surfaceContainer = Color(0xFF162922),
    surfaceContainerHigh = Color(0xFF1D332B), surfaceContainerHighest = Color(0xFF273E35),
    outline = Color(0xFF879A8E), outlineVariant = Color(0xFF3B5045),
    inverseSurface = Color(0xFFF6F1E4), inverseOnSurface = Color(0xFF162922), inversePrimary = Color(0xFF7A5700),
)

private val Everyday = darkColorScheme(
    primary = Color(0xFF5BD98A), onPrimary = Color(0xFF00391A),
    primaryContainer = Color(0xFF0C5229), onPrimaryContainer = Color(0xFFA6F4BE),
    secondary = Color(0xFFB4CCB9), onSecondary = Color(0xFF203527),
    secondaryContainer = Color(0xFF354B3B), onSecondaryContainer = Color(0xFFD0E8D4),
    background = Color(0xFF121212), onBackground = Color(0xFFF2F2F2),
    surface = Color(0xFF121212), onSurface = Color(0xFFF2F2F2),
    surfaceVariant = Color(0xFF2C2F2C), onSurfaceVariant = Color(0xFFBEC4BE),
    surfaceContainerLow = Color(0xFF181918), surfaceContainer = Color(0xFF1D1F1D),
    surfaceContainerHigh = Color(0xFF262926), surfaceContainerHighest = Color(0xFF313431),
    outline = Color(0xFF8A928B), outlineVariant = Color(0xFF414742),
    inverseSurface = Color(0xFFE4E8E4), inverseOnSurface = Color(0xFF1D1F1D), inversePrimary = Color(0xFF0C5229),
)

@Composable
fun LibertyTheme(festive: Boolean, content: @Composable () -> Unit) = MaterialExpressiveTheme(
    colorScheme = if (festive) WinterNight else Everyday,
    motionScheme = MotionScheme.expressive(),
    content = content,
)

/** Follows "Show animations in Windows". */
val systemAnimations: Boolean by lazy {
    Toolkit.getDefaultToolkit().getDesktopProperty("win.menu.animation.on") as? Boolean ?: true
}

private class Flake(val x: Float, val y: Float, val radius: Float, val speed: Float, val phase: Float)

/** Garland and snow behind the content. Still when animations are off or the window is minimized. */
@Composable
fun WinterScene(animated: Boolean, modifier: Modifier = Modifier) {
    val flakes = remember {
        List(60) { Flake(Random.nextFloat(), Random.nextFloat(), 1f + Random.nextFloat() * 2.6f, .025f + Random.nextFloat() * .04f, Random.nextFloat() * 6f) }
    }
    var time by remember { mutableFloatStateOf(0f) }
    if (animated) {
        LaunchedEffect(Unit) {
            var last = withFrameNanos { it }
            while (true) withFrameNanos { time += ((it - last) / 1e9f).coerceAtMost(.1f); last = it }
        }
    }
    Canvas(modifier) {
        for (flake in flakes) {
            val center = Offset(
                (flake.x + sin(time * .6f + flake.phase) * .012f) * size.width,
                (flake.y + time * flake.speed) % 1f * size.height,
            )
            if (flake.radius < 2.2f) {
                drawCircle(Color.White, flake.radius.dp.toPx(), center, alpha = .35f)
            } else {
                repeat(3) { arm ->
                    val angle = time * .3f + flake.phase + arm * PI.toFloat() / 3
                    val reach = Offset(cos(angle), sin(angle)) * (flake.radius * 1.5f).dp.toPx()
                    drawLine(Color.White, center - reach, center + reach, 1.dp.toPx(), StrokeCap.Round, alpha = .4f)
                }
            }
        }
        val step = 88.dp.toPx()
        val sag = 16.dp.toPx()
        val bulbs = listOf(Color(0xFFF2B84B), Color(0xFFE5533D), Color(0xFF69B7A8), Color(0xFFF6F1E4))
        val wire = Path().apply {
            moveTo(0f, 0f)
            var x = 0f
            while (x < size.width) { quadraticTo(x + step / 2, sag * 2, x + step, 0f); x += step }
        }
        drawPath(wire, Color(0xFF527365), style = Stroke(2.dp.toPx()))
        var index = 0
        var x = step / 4
        while (x < size.width) {
            val glow = .75f + .25f * sin(time * 1.6f + index)
            drawCircle(bulbs[index % 4], 4.5.dp.toPx(), Offset(x, sag * .75f + 5.dp.toPx()), alpha = glow)
            x += step / 2
            index++
        }
    }
}
