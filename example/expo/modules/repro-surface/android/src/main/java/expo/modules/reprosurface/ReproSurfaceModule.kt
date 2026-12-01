package expo.modules.reprosurface

import android.content.Context
import android.graphics.Color
import android.graphics.Paint
import android.view.SurfaceHolder
import android.view.SurfaceView
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.views.ExpoView

class ReproSurfaceModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ReproSurface")
    View(ReproSurfaceView::class) {}
  }
}

class ReproSurfaceView(context: Context, appContext: AppContext) :
  ExpoView(context, appContext), SurfaceHolder.Callback {

  private val stripePaint = Paint().apply { color = Color.rgb(0x5C, 0xB6, 0xCC) }

  init {
    val surface = SurfaceView(context)
    surface.holder.addCallback(this)
    addView(surface, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
  }

  override fun surfaceCreated(holder: SurfaceHolder) {
    drawSurface(holder)
  }

  override fun surfaceChanged(holder: SurfaceHolder, format: Int, width: Int, height: Int) {
    drawSurface(holder)
  }

  override fun surfaceDestroyed(holder: SurfaceHolder) = Unit

  private fun drawSurface(holder: SurfaceHolder) {
    val canvas = holder.lockCanvas() ?: return
    try {
      canvas.drawColor(Color.rgb(0x83, 0xD8, 0xF2))
      val stripeWidth = maxOf(2f, canvas.width * 0.005f)
      for (column in 1..3) {
        val x = canvas.width * (column / 4f)
        canvas.drawRect(x, 0f, x + stripeWidth, canvas.height.toFloat(), stripePaint)
      }
    } finally {
      holder.unlockCanvasAndPost(canvas)
    }
  }
}
