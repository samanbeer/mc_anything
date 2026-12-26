package com.mcsoa.app.ui

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.util.AttributeSet
import android.view.View
import android.view.animation.LinearInterpolator
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

/**
 * Lightweight 60fps custom Canvas animation of a floating isometric Minecraft Grass Block
 * surrounded by rising pixel XP orbs. Automatically pauses when hidden/detached.
 */
class MinecraftUpdateView @JvmOverloads constructor(
    context: Context,
    attrs: AttributeSet? = null,
    defStyleAttr: Int = 0
) : View(context, attrs, defStyleAttr) {

    private var phase = 0f
    private var animator: ValueAnimator? = null

    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val shadowPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.argb(90, 0, 0, 0)
    }
    private val path = Path()

    private data class Particle(
        val xRatio: Float,
        val speed: Float,
        val offset: Float,
        val sizeDp: Float,
        val color: Int
    )

    private val particles = listOf(
        Particle(-0.42f, 0.75f, 0.00f, 6f, Color.parseColor("#4ADE80")),
        Particle(0.38f, 0.90f, 0.22f, 5f, Color.parseColor("#A3E635")),
        Particle(-0.26f, 0.65f, 0.48f, 4.5f, Color.parseColor("#22C55E")),
        Particle(0.46f, 0.80f, 0.65f, 5.5f, Color.parseColor("#86EFAC")),
        Particle(-0.48f, 0.95f, 0.81f, 4f, Color.parseColor("#BEF264")),
        Particle(0.22f, 0.70f, 0.35f, 5f, Color.parseColor("#34D399")),
        Particle(-0.10f, 0.85f, 0.12f, 4f, Color.parseColor("#4ADE80")),
        Particle(0.12f, 0.60f, 0.74f, 4.5f, Color.parseColor("#84CC16"))
    )

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        if (visibility == VISIBLE) startAnim()
    }

    override fun onDetachedFromWindow() {
        stopAnim()
        super.onDetachedFromWindow()
    }

    override fun onVisibilityChanged(changedView: View, visibility: Int) {
        super.onVisibilityChanged(changedView, visibility)
        if (visibility == VISIBLE && isAttachedToWindow) {
            startAnim()
        } else {
            stopAnim()
        }
    }

    private fun startAnim() {
        if (animator?.isRunning == true) return
        animator = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = 2800L
            repeatCount = ValueAnimator.INFINITE
            interpolator = LinearInterpolator()
            addUpdateListener {
                phase = it.animatedValue as Float
                invalidate()
            }
            start()
        }
    }

    private fun stopAnim() {
        animator?.cancel()
        animator = null
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val w = width.toFloat()
        val h = height.toFloat()
        if (w <= 0f || h <= 0f) return

        val density = resources.displayMetrics.density
        val cx = w * 0.5f
        val bob = sin(phase * 2.0 * PI).toFloat()
        val cy = h * 0.48f + bob * (7f * density)
        val blockSize = minOf(w, h) * 0.30f

        // 1. Soft ground shadow that pulses gently as the block floats
        val shadowScale = 1f - bob * 0.12f
        val shadowRx = blockSize * 0.95f * shadowScale
        val shadowRy = blockSize * 0.30f * shadowScale
        val shadowY = h * 0.84f
        shadowPaint.alpha = (85 - bob * 25).toInt().coerceIn(35, 110)
        canvas.drawOval(cx - shadowRx, shadowY - shadowRy, cx + shadowRx, shadowY + shadowRy, shadowPaint)

        // 2. Rising pixel XP orbs behind / around the block
        for (p in particles) {
            val t = (phase * p.speed + p.offset) % 1f
            val px = cx + p.xRatio * w + sin((t * 2.0 * PI + p.offset * 6.0)).toFloat() * (4f * density)
            val py = h * 0.82f - t * (h * 0.72f)
            val alpha = when {
                t < 0.18f -> (t / 0.18f * 230f).toInt()
                t > 0.75f -> ((1f - t) / 0.25f * 230f).toInt()
                else -> 230
            }.coerceIn(0, 255)
            val half = (p.sizeDp * density) * 0.5f
            paint.color = p.color
            paint.alpha = alpha
            canvas.drawRect(px - half, py - half, px + half, py + half, paint)
        }
        paint.alpha = 255

        // Isometric cube vertices
        val dx = blockSize * cos(PI / 6.0).toFloat() // ~0.866
        val dy = blockSize * 0.5f

        val topX = cx
        val topY = cy - blockSize
        val leftX = cx - dx
        val leftY = cy - dy
        val rightX = cx + dx
        val rightY = cy - dy
        val midX = cx
        val midY = cy
        val botLeftX = cx - dx
        val botLeftY = cy + dy
        val botRightX = cx + dx
        val botRightY = cy + dy
        val botX = cx
        val botY = cy + blockSize

        // 3. Top face (bright grass)
        drawQuad(canvas, topX, topY, rightX, rightY, midX, midY, leftX, leftY, Color.parseColor("#4ADE80"))
        // Pixel texture accents on top grass
        drawTopPixel(canvas, topX, topY, rightX, rightY, leftX, leftY, 0.22f, 0.28f, 0.22f, Color.parseColor("#22C55E"))
        drawTopPixel(canvas, topX, topY, rightX, rightY, leftX, leftY, 0.55f, 0.18f, 0.20f, Color.parseColor("#86EFAC"))
        drawTopPixel(canvas, topX, topY, rightX, rightY, leftX, leftY, 0.45f, 0.58f, 0.22f, Color.parseColor("#16A34A"))

        // 4. Left face (dirt + grass overhang)
        drawQuad(canvas, leftX, leftY, midX, midY, botX, botY, botLeftX, botLeftY, Color.parseColor("#8B5A2B"))
        // Dirt pixel patches on left
        drawSidePixel(canvas, leftX, leftY, midX, midY, botX, botY, botLeftX, botLeftY, 0.18f, 0.48f, 0.24f, 0.20f, Color.parseColor("#6E441F"))
        drawSidePixel(canvas, leftX, leftY, midX, midY, botX, botY, botLeftX, botLeftY, 0.58f, 0.62f, 0.22f, 0.20f, Color.parseColor("#A46D3B"))
        // Grass top lip on left face (with jagged pixel step)
        drawSidePixel(canvas, leftX, leftY, midX, midY, botX, botY, botLeftX, botLeftY, 0.00f, 0.00f, 1.00f, 0.24f, Color.parseColor("#22C55E"))
        drawSidePixel(canvas, leftX, leftY, midX, midY, botX, botY, botLeftX, botLeftY, 0.25f, 0.24f, 0.25f, 0.12f, Color.parseColor("#22C55E"))
        drawSidePixel(canvas, leftX, leftY, midX, midY, botX, botY, botLeftX, botLeftY, 0.72f, 0.24f, 0.20f, 0.10f, Color.parseColor("#22C55E"))

        // 5. Right face (darker shaded dirt + shaded grass overhang)
        drawQuad(canvas, midX, midY, rightX, rightY, botRightX, botRightY, botX, botY, Color.parseColor("#6B421E"))
        drawSidePixel(canvas, midX, midY, rightX, rightY, botRightX, botRightY, botX, botY, 0.22f, 0.52f, 0.22f, 0.18f, Color.parseColor("#543316"))
        drawSidePixel(canvas, midX, midY, rightX, rightY, botRightX, botRightY, botX, botY, 0.62f, 0.44f, 0.20f, 0.22f, Color.parseColor("#855429"))
        // Shaded grass lip on right face
        drawSidePixel(canvas, midX, midY, rightX, rightY, botRightX, botRightY, botX, botY, 0.00f, 0.00f, 1.00f, 0.24f, Color.parseColor("#16A34A"))
        drawSidePixel(canvas, midX, midY, rightX, rightY, botRightX, botRightY, botX, botY, 0.15f, 0.24f, 0.22f, 0.12f, Color.parseColor("#16A34A"))
        drawSidePixel(canvas, midX, midY, rightX, rightY, botRightX, botRightY, botX, botY, 0.58f, 0.24f, 0.24f, 0.10f, Color.parseColor("#16A34A"))
    }

    private fun drawQuad(
        canvas: Canvas,
        x1: Float, y1: Float,
        x2: Float, y2: Float,
        x3: Float, y3: Float,
        x4: Float, y4: Float,
        color: Int
    ) {
        path.reset()
        path.moveTo(x1, y1)
        path.lineTo(x2, y2)
        path.lineTo(x3, y3)
        path.lineTo(x4, y4)
        path.close()
        paint.color = color
        canvas.drawPath(path, paint)
    }

    private fun drawTopPixel(
        canvas: Canvas,
        topX: Float, topY: Float,
        rightX: Float, rightY: Float,
        leftX: Float, leftY: Float,
        u: Float, v: Float, size: Float,
        color: Int
    ) {
        val ux = rightX - topX
        val uy = rightY - topY
        val vx = leftX - topX
        val vy = leftY - topY
        val x1 = topX + ux * u + vx * v
        val y1 = topY + uy * u + vy * v
        val x2 = x1 + ux * size
        val y2 = y1 + uy * size
        val x3 = x2 + vx * size
        val y3 = y2 + vy * size
        val x4 = x1 + vx * size
        val y4 = y1 + vy * size
        drawQuad(canvas, x1, y1, x2, y2, x3, y3, x4, y4, color)
    }

    private fun drawSidePixel(
        canvas: Canvas,
        tlX: Float, tlY: Float,
        trX: Float, trY: Float,
        brX: Float, brY: Float,
        blX: Float, blY: Float,
        u: Float, v: Float,
        du: Float, dv: Float,
        color: Int
    ) {
        val ux = trX - tlX
        val uy = trY - tlY
        val vx = blX - tlX
        val vy = blY - tlY
        val x1 = tlX + ux * u + vx * v
        val y1 = tlY + uy * u + vy * v
        val x2 = x1 + ux * du
        val y2 = y1 + uy * du
        val x3 = x2 + vx * dv
        val y3 = y2 + vy * dv
        val x4 = x1 + vx * dv
        val y4 = y1 + vy * dv
        drawQuad(canvas, x1, y1, x2, y2, x3, y3, x4, y4, color)
    }
}
