package com.lodev09.truesheet.core

import android.annotation.SuppressLint
import android.graphics.Matrix
import android.view.InputDevice
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import com.facebook.react.uimanager.JSPointerDispatcher
import com.facebook.react.uimanager.JSTouchDispatcher
import com.facebook.react.uimanager.PointerEvents
import com.facebook.react.uimanager.ReactPointerEventsView
import com.facebook.react.uimanager.RootView
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.TouchTargetHelper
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

  // Whether JS has a target for the current touch stream
  private var hasJsTarget = false

  private val tempPoint = FloatArray(2)
  private val inverseMatrix = Matrix()
  private val childToRoot = Matrix()
  private var exploredDisabledView: View? = null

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
      val jsTarget = findJsTarget(ev)
      val child = findChild(this, ev.x, ev.y)
      // JS skips a disabled control and can pick a target beneath it, like a backdrop, but the
      // control covers that target: only the control's own ancestors may take the touch
      val coversJsTarget = child != null &&
        !child.isEnabled &&
        generateSequence(child.parent) { it.parent }.none { it === jsTarget }
      hasJsTarget = jsTarget != null && !coversJsTarget
      isHandlingStream = jsTarget != null || child != null
    }
    if (!isHandlingStream) return false
    // Over a disabled control with no JS target, the touch stops here instead of reaching the views beneath
    if (!hasJsTarget) return true
    return super.dispatchTouchEvent(ev)
  }

  // Disabled controls emit accessibility hover events but return false, so Android would also
  // dispatch to covered siblings. Route touch exploration directly while over a disabled control.
  override fun dispatchHoverEvent(event: MotionEvent): Boolean {
    val child = findChild(this, event.x, event.y)
    val action = event.actionMasked
    val next = child?.takeIf {
      !it.isEnabled && action != MotionEvent.ACTION_HOVER_EXIT && event.isFromSource(InputDevice.SOURCE_TOUCHSCREEN)
    }
    val previous = exploredDisabledView
    exploredDisabledView = next
    if (previous != null && previous !== next) {
      dispatchChildHover(previous, event, MotionEvent.ACTION_HOVER_EXIT)
    }
    val handled = super.dispatchHoverEvent(event)
    if (next != null) {
      if (previous !== next) dispatchChildHover(next, event, MotionEvent.ACTION_HOVER_ENTER)
      if (action == MotionEvent.ACTION_HOVER_MOVE) dispatchChildHover(next, event, action)
    }
    return handled || child != null
  }

  private fun dispatchChildHover(target: View, event: MotionEvent, action: Int) {
    childToRoot.reset()
    var view = target
    while (view !== this) {
      val parent = view.parent as? ViewGroup ?: return
      childToRoot.postConcat(view.matrix)
      childToRoot.postTranslate((view.left - parent.scrollX).toFloat(), (view.top - parent.scrollY).toFloat())
      view = parent
    }
    if (!childToRoot.invert(inverseMatrix)) return
    val local = MotionEvent.obtainNoHistory(event)
    local.action = action
    local.transform(inverseMatrix)
    try {
      target.dispatchGenericMotionEvent(local)
    } finally {
      local.recycle()
    }
  }

  // The path ends with this root, so a point that misses every child resolves to it
  private fun findJsTarget(ev: MotionEvent): View? {
    val target = TouchTargetHelper
      .findTargetPathAndCoordinatesForTouch(ev.x, ev.y, this, FloatArray(2))
      .firstNotNullOfOrNull { it.getView() }
    return target?.takeIf { it !== this }
  }

  // The topmost child Android dispatches the point to (visible or animating, real bounds without
  // hitSlop, each ancestor containing the point) that pointerEvents lets be a target. Unlike JS it
  // keeps disabled views: they still get the accessibility hover and cover the views beneath.
  private fun findChild(parent: ViewGroup, x: Float, y: Float): View? {
    var topTarget: View? = null
    var topZ = Float.NEGATIVE_INFINITY
    for (i in parent.childCount - 1 downTo 0) {
      val child = parent.getChildAt(i)
      if (child.visibility != View.VISIBLE && child.animation == null) continue
      if (topTarget != null && child.z <= topZ) continue

      var localX = x + parent.scrollX - child.left
      var localY = y + parent.scrollY - child.top
      if (!child.matrix.isIdentity) {
        if (!child.matrix.invert(inverseMatrix)) continue
        tempPoint[0] = localX
        tempPoint[1] = localY
        inverseMatrix.mapPoints(tempPoint)
        localX = tempPoint[0]
        localY = tempPoint[1]
      }

      if (localX < 0 || localX >= child.width || localY < 0 || localY >= child.height) continue

      val pointerEvents = (child as? ReactPointerEventsView)?.pointerEvents ?: PointerEvents.AUTO
      val descendant = if (child is ViewGroup && PointerEvents.canChildrenBeTouchTarget(pointerEvents)) {
        findChild(child, localX, localY)
      } else {
        null
      }
      topTarget = descendant ?: child.takeIf { PointerEvents.canBeTouchTarget(pointerEvents) } ?: continue
      topZ = child.z
    }
    return topTarget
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
    return exploredDisabledView != null || super.onHoverEvent(event)
  }

  override fun onHoverEvent(event: MotionEvent): Boolean {
    eventDispatcher?.let { jsPointerDispatcher.handleMotionEvent(event, it, false) }
    return exploredDisabledView != null || super.onHoverEvent(event)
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
