package com.lodev09.truesheet.core

import android.annotation.SuppressLint
import android.graphics.Matrix
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import com.facebook.react.uimanager.JSPointerDispatcher
import com.facebook.react.uimanager.JSTouchDispatcher
import com.facebook.react.uimanager.PointerEvents
import com.facebook.react.uimanager.ReactOverflowView
import com.facebook.react.uimanager.ReactPointerEventsView
import com.facebook.react.uimanager.RootView
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.TouchTargetHelper
import com.facebook.react.uimanager.ViewProps
import com.facebook.react.uimanager.events.EventDispatcher
import com.lodev09.truesheet.utils.TouchEventDeduper

interface TrueSheetOverlayRootViewDelegate {
  val eventDispatcher: EventDispatcher?
  fun overlayRootViewDidChangeSize(width: Int, height: Int)
}

/**
 * Window-level view hosting an overlay's children, attached to the activity's
 * content view above the sheet coordinators.
 *
 * Implements RootView to dispatch touches to JS. Touches that miss every child
 * fall through to the views beneath.
 */
@SuppressLint("ViewConstructor")
class TrueSheetOverlayRootView(private val reactContext: ThemedReactContext) :
  FrameLayout(reactContext),
  RootView {

  var delegate: TrueSheetOverlayRootViewDelegate? = null

  private val eventDispatcher: EventDispatcher?
    get() = delegate?.eventDispatcher

  private val jsTouchDispatcher = JSTouchDispatcher(this)
  private val jsPointerDispatcher = JSPointerDispatcher(this)
  private val touchDeduper = TouchEventDeduper()

  // Whether the current touch stream landed on a child
  private var isHandlingStream = false

  private val hoverPoint = FloatArray(2)
  private val hoverMatrix = Matrix()

  init {
    layoutParams = LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)

    // React children draw outside their bounds (shadows, overflow)
    clipChildren = false
    clipToPadding = false

    // Draws and receives touches above the sheet coordinators regardless of add order
    translationZ = OVERLAY_Z
  }

  // Children are measured and positioned by Fabric — a FrameLayout pass would stretch them to match_parent
  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    setMeasuredDimension(
      MeasureSpec.getSize(widthMeasureSpec),
      MeasureSpec.getSize(heightMeasureSpec)
    )
  }

  override fun onLayout(
    changed: Boolean,
    left: Int,
    top: Int,
    right: Int,
    bottom: Int
  ) {
  }

  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    super.onSizeChanged(w, h, oldw, oldh)
    delegate?.overlayRootViewDidChangeSize(w, h)
  }

  override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
    if (ev.actionMasked == MotionEvent.ACTION_DOWN) {
      isHandlingStream = hitsChild(ev)
    }
    if (!isHandlingStream) return false
    return super.dispatchTouchEvent(ev)
  }

  // Hover, as TalkBack's explore-by-touch sends it, stays here over a child, or it reaches the views
  // beneath and TalkBack moves its focus there
  override fun dispatchHoverEvent(event: MotionEvent): Boolean {
    val handled = super.dispatchHoverEvent(event)
    return handled || hoversChild(this, event.x, event.y)
  }

  // The path ends with this root, so a point that misses every child resolves to it
  private fun hitsChild(ev: MotionEvent): Boolean {
    val target = TouchTargetHelper
      .findTargetPathAndCoordinatesForTouch(ev.x, ev.y, this, FloatArray(2))
      .firstNotNullOfOrNull { it.getView() }
    return target != null && target !== this
  }

  // TouchTargetHelper's rules without hitSlop: Android hovers views by their real bounds, so a
  // control's slop must not hide a sibling or the views beneath from TalkBack
  private fun hoversChild(parent: ViewGroup, x: Float, y: Float): Boolean {
    for (i in parent.childCount - 1 downTo 0) {
      val child = parent.getChildAt(i)
      var localX = x + parent.scrollX - child.left
      var localY = y + parent.scrollY - child.top
      if (!child.matrix.isIdentity) {
        if (!child.matrix.invert(hoverMatrix)) continue
        hoverPoint[0] = localX
        hoverPoint[1] = localY
        hoverMatrix.mapPoints(hoverPoint)
        localX = hoverPoint[0]
        localY = hoverPoint[1]
      }

      val pointerEvents = (child as? ReactPointerEventsView)?.pointerEvents ?: PointerEvents.AUTO
      val inBounds = localX >= 0 && localX < child.width && localY >= 0 && localY < child.height
      if (inBounds && child.isEnabled && PointerEvents.canBeTouchTarget(pointerEvents)) return true

      if (child !is ViewGroup || !PointerEvents.canChildrenBeTouchTarget(pointerEvents)) continue
      val overflow = (child as? ReactOverflowView)?.overflow
      val clips = child.clipChildren || overflow == ViewProps.HIDDEN || overflow == ViewProps.SCROLL
      if ((inBounds || !clips) && hoversChild(child, localX, localY)) return true
    }
    return false
  }

  // ==================== RootView Implementation ====================

  override fun onInterceptTouchEvent(event: MotionEvent): Boolean {
    eventDispatcher?.let { dispatcher ->
      if (touchDeduper.shouldDispatch(event)) {
        jsTouchDispatcher.handleTouchEvent(event, dispatcher, reactContext)
      }
      jsPointerDispatcher.handleMotionEvent(event, dispatcher, true)
    }
    return super.onInterceptTouchEvent(event)
  }

  override fun requestDisallowInterceptTouchEvent(disallowIntercept: Boolean) {
    // Mirrors ReactSurfaceView: keep receiving onInterceptTouchEvent so
    // jsTouchDispatcher sees the gesture end, but forward the request up the tree.
    parent?.requestDisallowInterceptTouchEvent(disallowIntercept)
  }

  @SuppressLint("ClickableViewAccessibility")
  override fun onTouchEvent(event: MotionEvent): Boolean {
    eventDispatcher?.let { dispatcher ->
      if (touchDeduper.shouldDispatch(event)) {
        jsTouchDispatcher.handleTouchEvent(event, dispatcher, reactContext)
      }
      jsPointerDispatcher.handleMotionEvent(event, dispatcher, false)
    }
    super.onTouchEvent(event)
    return true
  }

  override fun onInterceptHoverEvent(event: MotionEvent): Boolean {
    eventDispatcher?.let { jsPointerDispatcher.handleMotionEvent(event, it, true) }
    return super.onHoverEvent(event)
  }

  override fun onHoverEvent(event: MotionEvent): Boolean {
    eventDispatcher?.let { jsPointerDispatcher.handleMotionEvent(event, it, false) }
    return super.onHoverEvent(event)
  }

  override fun onChildStartedNativeGesture(childView: View?, ev: MotionEvent) {
    eventDispatcher?.let { dispatcher ->
      jsTouchDispatcher.onChildStartedNativeGesture(ev, dispatcher)
      jsPointerDispatcher.onChildStartedNativeGesture(childView, ev, dispatcher)
    }
  }

  override fun onChildEndedNativeGesture(childView: View, ev: MotionEvent) {
    eventDispatcher?.let { jsTouchDispatcher.onChildEndedNativeGesture(ev, it) }
    jsPointerDispatcher.onChildEndedNativeGesture()
  }

  override fun handleException(t: Throwable) {
    reactContext.reactApplicationContext.handleException(RuntimeException(t))
  }

  companion object {
    private const val OVERLAY_Z = 1000f
  }
}
