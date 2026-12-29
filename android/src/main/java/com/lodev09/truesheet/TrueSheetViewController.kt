package com.lodev09.truesheet

import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Rect
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.view.MotionEvent
import android.view.PixelCopy
import android.view.View
import android.view.ViewGroup
import android.view.Window
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.widget.ImageView
import androidx.annotation.RequiresApi
import androidx.coordinatorlayout.widget.CoordinatorLayout
import androidx.core.graphics.ColorUtils
import androidx.core.graphics.createBitmap
import androidx.core.view.doOnLayout
import androidx.core.view.isNotEmpty
import com.facebook.react.R
import com.facebook.react.uimanager.JSPointerDispatcher
import com.facebook.react.uimanager.JSTouchDispatcher
import com.facebook.react.uimanager.PixelUtil.dpToPx
import com.facebook.react.uimanager.PixelUtil.pxToDp
import com.facebook.react.uimanager.RootView
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.events.EventDispatcher
import com.facebook.react.util.RNLog
import com.facebook.react.views.view.ReactViewGroup
import com.google.android.material.bottomsheet.BottomSheetBehavior
import com.lodev09.truesheet.core.AccessibilityOptions
import com.lodev09.truesheet.core.GrabberOptions
import com.lodev09.truesheet.core.TrueSheetBlurStyle
import com.lodev09.truesheet.core.TrueSheetBottomSheetBehavior
import com.lodev09.truesheet.core.TrueSheetBottomSheetView
import com.lodev09.truesheet.core.TrueSheetBottomSheetViewDelegate
import com.lodev09.truesheet.core.TrueSheetCoordinatorLayout
import com.lodev09.truesheet.core.TrueSheetCoordinatorLayoutDelegate
import com.lodev09.truesheet.core.TrueSheetDetentCalculator
import com.lodev09.truesheet.core.TrueSheetDetentCalculatorDelegate
import com.lodev09.truesheet.core.TrueSheetDimView
import com.lodev09.truesheet.core.TrueSheetDimViewDelegate
import com.lodev09.truesheet.core.TrueSheetDismissThreshold
import com.lodev09.truesheet.core.TrueSheetKeyboardObserver
import com.lodev09.truesheet.core.TrueSheetKeyboardObserverDelegate
import com.lodev09.truesheet.core.TrueSheetStackManager
import com.lodev09.truesheet.utils.Insets
import com.lodev09.truesheet.utils.KeyboardUtils
import com.lodev09.truesheet.utils.ScreenMetrics
import com.lodev09.truesheet.utils.ScreenUtils
import com.lodev09.truesheet.utils.TouchEventDeduper
import com.lodev09.truesheet.utils.isDarkMode
import kotlin.math.roundToInt

// =============================================================================
// MARK: - Data Types & Delegate Protocol
// =============================================================================

data class DetentInfo(val index: Int, val position: Float)

interface TrueSheetViewControllerDelegate {
  val eventDispatcher: EventDispatcher?
  fun findRootContainerView(): ViewGroup?
  fun viewControllerWillPresent(index: Int, position: Float, detent: Float)
  fun viewControllerDidPresent(index: Int, position: Float, detent: Float)
  fun viewControllerWillDismiss()
  fun viewControllerDidDismiss(parent: TrueSheetView?)
  fun viewControllerDidAttemptDismiss()
  fun viewControllerDidChangeDetent(index: Int, position: Float, detent: Float)
  fun viewControllerDidDragBegin(index: Int, position: Float, detent: Float)
  fun viewControllerDidDragChange(index: Int, position: Float, detent: Float)
  fun viewControllerDidDragEnd(index: Int, position: Float, detent: Float)
  fun viewControllerDidChangePosition(index: Float, position: Float, detent: Float, realtime: Boolean)
  fun viewControllerDidChangeSize(width: Int, height: Int)
  fun viewControllerWillFocus()
  fun viewControllerDidFocus()
  fun viewControllerWillBlur()
  fun viewControllerDidBlur()
  fun viewControllerDidChangeVisibility(visible: Boolean)
}

// =============================================================================
// MARK: - TrueSheetViewController
// =============================================================================

/**
 * Controls the presentation and behavior of a bottom sheet.
 *
 * Uses CoordinatorLayout with BottomSheetBehavior to manage the sheet within the activity window,
 * enabling touch pass-through to underlying views. Handles detent configuration, drag interactions,
 * keyboard avoidance, dimmed backgrounds, back button, and lifecycle events for stacked sheets.
 */
enum class TrueSheetPlacement {
  AUTOMATIC,
  LEADING,
  CENTER,
  TRAILING;

  companion object {
    fun fromString(value: String?): TrueSheetPlacement =
      when (value) {
        "leading" -> LEADING
        "center" -> CENTER
        "trailing" -> TRAILING
        else -> AUTOMATIC
      }
  }
}

enum class TrueSheetInsetAdjustment {
  AUTOMATIC,
  NEVER;

  companion object {
    fun fromString(value: String?): TrueSheetInsetAdjustment =
      when (value) {
        "never" -> NEVER
        else -> AUTOMATIC
      }
  }
}

@SuppressLint("ClickableViewAccessibility", "ViewConstructor")
class TrueSheetViewController(private val reactContext: ThemedReactContext) :
  ReactViewGroup(reactContext),
  RootView,
  TrueSheetDetentCalculatorDelegate,
  TrueSheetDimViewDelegate,
  TrueSheetCoordinatorLayoutDelegate,
  TrueSheetBottomSheetViewDelegate {

  companion object {
    const val DEFAULT_DIM_OPACITY = 0.5f
    private const val MAX_DIM_BLUR_RADIUS = 50 // dp, at dimOpacity 1
    private const val DEFAULT_MAX_WIDTH = 640 // dp
    private const val DEFAULT_CORNER_RADIUS = 16 // dp
    private const val DEFAULT_PLACEMENT_OFFSET = 16 // dp
    private const val TRANSLATE_ANIMATION_DURATION = 200L
    private const val DISMISS_DURATION = 200L
    private const val SCREEN_FADE_DURATION = 150L

    // Mirrors BottomSheetBehavior.HIDE_THRESHOLD — how far past the lowest stop,
    // as a fraction of its height, a release hides a dismissible sheet
    private const val HIDE_THRESHOLD = 0.5f
  }

  // =============================================================================
  // MARK: - Types
  // =============================================================================

  private sealed class InteractionState {
    data object Idle : InteractionState()
    data class Dragging(val startTop: Int) : InteractionState()
    data object Reconfiguring : InteractionState()
  }

  // =============================================================================
  // MARK: - Properties
  // =============================================================================

  var delegate: TrueSheetViewControllerDelegate? = null

  // CoordinatorLayout components (replaces DialogFragment)
  internal var sheetView: TrueSheetBottomSheetView? = null
  internal var coordinatorLayout: TrueSheetCoordinatorLayout? = null
  private var dimView: TrueSheetDimView? = null
  private var parentDimView: TrueSheetDimView? = null

  // Presentation State
  var isPresented = false
    private set

  var isSheetVisible = false
    private set

  var currentDetentIndex: Int = -1
    private set

  // Target detent index during an in-flight resize animation. -1 when idle.
  // Used by setupSheetDetents so a layout-driven reconfigure during the
  // animation doesn't snap the sheet back to the stale currentDetentIndex.
  private var pendingDetentIndex: Int = -1

  // A detents change during a resize or reconfigure settle shifted the index
  // without reporting it — the settle reports it once it lands
  private var hasUnreportedDetentChange = false

  private val isSettlingInPlace: Boolean
    get() = !isBeingDismissed && pendingDetentIndex >= 0 && pendingDetentIndex == currentDetentIndex

  private var interactionState: InteractionState = InteractionState.Idle

  // A content/header/footer size change arrived mid-drag — reconfiguring then
  // would reset behavior state and kill the gesture, so it's applied on settle.
  private var hasPendingSizeChange = false

  // Root insets keep the old configuration's values until the next layout
  // pass, so a rotation's size and position updates wait for it.
  private var hasPendingConfigurationChange = false
  internal var isBeingDismissed = false
    private set
  var wasHiddenByScreen = false
  private var shouldAnimatePresent = false
  private var isPresentAnimating = false
  private var isPresentFinished = false

  internal var isAwaitingPresentLayout = false
    private set

  private var lastStateWidth: Int = 0
  private var lastStateHeight: Int = 0
  private var lastEmittedPositionPx: Int = -1

  // Keyboard State
  private var detentIndexBeforeKeyboard: Int = -1
  private var isHandlingKeyboard = false
  private var isKeyboardDismissProgrammatic = false

  // The keyboard hid under a touch (e.g. keyboardDismissMode="on-drag") — the
  // keyboard stops stay until it lifts. Settling or moving the stops under a
  // scrolling finger makes the behavior's nested pre-scroll snap the sheet and
  // jump the content. currentDetentIndex holds the restore target until the
  // reconfigure consumes it. An explicit resize can still replace that target.
  private var isKeyboardSettleDeferred = false

  // Sheet top when a keyboard-floor drag was released; -1 once the settle target is known
  private var keyboardSettleStartTop = -1

  // Where the sheet was drawn and how tall the keyboard was when it started
  // showing; -1 once the sheet rests at the keyboard detent (see followKeyboard)
  private var keyboardShowStartTop = -1
  private var keyboardShowStartHeight = 0

  // How far the sheet is drawn from its top while it follows the keyboard in
  private var keyboardFollowOffset = 0

  // The absolute footer was riding the sheet below its keyboard-lifted first
  // detent when the keyboard started hiding (see positionFooter)
  private var footerRidesKeyboardOut = false

  private var focusedViewBeforeBlur: View? = null

  // The keyboard was up for focusedViewBeforeBlur, so restoring it shows the keyboard again
  private var restoresKeyboard = false

  // Promises
  var presentPromise: (() -> Unit)? = null
  var resizePromise: (() -> Unit)? = null
  var dismissPromise: (() -> Unit)? = null

  // For stacked sheets
  var parentSheetView: TrueSheetView? = null

  // Helper Objects
  private var keyboardObserver: TrueSheetKeyboardObserver? = null
  internal val detentCalculator = TrueSheetDetentCalculator(reactContext).apply {
    delegate = this@TrueSheetViewController
  }

  // Touch Dispatchers
  private val jsTouchDispatcher = JSTouchDispatcher(this)
  private val jsPointerDispatcher = JSPointerDispatcher(this)
  private val touchDeduper = TouchEventDeduper()

  private val eventDispatcher
    get() = delegate?.eventDispatcher

  // Detent Configuration
  override var maxContentHeight: Int? = null
  override var maxContentWidth: Int? = null
  override var placement: TrueSheetPlacement = TrueSheetPlacement.AUTOMATIC
  override var placementOffset: Int = DEFAULT_PLACEMENT_OFFSET.dpToPx().toInt()
  override var detents: MutableList<Double> = mutableListOf(0.5, 1.0)
    set(value) {
      val oldDetents = field
      field = value
      if (value != oldDetents) keepDetentIndices(oldDetents)
    }

  // The behavior keeps the stops of these until the next reconfigure
  private var configuredDetents: List<Double> = emptyList()

  // Appearance Configuration
  var dimmed = true
  var dimmedDetentIndex = 0
  var dimColor: Int = Color.BLACK
  var dimOpacity: Float = DEFAULT_DIM_OPACITY

  // Blur style name shared with iOS. Non-null blurs the views behind the sheet instead of tinting them.
  var dimBlur: TrueSheetBlurStyle? = null
  var dimBlurRadius = 0f
    private set
  private var dimBlurAnimator: ValueAnimator? = null
  private var dimProgress = 0f
  override var grabber: Boolean = true
  override var grabberOptions: GrabberOptions? = null
  override var accessibilityOptions: AccessibilityOptions? = null
  var backgroundColor: Int? = null
  var detentBackgrounds: List<Int?> = emptyList()
  private var displayedBackgroundIndex = 0
  private var backgroundAnimator: ValueAnimator? = null
  private var targetBackgroundColor: Int? = null
  override var sheetBackgroundColor: Int? = null
    private set
  var insetAdjustment: TrueSheetInsetAdjustment = TrueSheetInsetAdjustment.AUTOMATIC

  var scrollableOptions: ScrollableOptions? = null
    set(value) {
      field = value
      behavior?.scrollingExpandsSheet = value?.scrollingExpandsSheet ?: true
    }

  // React tag of the user-provided scrollable within the content (see the scrollableRef prop)
  var scrollableHandle: Int = -1

  override var sheetCornerRadius: Float = DEFAULT_CORNER_RADIUS.dpToPx()
    set(value) {
      field = if (value < 0) DEFAULT_CORNER_RADIUS.dpToPx() else value
      if (isPresented) sheetView?.setupBackground()
    }

  override var sheetElevation: Float = -1f
    set(value) {
      field = value
      if (isPresented) sheetView?.setupElevation()
    }

  var dismissible: Boolean = true
    set(value) {
      field = value
      // Applied by finishPresent: Material lifts a still-hidden sheet to collapsed without a settle
      if (isPresentFinished) behavior?.isHideable = value
    }

  override var draggable: Boolean = true
    set(value) {
      field = value
      behavior?.isDraggable = value
      if (isPresented) sheetView?.setupGrabber()
    }

  var dismissThreshold: TrueSheetDismissThreshold = TrueSheetDismissThreshold.HALF
    set(value) {
      field = value
      behavior?.dismissThreshold = value
    }

  // =============================================================================
  // MARK: - Computed Properties
  // =============================================================================

  // Behavior
  private val behavior: TrueSheetBottomSheetBehavior<TrueSheetBottomSheetView>?
    get() = sheetView?.behavior

  internal val containerView: TrueSheetContainerView?
    get() = if (this.isNotEmpty()) getChildAt(0) as? TrueSheetContainerView else null

  // Screen Measurements
  // Cached per layout/configuration pass — the WindowManager and
  // rootWindowInsets queries behind these allocate (and can make a binder
  // call), and they're read many times per animation frame (position
  // emission, detent interpolation, stacked sheet sync)
  private var cachedScreenMetrics: ScreenMetrics? = null
  private var cachedInsets: Insets? = null

  private fun invalidateScreenMetrics() {
    cachedScreenMetrics = null
    cachedInsets = null
  }

  private val screenMetrics: ScreenMetrics
    get() = cachedScreenMetrics ?: ScreenUtils.getScreenMetrics(reactContext).also { cachedScreenMetrics = it }

  // Matches useWindowDimensions
  override val screenHeight: Int
    get() = screenMetrics.height

  val screenWidth: Int
    get() = screenMetrics.width

  // The space the sheet lives in: the root container the coordinator fills —
  // the whole window with edge-to-edge, the area between the system bars
  // without it. Window height until the coordinator is laid out.
  override val coordinatorHeight: Int
    get() = coordinatorLayout?.height?.takeIf { it > 0 } ?: screenMetrics.realHeight

  private val insets: Insets
    get() = cachedInsets ?: ScreenUtils.getInsets(reactContext).also { cachedInsets = it }

  // Content Measurements
  // Cached values used during dismiss when container is unmounted
  private var cachedContentHeight: Int = 0
  private var cachedHeaderHeight: Int = 0
  private var cachedFooterHeight: Int = 0
  private var cachedPeekContentHeight: Int = 0

  override val contentHeight: Int
    get() = containerView?.contentHeight ?: cachedContentHeight

  override val headerHeight: Int
    get() = containerView?.headerHeight ?: cachedHeaderHeight

  override var absoluteHeader: Boolean = false

  override val footerHeight: Int
    get() = containerView?.footerHeight ?: cachedFooterHeight

  override var absoluteFooter: Boolean = false

  override val footerInsetAdjustment: Boolean
    get() = absoluteFooter && scrollableHandle > 0 && scrollableOptions?.contentInsetAdjustment?.footer != false

  override val footerKeyboardAdjustment: Boolean
    get() = if (absoluteFooter) footerInsetAdjustment else scrollableHandle > 0

  override val peekContentHeight: Int
    get() = containerView?.peekContentHeight ?: cachedPeekContentHeight

  // Insets
  // Insets are window-wide. Keep applying them through blur and scroll commits until the keyboard hides.
  override val keyboardInset: Int
    get() = if (isHandlingKeyboard) keyboardObserver?.targetHeight ?: 0 else 0

  // Current animated keyboard height for positioning
  private val currentKeyboardInset: Int
    get() = if (isHandlingKeyboard) keyboardObserver?.currentHeight ?: 0 else 0

  private val isKeyboardTransitioning: Boolean
    get() = isHandlingKeyboard && keyboardObserver?.isTransitioning == true

  // The footer slides every frame until the sheet and keyboard come to rest
  private val isSheetMoving: Boolean
    get() = isPresentAnimating ||
      isKeyboardTransitioning ||
      behavior?.state == BottomSheetBehavior.STATE_DRAGGING ||
      behavior?.state == BottomSheetBehavior.STATE_SETTLING

  // Keyboard is up or animating — detents are (or are about to be) keyboard-shifted
  val isKeyboardActive: Boolean
    get() = keyboardInset > 0 || isKeyboardTransitioning

  // While the keyboard holds the sheet up, the keyboard-free first detent is the
  // collapsed stop — landing there dismisses the keyboard, and (when dismissible)
  // dragging more than half its height below it hides the sheet too, like iOS.
  override val hasKeyboardFloor: Boolean
    get() = keyboardInset > 0

  // The detent JS last heard about — the keyboard expansion is never reported
  val knownDetentIndex: Int
    get() = if (detentIndexBeforeKeyboard >= 0) detentIndexBeforeKeyboard else currentDetentIndex

  fun isFocusedViewWithinSheet(): Boolean {
    val sheet = sheetView ?: return false
    return keyboardObserver?.isFocusedViewWithinSheet(sheet) ?: false
  }

  val bottomInset: Int
    get() = if (edgeToEdgeEnabled) insets.bottom else 0

  override val topInset: Int
    get() = if (edgeToEdgeEnabled) insets.top else 0

  override val contentBottomInset: Int
    get() = if (insetAdjustment == TrueSheetInsetAdjustment.AUTOMATIC) bottomInset else 0

  @Suppress("KotlinConstantConditions", "SimplifyBooleanWithConstants")
  private val edgeToEdgeEnabled: Boolean
    get() {
      val defaultEnabled = Build.VERSION.SDK_INT >= 36
      return BuildConfig.EDGE_TO_EDGE_ENABLED || defaultEnabled
    }

  // Sheet State
  val isSettling: Boolean
    get() = behavior?.state == BottomSheetBehavior.STATE_SETTLING

  val isExpanded: Boolean
    get() {
      val sheetTop = sheetView?.top ?: return false
      return sheetTop <= topInset
    }

  val currentTranslationY: Int
    get() = sheetView?.translationY?.toInt() ?: 0

  // Where the sheet is drawn. Resized behind a shorter child, it can end up past the screen bottom.
  private fun getVisibleTop(sheet: View): Int = minOf(sheet.top + sheet.translationY.toInt(), coordinatorHeight)

  override val isTopmostSheet: Boolean
    get() {
      val hostView = delegate as? TrueSheetView ?: return true
      return TrueSheetStackManager.isTopmostSheet(hostView)
    }

  private val dimViews: List<TrueSheetDimView>
    get() = listOfNotNull(dimView, parentDimView)

  val isDimmedAtCurrentDetent: Boolean
    get() = isDimmedAtDetentIndex(currentDetentIndex)

  fun isDimmedAtDetentIndex(index: Int): Boolean = dimmed && index >= dimmedDetentIndex

  // =============================================================================
  // MARK: - Sheet Creation & Cleanup
  // =============================================================================

  fun createSheet() {
    // Cached before the window had its insets, or before a rotation, they'd be stale
    invalidateScreenMetrics()

    if (coordinatorLayout != null) return

    // Create coordinator layout
    coordinatorLayout = TrueSheetCoordinatorLayout(reactContext).apply {
      delegate = this@TrueSheetViewController
    }

    sheetView = TrueSheetBottomSheetView(reactContext).apply {
      delegate = this@TrueSheetViewController
    }
  }

  private fun cleanupSheet() {
    cleanupKeyboardObserver()
    backgroundAnimator?.cancel()
    backgroundAnimator = null
    targetBackgroundColor = null
    sheetView?.animate()?.cancel()

    // Cleanup dim views
    applyDimBlur(0f, animated = false)
    dimView?.detach()
    dimView = null
    parentDimView?.detach()
    parentDimView = null

    // Cleanup snapshot
    removeSheetSnapshot()

    // Detach content from sheet
    sheetView?.removeView(this)

    containerView?.cleanupKeyboardHandler()
    coordinatorLayout = null
    sheetView = null
    laidOutSheetFrame.setEmpty()

    interactionState = InteractionState.Idle
    hasPendingSizeChange = false
    hasPendingConfigurationChange = false
    isBeingDismissed = false
    isPresented = false
    isSheetVisible = false
    wasHiddenByScreen = false
    cachedContentHeight = 0
    cachedHeaderHeight = 0
    isPresentAnimating = false
    isPresentFinished = false
    isAwaitingPresentLayout = false
    lastEmittedPositionPx = -1
    detentIndexBeforeKeyboard = -1
    pendingDetentIndex = -1
    hasUnreportedDetentChange = false
    isKeyboardDismissProgrammatic = false
    isKeyboardSettleDeferred = false
    focusedViewBeforeBlur = null
    shouldAnimatePresent = true
  }

  private var snapshotView: View? = null

  fun createSheetSnapshot() {
    if (!isPresented || snapshotView != null) return
    val sheet = sheetView ?: return
    if (sheet.width <= 0 || sheet.height <= 0) return

    // Fabric removes a view's descendants before the view itself, so an unmounting sheet is already
    // empty here. The last frame on the surface still has its content.
    val window = reactContext.currentActivity?.window
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && window != null && sheet.rootView === window.decorView) {
      createSnapshotFromLastFrame(sheet, window)
      return
    }

    val bitmap = createBitmap(sheet.width, sheet.height)
    val canvas = Canvas(bitmap)
    sheet.draw(canvas)

    val snapshot = ImageView(reactContext).apply {
      setImageBitmap(bitmap)
      layoutParams = LayoutParams(sheet.width, sheet.height)
    }

    sheet.addView(snapshot, 0)
    snapshotView = snapshot
  }

  @RequiresApi(Build.VERSION_CODES.O)
  private fun createSnapshotFromLastFrame(sheet: ViewGroup, window: Window) {
    val location = IntArray(2)
    sheet.getLocationInWindow(location)
    val (left, top) = location
    val visible = Rect(left, top, left + sheet.width, top + sheet.height)
    if (!visible.intersect(0, 0, window.decorView.width, window.decorView.height)) return

    val bitmap = createBitmap(visible.width(), visible.height())
    val snapshot = ImageView(reactContext).apply {
      setImageBitmap(bitmap)
      layoutParams = LayoutParams(visible.width(), visible.height())
      translationX = (visible.left - left).toFloat()
      translationY = (visible.top - top).toFloat()
    }

    try {
      PixelCopy.request(
        window,
        visible,
        bitmap,
        { result ->
          when {
            result == PixelCopy.SUCCESS -> snapshot.invalidate()
            snapshotView === snapshot -> removeSheetSnapshot()
          }
        },
        Handler(Looper.getMainLooper())
      )
    } catch (_: IllegalArgumentException) {
      // The window hasn't drawn a frame yet
      return
    }

    sheet.addView(snapshot, 0)
    snapshotView = snapshot
  }

  fun removeSheetSnapshot() {
    snapshotView?.let {
      (it as? ImageView)?.setImageDrawable(null)
      sheetView?.removeView(it)
    }
    snapshotView = null
  }

  // =============================================================================
  // MARK: - TrueSheetCoordinatorLayout.Delegate
  // =============================================================================

  private val laidOutSheetFrame = Rect()

  override fun coordinatorLayoutDidLayout(changed: Boolean) {
    if (changed) invalidateScreenMetrics()

    if (isPresented && changed) {
      setupSheetDetentsForSizeChange()
    }

    // A layout can move the sheet without a settle (e.g. a placement change), uncovering
    // or covering the sheets below it
    sheetView?.let { sheet ->
      val frame = Rect(sheet.left, sheet.top, sheet.right, sheet.bottom)
      if (frame != laidOutSheetFrame) {
        laidOutSheetFrame.set(frame)
        if (isPresentFinished && !isBeingDismissed) TrueSheetStackManager.updateBackgroundAccessibility()
      }

      // No slide frames report that move. A rotation reports its own below.
      if (isPresentFinished &&
        !isBeingDismissed &&
        !isSettling &&
        interactionState !is InteractionState.Dragging &&
        !hasPendingConfigurationChange
      ) {
        emitChangePositionDelegate(getVisibleTop(sheet))
      }
    }

    if (hasPendingConfigurationChange) {
      hasPendingConfigurationChange = false
      // After the settle the size change posted, which reports its own frames
      post {
        if (!isPresented || isSettling || interactionState is InteractionState.Dragging) return@post
        sheetView?.let { emitChangePositionDelegate(it.top, realtime = false) }
      }
    }
  }

  override fun coordinatorLayoutDidChangeConfiguration() {
    invalidateScreenMetrics()
    if (!isPresented) return

    sheetView?.updateGravity()
    updateBehaviorMaxWidth()
    hasPendingConfigurationChange = true
  }

  override fun findScrollView(): ViewGroup? = containerView?.contentView?.findScrollView()
  override fun findSheetView(): TrueSheetBottomSheetView? = sheetView

  override fun coordinatorLayoutDidPullDown(overdragPx: Int, keyboardWasVisible: Boolean) {
    if (!isPresented || dismissible || !draggable) return
    val sheet = sheetView ?: return

    // Only a pull clamped at the lowest stop is a blocked drag-to-dismiss — a
    // child that swallowed the gesture higher up isn't
    val lowestTop = detentCalculator.getLowestSheetTop()
    if (sheet.top < lowestTop) return

    if (keyboardWasVisible) {
      // A sheet that couldn't move at all (first detent already full height) never
      // began a drag, so the keyboard is still up — dismiss it here
      if (hasKeyboardFloor && !isKeyboardDismissProgrammatic) commitDetentAndDismissKeyboard(0, sheet)

      // Past the floor by the distance that would hide a dismissible sheet, like iOS
      val floorHeight = coordinatorHeight - lowestTop
      if (overdragPx < floorHeight * HIDE_THRESHOLD) return
    }

    delegate?.viewControllerDidAttemptDismiss()
  }

  override fun coordinatorLayoutDidEndTouch() {
    // A settle still running reconfigures once it lands (see handleStateSettled)
    if (!isKeyboardSettleDeferred || isSettling) return
    isKeyboardSettleDeferred = false
    setupSheetDetentsForSizeChange()
  }

  // =============================================================================
  // MARK: - TrueSheetDimViewDelegate
  // =============================================================================

  override fun dimViewDidTap() {
    val hostView = delegate as? TrueSheetView ?: return

    val children = TrueSheetStackManager.getSheetsAbove(hostView)
    val topmostChild = children.firstOrNull()?.viewController

    // If topmost child is dimmed, only handle that child
    if (topmostChild?.isDimmedAtCurrentDetent == true) {
      if (topmostChild.dismissible) {
        topmostChild.dismiss(animated = true)
      }
      return
    }

    // Pass through to parent - dismiss all if possible
    val allDismissible = dismissible && children.all { it.viewController.dismissible }
    if (allDismissible) {
      children.forEach { it.viewController.dismiss(animated = true) }
    }

    if (dismissible) {
      dismiss(animated = true)
    } else if (parentSheetView == null && isDimmedAtCurrentDetent && dimmedDetentIndex > 0) {
      setStateForDetentIndex(dimmedDetentIndex - 1)
    }
  }

  // =============================================================================
  // MARK: - TrueSheetBottomSheetViewDelegate - Grabber Tap
  // =============================================================================

  override fun bottomSheetViewDidTapGrabber() {
    val nextIndex = (currentDetentIndex + 1) % detents.size
    if (nextIndex == 0 && detents.size == 1) {
      if (dismissible) {
        dismiss(animated = true)
      } else {
        delegate?.viewControllerDidAttemptDismiss()
      }
    } else {
      resize(nextIndex)
    }
  }

  override fun bottomSheetViewDidAccessibilityIncrement() {
    if (currentDetentIndex < detents.size - 1) {
      resize(currentDetentIndex + 1)
    }
  }

  override fun bottomSheetViewDidAccessibilityDecrement() {
    if (currentDetentIndex > 0) {
      resize(currentDetentIndex - 1)
    } else if (dismissible) {
      dismiss(animated = true)
    } else {
      delegate?.viewControllerDidAttemptDismiss()
    }
  }

  // =============================================================================
  // MARK: - BottomSheetCallback
  // =============================================================================

  private val sheetCallback = object : BottomSheetBehavior.BottomSheetCallback() {
    override fun onStateChanged(sheetView: View, newState: Int) {
      handleStateChanged(sheetView, newState)
    }

    override fun onSlide(sheetView: View, slideOffset: Float) {
      handleSlide(sheetView)
    }
  }

  private fun handleStateChanged(sheetView: View, newState: Int) {
    if (newState == BottomSheetBehavior.STATE_HIDDEN) {
      if (isBeingDismissed) return
      isBeingDismissed = true
      dismissKeyboard()
      emitWillDismissEvents()
      finishDismiss()
      return
    }

    // The slide-out owns the sheet now — a present settle landing mid-dismiss must not finish the present
    if (!isPresented || isBeingDismissed) return

    when (newState) {
      BottomSheetBehavior.STATE_DRAGGING -> handleDragBegin(sheetView)

      BottomSheetBehavior.STATE_SETTLING -> handleSettling(sheetView)

      BottomSheetBehavior.STATE_EXPANDED,
      BottomSheetBehavior.STATE_COLLAPSED,
      BottomSheetBehavior.STATE_HALF_EXPANDED -> handleStateSettled(sheetView, newState)

      else -> {}
    }
  }

  private fun handleSlide(sheetView: View) {
    // Skip during dismiss animation
    if (isBeingDismissed) return

    val behavior = behavior ?: return

    followKeyboard(sheetView)
    val sheetTop = sheetView.top + keyboardFollowOffset

    if (interactionState is InteractionState.Dragging || pendingDetentIndex >= 0) {
      updateStateDimensionsForPosition(sheetTop)
    }

    when (behavior.state) {
      BottomSheetBehavior.STATE_DRAGGING -> handleDragChange(sheetView)

      BottomSheetBehavior.STATE_SETTLING -> {
        handleDragChange(sheetView)
        dismissKeyboardForSettleTarget(sheetView)
      }

      else -> { }
    }

    emitChangePositionDelegate(getVisibleTop(sheetView))

    // Drive the parent's stack translation from our actual frame position —
    // an independently-timed animation lags behind (e.g. auto detent shrink)
    // and reveals the parent above this sheet's top edge. Skipped while
    // dragging so the parent stays put during drag-to-dismiss, and while the
    // keyboard is active so growing for it doesn't move the parent (like iOS).
    if (!isPresentAnimating && interactionState !is InteractionState.Dragging && !isKeyboardActive) {
      syncParentTranslation(sheetTop)
    }

    // Position on every slide frame — during keyboard transitions the IME
    // animation callbacks are sparser than the sheet's settle frames, and the
    // footer rides the sheet between them, jittering against the keyboard.
    // positionFooter derives from current state, so double-driving it with
    // keyboardDidChangeHeight is harmless.
    positionFooter()

    if (!isKeyboardTransitioning) {
      updateDimAmount(sheetTop)
    }
  }

  private fun handleStateSettled(sheetView: View, newState: Int) {
    followKeyboard(sheetView)

    // The settle's last slide frame has positioned the footer
    containerView?.footerView?.syncTranslationState()

    if (interactionState is InteractionState.Reconfiguring) {
      // A keyboard reconfigure onto the stop the present slide just reached settles here, and no
      // settle follows it — finish the present once the reconfigure is done
      if (isPresentAnimating) post { finishPresentSettledByReconfigure() }
      return
    }

    // A release already at a stop settles without a slide frame
    keyboardSettleStartTop = -1

    // Sheet has reached a stable state — any in-flight resize target is now stale,
    // whether settled at the target, interrupted by drag, or superseded.
    val requestedIndex = pendingDetentIndex
    pendingDetentIndex = -1

    val index = getDetentIndexForState(newState) ?: run {
      // Unmapped settle — end any drag anyway so deferred size changes aren't
      // dropped forever (a leaked Dragging state skips every reconfigure)
      if (interactionState is InteractionState.Dragging) {
        interactionState = InteractionState.Idle
      }
      flushPendingSizeChange()
      return
    }
    val position = getPositionDpForView(sheetView)
    val detentInfo = DetentInfo(index, position)

    // Handle present animation completion
    if (isPresentAnimating) {
      finishPresentAnimation()
      return
    }

    val wasDragging = interactionState is InteractionState.Dragging

    when (interactionState) {
      is InteractionState.Dragging -> {
        val detent = detentCalculator.getDetentValueForIndex(detentInfo.index)
        delegate?.viewControllerDidDragEnd(detentInfo.index, detentInfo.position, detent)

        // Skip detent change if keyboard inset is still active — the keyboard floor
        // landing below commits the detent instead.
        if (keyboardInset == 0) {
          val changed = detentInfo.index != knownDetentIndex || hasUnreportedDetentChange
          detentIndexBeforeKeyboard = -1
          if (detentInfo.index != currentDetentIndex) {
            currentDetentIndex = detentInfo.index
            setupDimmedBackground()
          }
          if (changed) {
            hasUnreportedDetentChange = false
            delegate?.viewControllerDidChangeDetent(detentInfo.index, detentInfo.position, detent)
            this@TrueSheetViewController.sheetView?.updateGrabberAccessibilityValue(detentInfo.index, detents.size)
          }
        }

        interactionState = InteractionState.Idle
      }

      else -> {
        val reportsHeldChange = hasUnreportedDetentChange && detentIndexBeforeKeyboard < 0
        // The keyboard commits its detent up front. An older settle can land before the posted
        // one starts, and must not take it back.
        val isSuperseded = detentIndexBeforeKeyboard >= 0 && behavior?.isSettlePosted == true
        val acceptsSettle = !isSuperseded && (!isKeyboardSettleDeferred || detentInfo.index == requestedIndex)
        if (acceptsSettle && (detentInfo.index != currentDetentIndex || reportsHeldChange)) {
          currentDetentIndex = detentInfo.index
          if (!isKeyboardTransitioning) {
            hasUnreportedDetentChange = false
            val detent = detentCalculator.getDetentValueForIndex(detentInfo.index)
            delegate?.viewControllerDidChangeDetent(detentInfo.index, detentInfo.position, detent)
          }
          this@TrueSheetViewController.sheetView?.updateGrabberAccessibilityValue(detentInfo.index, detents.size)
        }
      }
    }

    if (hasKeyboardFloor && wasDragging && newState != BottomSheetBehavior.STATE_EXPANDED) {
      // Dragged down onto a keyboard-free stop (the floor or the keyboard detent) —
      // dismiss the keyboard and commit that detent. keyboardWillHide reconfigures
      // the detents (and the container) to it.
      commitDetentAndDismissKeyboard(index, sheetView)
    } else if (!isKeyboardSettleDeferred) {
      // Deferred, the container keeps the visible height the slide left it at
      updateStateDimensions()
    }

    if (!isKeyboardTransitioning) {
      updateDimAmount(animated = true)
    }

    TrueSheetStackManager.updateBackgroundAccessibility()

    if (coordinatorLayout?.isTouchingSheet != true) coordinatorLayoutDidEndTouch()
    flushPendingSizeChange()
  }

  private fun flushPendingSizeChange() {
    if (!hasPendingSizeChange) return
    hasPendingSizeChange = false
    setupSheetDetentsForSizeChange()
  }

  // =============================================================================
  // MARK: - Screen Visibility
  // =============================================================================

  private fun setSheetVisibility(visible: Boolean) {
    coordinatorLayout?.visibility = if (visible) VISIBLE else GONE
    dimViews.forEach { it.visibility = if (visible) VISIBLE else INVISIBLE }
  }

  internal fun hideForScreen() {
    val sheet = sheetView ?: run {
      RNLog.e(reactContext, "TrueSheet: sheetView is null in hideForScreen")
      return
    }

    isSheetVisible = false
    wasHiddenByScreen = true
    TrueSheetStackManager.updateBackgroundAccessibility()
    delegate?.viewControllerDidChangeVisibility(false)
    dimViews.forEach { it.animate().alpha(0f).setDuration(SCREEN_FADE_DURATION).start() }
    applyDimBlur(0f, animated = true)
    sheet.animate()
      .alpha(0f)
      .setDuration(SCREEN_FADE_DURATION)
      .withEndAction {
        setSheetVisibility(false)
      }
      .start()

    // This will hide parent sheets first
    parentSheetView?.viewController?.hideForScreen()
  }

  internal fun showAfterScreen() {
    isSheetVisible = true
    delegate?.viewControllerDidChangeVisibility(true)
    setSheetVisibility(true)
    sheetView?.alpha = 1f
    updateDimAmount(animated = true)
    TrueSheetStackManager.updateBackgroundAccessibility()
  }

  /**
   * Re-applies hidden state after returning from background.
   * Android may restore visibility on activity resume, so we need to hide it again.
   */
  fun reapplyHiddenState() {
    if (!wasHiddenByScreen) return
    setSheetVisibility(false)
  }

  // =============================================================================
  // MARK: - Presentation
  // =============================================================================

  fun present(detentIndex: Int, animated: Boolean = true) {
    val coordinator = this.coordinatorLayout ?: return
    val sheet = this.sheetView ?: return
    if (isPresented) return

    invalidateScreenMetrics()
    shouldAnimatePresent = animated
    currentDetentIndex = detentIndex
    interactionState = InteractionState.Idle

    // Setup sheet in coordinator layout
    setupSheetInCoordinator(coordinator, sheet)

    emitWillPresentEvents()

    setupSheetDetents()
    setupDimmedBackground()
    setupKeyboardObserver()
    // Before the slide, so an input focused in onWillPresent insets the scrollable
    containerView?.setupKeyboardHandler()

    displayedBackgroundIndex = detentIndex
    setupBackground(animated = false)
    sheet.setupBackground()
    sheet.setupElevation()
    sheet.setupGrabber()
    sheet.setupAccessibility()

    if (shouldAnimatePresent) {
      isPresentAnimating = true
      isAwaitingPresentLayout = true
      // Material posts a settle requested during layout. If the keyboard starts showing in that
      // same frame, the posted settle would then take the sheet back from the keyboard detent.
      sheet.doOnLayout {
        sheet.post { if (sheetView === sheet) startPresentAnimation() }
      }
    } else {
      setStateForDetentIndex(currentDetentIndex)
      post {
        // Dismissed before this ran: emitWillDismissEvents already settled the present
        if (!isPresented || isBeingDismissed) return@post

        emitChangePositionDelegate(detentCalculator.getSheetTopForDetentIndex(currentDetentIndex))
        updateDimAmount()
        finishPresent()
      }
    }

    isPresented = true
    isSheetVisible = true

    // The container resize in setupSheetDetents mounts pending props synchronously, and
    // finalizeUpdates skipped them while isPresented was false
    sheet.updateGravity()
    updateBehaviorMaxWidth()
    setupSheetDetents(applyState = false)
  }

  fun resize(detentIndex: Int) {
    if (!isPresented) return

    // Commit the new index so keyboardWillHide restores to it instead of the stale
    // one; the sheet keeps avoiding the keyboard meanwhile
    if (detentIndexBeforeKeyboard >= 0) {
      detentIndexBeforeKeyboard = detentIndex
      if (hasKeyboardFloor) {
        resizePromise?.invoke()
        resizePromise = null
        return
      }
    }

    pendingDetentIndex = detentIndex
    setupDimmedBackground()
    setStateForDetentIndex(detentIndex)
    resizePromise?.invoke()
    resizePromise = null
  }

  private fun setupSheetInCoordinator(coordinator: TrueSheetCoordinatorLayout, sheet: TrueSheetBottomSheetView) {
    // Add this controller as content to the sheet
    (parent as? ViewGroup)?.removeView(this)
    sheet.addView(this)

    // Create layout params with behavior
    val params = sheet.createLayoutParams()

    @Suppress("UNCHECKED_CAST")
    val behavior = params.behavior as TrueSheetBottomSheetBehavior<TrueSheetBottomSheetView>

    // Configure behavior
    behavior.isHideable = true
    behavior.isDraggable = draggable
    behavior.scrollingExpandsSheet = scrollableOptions?.scrollingExpandsSheet ?: true
    behavior.dismissThreshold = dismissThreshold
    behavior.lowestSheetTop = { detentCalculator.getLowestSheetTop() }
    behavior.state = BottomSheetBehavior.STATE_HIDDEN
    behavior.addBottomSheetCallback(sheetCallback)

    // Add sheet to coordinator
    coordinator.addView(sheet, params)
  }

  fun dismiss(animated: Boolean = true) {
    if (isBeingDismissed) return

    isBeingDismissed = true
    // Stops following the keyboard where it's drawn (see stopFollowingKeyboard)
    keyboardShowStartTop = -1
    dismissKeyboard()
    emitWillDismissEvents()

    if (animated) {
      animateDismiss()
    } else {
      emitChangePositionDelegate(coordinatorHeight)
      finishDismiss()
    }
  }

  private fun dismissKeyboard() {
    isKeyboardDismissProgrammatic = true
    KeyboardUtils.dismiss(reactContext)

    // Clear focus from any focused view within the sheet to prevent
    // Android from autofocusing the next focusable view on the main
    // screen when the sheet is removed from the hierarchy. Outside touch
    // mode clearing refocuses the first focusable view, so keep it until
    // finishDismiss gives focus back.
    sheetView?.findFocus()?.takeIf { it.isInTouchMode }?.clearFocus()
  }

  fun handleBackPress() {
    if (dismissible) {
      dismiss(animated = true)
    }
  }

  private fun animateDismiss() {
    val sheet = sheetView ?: run {
      finishDismiss()
      return
    }

    // Bring the parent back alongside the slide-out (like iOS) instead of after it
    parentSheetView?.resetTranslation()

    // Slide to the window bottom, past the coordinator's however it resizes
    // meanwhile (an adjustResize keyboard hiding grows it back). Past the
    // coordinator's bottom the sheet is out of sight, so report it there.
    // Dismissed with the keyboard up, it slides from where the hiding keyboard
    // brings it — on its own the slide starts slow, trailing the keyboard. Only
    // an animated hide: one without (API 29 and below, or an input method with
    // no keyboard) drops in one step, and the slide alone carries the sheet.
    val startLift = detentCalculator.getKeyboardLift(currentKeyboardInset)
    var followsKeyboard = false
    sheet.animate()
      .y(screenMetrics.realHeight.toFloat())
      .setDuration(DISMISS_DURATION)
      .setInterpolator(android.view.animation.AccelerateInterpolator())
      .setUpdateListener {
        followsKeyboard = followsKeyboard || isKeyboardTransitioning
        val keyboardDrop = if (followsKeyboard) {
          (startLift - detentCalculator.getKeyboardLift(currentKeyboardInset)).coerceAtLeast(0)
        } else {
          0
        }
        sheet.translationY += keyboardDrop * (1f - it.animatedFraction)
        updateSheetVisuals(minOf(sheet.y.toInt(), coordinatorHeight))
      }
      .withEndAction { finishDismiss() }
      .start()
  }

  private fun startPresentAnimation() {
    isAwaitingPresentLayout = false
    if (!isPresented || isBeingDismissed) return
    setStateForDetentIndex(currentDetentIndex)
  }

  // Another settle under way finishes the present instead
  private fun finishPresentSettledByReconfigure() {
    if (!isPresentAnimating || !isPresented || isBeingDismissed || isSettling) return
    finishPresentAnimation()
  }

  private fun finishPresentAnimation() {
    isPresentAnimating = false
    finishPresent()
    flushPendingSizeChange()
  }

  private fun finishPresent() {
    coordinatorLayout?.blocksTouches = false

    // Restore isHideable to actual value after present animation
    behavior?.isHideable = dismissible

    containerView?.layoutFocusedViewInPlace()

    val (index, position, detent) = getDetentInfoWithValue(currentDetentIndex)
    parentSheetView?.viewControllerDidBlur()
    delegate?.viewControllerDidPresent(index, position, detent)
    delegate?.viewControllerDidFocus()
    sheetView?.updateGrabberAccessibilityValue(index, detents.size)

    TrueSheetStackManager.updateBackgroundAccessibility()
    isPresentFinished = true
    // Move accessibility focus into the sheet
    sheetView?.sendAccessibilityEvent(AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED)

    presentPromise?.invoke()
    presentPromise = null
  }

  private fun finishDismiss() {
    TrueSheetStackManager.updateBackgroundAccessibility()
    restoreFocusedView()
    emitDidDismissEvents()
    cleanupSheet()
  }

  // =============================================================================
  // MARK: - Sheet Configuration
  // =============================================================================

  fun setupSheetDetents(applyState: Boolean = true) {
    val behavior = this.behavior ?: run {
      RNLog.e(reactContext, "TrueSheet: behavior is null in setupSheetDetents")
      return
    }

    containerView?.let {
      cachedContentHeight = it.contentHeight
      cachedHeaderHeight = it.headerHeight
      cachedFooterHeight = it.footerHeight
      cachedPeekContentHeight = it.peekContentHeight
    }

    interactionState = InteractionState.Reconfiguring

    behavior.isFitToContents = false

    val maxAvailableHeight = coordinatorHeight - topInset

    // With a keyboard floor only the last detent stays keyboard-shifted; the
    // collapsed and half stops are the keyboard-free first and second detents,
    // so a short drag down from the keyboard-expanded sheet rests at the second
    // and a long one at the first, like iOS
    val peekHeight = minOf(detentCalculator.getDetentHeight(detents[0], includeKeyboard = !hasKeyboardFloor), maxAvailableHeight)

    val halfExpandedDetentHeight = when (detents.size) {
      1 -> peekHeight
      else -> detentCalculator.getDetentHeight(detents[1], includeKeyboard = !hasKeyboardFloor)
    }

    val maxDetentHeight = minOf(detentCalculator.getDetentHeight(detents.last()), maxAvailableHeight)

    val adjustedHalfExpandedHeight = minOf(halfExpandedDetentHeight, maxAvailableHeight)
    val halfExpandedRatio = (adjustedHalfExpandedHeight.toFloat() / coordinatorHeight.toFloat())

    val expandedOffset = coordinatorHeight - maxDetentHeight

    // fitToContents works better with <= 2 detents when no expanded offset, but
    // it drops the half stop the keyboard floor relies on
    val fitToContents = !hasKeyboardFloor && detents.size < 3 && expandedOffset == 0

    configureDetents(
      behavior = behavior,
      peekHeight = peekHeight,
      halfExpandedRatio = halfExpandedRatio,
      expandedOffset = expandedOffset,
      fitToContents = fitToContents,
      animate = isPresented
    )
    configuredDetents = detents.toList()

    if (isPresented && applyState) {
      // Prefer the pending target while a resize animation is in flight so a
      // layout-driven reconfigure doesn't revert to the stale currentDetentIndex.
      val targetIndex = if (pendingDetentIndex >= 0) pendingDetentIndex else currentDetentIndex

      // Track the settle like resize() — the container (and the footer pinned
      // to its bottom) follows the sheet's visible height instead of jumping
      // to the target and riding the animation
      pendingDetentIndex = targetIndex
      sheetView?.let { updateStateDimensionsForPosition(it.top) }
      setStateForDetentIndex(targetIndex)

      // Mid-layout (a rotation, an adjustResize keyboard) the behavior posts
      // the settle, so it isn't settling yet — check once it has started
      if (coordinatorLayout?.isLayoutRequested == true) {
        post { finishSettleIfAtRest(targetIndex) }
      } else {
        finishSettleIfAtRest(targetIndex)
      }
    } else {
      updateStateDimensions()
    }

    interactionState = InteractionState.Idle
  }

  // Already at the target — no slide frames will follow
  private fun finishSettleIfAtRest(targetIndex: Int) {
    if (!isPresented || isBeingDismissed || isSettling || pendingDetentIndex != targetIndex) return
    pendingDetentIndex = -1
    updateStateDimensions()
  }

  private fun configureDetents(
    behavior: BottomSheetBehavior<TrueSheetBottomSheetView>,
    peekHeight: Int,
    halfExpandedRatio: Float,
    expandedOffset: Int,
    fitToContents: Boolean,
    animate: Boolean
  ) {
    behavior.apply {
      isFitToContents = fitToContents
      skipCollapsed = false
      setPeekHeight(peekHeight, animate)
      this.halfExpandedRatio = halfExpandedRatio.coerceIn(0.01f, 0.999f)
      this.expandedOffset = expandedOffset
    }
  }

  fun setupSheetDetentsForSizeChange() {
    // A settle on a sheet sliding out would fight the dismiss animation
    if (!isPresented || isBeingDismissed) return

    // A resize can start before the new peek layout arrives. Retarget it once
    // the measurement changes, without restarting on every container layout.
    val retargetPeek = detents.getOrNull(pendingDetentIndex) == -2.0 && peekContentHeight != cachedPeekContentHeight
    if (interactionState is InteractionState.Dragging || (isSettling && !retargetPeek) || isKeyboardSettleDeferred) {
      hasPendingSizeChange = true
      return
    }
    hasPendingSizeChange = false

    setupSheetDetents()
    positionFooter()
  }

  fun setStateForDetentIndex(index: Int) {
    // Material places the sheet at a state set before its first layout without a settle, so the
    // present would never finish. The present slides to its own detent once laid out.
    if (isAwaitingPresentLayout) return
    behavior?.state = detentCalculator.getStateForDetentIndex(index)
  }

  // =============================================================================
  // MARK: - Dimmed Background
  // =============================================================================

  fun setupBackground(animated: Boolean = true) {
    val sheet = sheetView ?: return
    val color = detentBackgrounds.getOrNull(displayedBackgroundIndex)
      ?: backgroundColor ?: sheet.getDefaultBackgroundColor()
    if (animated && color == targetBackgroundColor) return

    backgroundAnimator?.cancel()
    targetBackgroundColor = color
    val startColor = sheetBackgroundColor ?: color
    if (!animated || !isPresented || startColor == color) {
      sheetBackgroundColor = color
      sheet.updateBackgroundColor(color)
      return
    }
    backgroundAnimator = ValueAnimator.ofArgb(startColor, color).apply {
      duration = 200L
      addUpdateListener {
        sheetBackgroundColor = it.animatedValue as Int
        sheet.updateBackgroundColor(it.animatedValue as Int)
      }
      start()
    }
  }

  fun setupDimmedBackground() {
    val coordinator = this.coordinatorLayout ?: run {
      RNLog.e(reactContext, "TrueSheet: coordinatorLayout is null in setupDimmedBackground")
      return
    }

    if (dimmed) {
      val parentDimVisible = (parentSheetView?.viewController?.dimView?.alpha ?: 0f) > 0f

      if (dimView == null) {
        dimView = TrueSheetDimView(reactContext).apply {
          delegate = this@TrueSheetViewController
          setDimColor(dimColor)
        }
      }
      if (!parentDimVisible) {
        dimView?.attachToCoordinator(coordinator)
      }

      // Attach dim view to parent sheet if stacked
      val parentController = parentSheetView?.viewController
      val parentBottomSheet = parentController?.sheetView
      if (parentBottomSheet != null) {
        if (parentDimView == null) {
          parentDimView = TrueSheetDimView(reactContext).apply {
            delegate = this@TrueSheetViewController
            setDimColor(dimColor)
          }
        }
        parentDimView?.attach(parentBottomSheet, parentController.sheetCornerRadius)
      }
    } else {
      applyDimBlur(0f, animated = false)
      dimView?.detach()
      dimView = null
      parentDimView?.detach()
      parentDimView = null
    }
  }

  fun updateDimAmount(sheetTop: Int? = null, animated: Boolean = false) {
    if (dimmed) {
      // While keyboard is active or transitioning, or settling in place after a content
      // resize (the detent top moves before the sheet does), use the target detent position.
      // Not while dismissing — the dim follows the slide-out as the keyboard hides.
      val top = if ((isKeyboardActive && !isBeingDismissed) || isSettlingInPlace) {
        detentCalculator.getSheetTopForDetentIndex(currentDetentIndex)
      } else {
        val keyboardOffset = if (isBeingDismissed) 0 else currentKeyboardInset
        (sheetTop ?: sheetView?.top ?: return) + keyboardOffset
      }

      dimProgress = dimView?.calculateProgress(
        top,
        coordinatorHeight,
        dimmedDetentIndex,
        detentCalculator::getSheetTopForDetentIndex
      ) ?: 0f
      applyDimAmount(animated)
    }

    // The sheets below blend this sheet's dim into theirs
    var parent = parentSheetView?.viewController
    while (parent != null) {
      parent.applyDimAmount(animated)
      parent = parent.parentSheetView?.viewController
    }
  }

  /** Re-renders this sheet's blurs, e.g. after the system turns window blurs on or off. */
  fun updateBlurs() {
    if (dimBlur != null) updateDimAmount()
  }

  /**
   * Dims by this sheet's progress, blending in the dim of the sheets presented on top by theirs,
   * so everything below the topmost sheet dims with its tint.
   */
  private fun applyDimAmount(animated: Boolean) {
    if (!dimmed) return

    var (color, opacity) = dimTint()
    (delegate as? TrueSheetView)?.let { hostView ->
      TrueSheetStackManager.getSheetsAbove(hostView).asReversed().forEach {
        val child = it.viewController
        if (!child.dimmed) return@forEach
        val (childColor, childOpacity) = child.dimTint()
        val below = (1f - child.dimProgress) * opacity
        val above = child.dimProgress * childOpacity
        if (below + above > 0f) color = ColorUtils.blendARGB(color, childColor, above / (below + above))
        opacity = below + above
      }
    }

    // Keep opacity in the color so a transparent dim still receives touches.
    color = ColorUtils.setAlphaComponent(color, (Color.alpha(color) * opacity).roundToInt())
    dimViews.forEach {
      it.setDimColor(color)
      if (animated) it.animate().alpha(dimProgress).setDuration(200).start() else it.alpha = dimProgress
    }

    // A sheet hidden by screen navigation stops blurring the screen that covers it
    val isBlurring = dimBlur != null && isSheetVisible && TrueSheetStackManager.isBlurEnabled(reactContext)
    applyDimBlur(if (isBlurring) dimProgress * dimOpacity * MAX_DIM_BLUR_RADIUS.dpToPx() else 0f, animated)
  }

  /**
   * The dim's color and opacity. A dim blur draws its style's tint instead, scaled by `dimOpacity`
   * like the iOS material. When the blur can't render, the tint's color dims like `dimColor`.
   */
  private fun dimTint(): Pair<Int, Float> {
    val tint = dimBlur?.tint(reactContext.isDarkMode) ?: return dimColor to dimOpacity
    if (TrueSheetStackManager.isBlurEnabled(reactContext)) return tint to dimOpacity
    return ColorUtils.setAlphaComponent(tint, 255) to dimOpacity
  }

  private fun applyDimBlur(radius: Float, animated: Boolean) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return

    dimBlurAnimator?.cancel()
    dimBlurAnimator = null
    if (!animated || radius == dimBlurRadius) {
      setDimBlurRadius(radius)
      return
    }

    dimBlurAnimator = ValueAnimator.ofFloat(dimBlurRadius, radius).apply {
      duration = 200
      addUpdateListener { setDimBlurRadius(it.animatedValue as Float) }
      start()
    }
  }

  @RequiresApi(Build.VERSION_CODES.S)
  private fun setDimBlurRadius(radius: Float) {
    if (radius == dimBlurRadius) return
    dimBlurRadius = radius
    TrueSheetStackManager.updateDimBlur()
  }

  // =============================================================================
  // MARK: - Footer Positioning
  // =============================================================================

  override var footerKeyboardOffset: Int = 0

  /**
   * false keeps an absolute footer pinned to the sheet's bottom edge behind
   * the keyboard instead of rising above it.
   */
  override var footerAvoidsKeyboard: Boolean = true

  /**
   * How far an absolute footer rises from its layout position to sit above
   * the keyboard — 0 while this sheet doesn't handle the keyboard (e.g. an
   * input behind a non-dimmed sheet has focus). The footer's absorbed
   * safe-area inset rides below the keyboard's top edge — its content stays
   * flush with the keyboard without dropping the inset padding from the
   * layout, which would jump at the transition edges.
   */
  private val footerKeyboardLift: Int
    get() {
      val footerView = containerView?.footerView ?: return 0
      if (!absoluteFooter || !footerAvoidsKeyboard || currentKeyboardInset <= 0) return 0
      return maxOf(0, currentKeyboardInset + footerKeyboardOffset - footerView.bottomInset)
    }

  /**
   * How far the absolute footer sits above the sheet's visible bottom edge
   * for the keyboard: its lift, less what it rides down with a sheet dragged
   * below its keyboard-lifted first detent (see getFooterY).
   */
  val footerKeyboardShift: Int
    get() {
      val lift = footerKeyboardLift
      if (lift <= 0) return 0
      val footerView = containerView?.footerView ?: return 0
      val sheet = sheetView ?: return 0
      val footerBottom = getFooterY(sheet, footerView.height).toInt() + footerView.height
      return (sheet.height - sheet.top - keyboardFollowOffset - footerBottom).coerceIn(0, lift)
    }

  private fun getFooterY(sheet: View, footerHeight: Int): Float {
    val sheetHeight = sheet.height
    val sheetTop = sheet.top + keyboardFollowOffset

    // A footer riding when the keyboard started hiding keeps riding as it
    // lowers; a pinned one stays above it, down to the floor
    val isKeyboardHiding = keyboardInset == 0 && currentKeyboardInset > 0
    val ridesKeyboardOut = isKeyboardHiding && footerRidesKeyboardOut

    // Pinned to the screen bottom (above the keyboard) while the sheet sits at
    // or above its first detent; dragged past it the footer rides down with the
    // sheet instead, like iOS. A resize settle pins too — the sheet may be
    // animating up from below a stop that just grew
    fun anchorTop(keyboardHeight: Int) =
      if (pendingDetentIndex >= 0 && !ridesKeyboardOut) {
        sheetTop
      } else {
        minOf(sheetTop, detentCalculator.getFirstSheetTop(keyboardHeight))
      }

    // With the keyboard up the ride starts at the keyboard-lifted first detent,
    // not the keyboard-free floor, which would hold the footer above the keyboard
    // while the sheet drags down to it. It stops at its keyboard-free resting
    // spot, behind the keyboard — riding past it, its inset (tucked under the
    // keyboard) would rise back up once the keyboard hides.
    val liftHeight = if (isKeyboardHiding && !ridesKeyboardOut) 0 else currentKeyboardInset
    val keyboardY = sheetHeight - anchorTop(liftHeight) - footerHeight - footerKeyboardLift
    val restingY = sheetHeight - anchorTop(0) - footerHeight

    // Clamp to prevent footer going above safe area
    return minOf(keyboardY, restingY, sheetHeight - topInset - footerHeight).toFloat()
  }

  fun positionFooter() {
    // The slide-out carries the footer where it is. Dismissed with the keyboard
    // up, placing it for the hiding keyboard drops it down the sheet, behind it.
    if (!isPresented || isBeingDismissed) return
    val footerView = containerView?.footerView ?: return
    val sheet = sheetView ?: return

    // A relative footer is laid out by Yoga (pinned to the container's bottom
    // edge) and stays in the layout flow behind the keyboard — only an
    // absolute footer floats above it
    if (!absoluteFooter) {
      footerView.translationY = 0f
      footerView.syncTranslationState()
      return
    }

    footerView.y = getFooterY(sheet, footerView.height)
    // Mid-motion slides are synced once the sheet settles or the keyboard
    // lands (handleStateSettled, keyboardDidShow/keyboardDidHide)
    if (!isSheetMoving) footerView.syncTranslationState()
    // A footer riding a dragged sheet moves its scrollable padding with it.
    // Pad ahead of the container resize — a scrollable growing first clamps
    // its scroll position to the padding it still has.
    val state = behavior?.state
    val isDragMotion = state == BottomSheetBehavior.STATE_DRAGGING || state == BottomSheetBehavior.STATE_SETTLING
    if (footerKeyboardLift > 0 && isDragMotion && !isKeyboardTransitioning) {
      containerView?.contentView?.updateFooterInset()
    }
    if (!footerAvoidsKeyboard) {
      containerView?.contentView?.updateContentInset()
    }
  }

  // =============================================================================
  // MARK: - Keyboard Handling
  // =============================================================================

  private fun shouldHandleKeyboard(): Boolean = !wasHiddenByScreen && isTopmostSheet && isFocusedViewWithinSheet()

  fun saveFocusedView(restoreKeyboard: Boolean) {
    focusedViewBeforeBlur = delegate?.findRootContainerView()?.findFocus()
      ?: reactContext.currentActivity?.currentFocus
    restoresKeyboard = restoreKeyboard
  }

  fun clearFocusedView() {
    focusedViewBeforeBlur = null
  }

  /**
   * Moves focus off [focused], a view behind the sheet that it now blocks, into the sheet, as a
   * dialog takes focus from the window behind it. Dismissing gives it back.
   */
  fun takeFocus(focused: View) {
    if (focusedViewBeforeBlur == null || isPresentFinished) {
      focusedViewBeforeBlur = focused
      restoresKeyboard = false
    }

    // In touch mode only inputs take focus, which shouldn't jump to one in the sheet
    val sheet = sheetView
    if (sheet == null || sheet.isInTouchMode || !sheet.requestFocus()) focused.clearFocus()
  }

  fun restoreFocusedView() {
    val viewToFocus = focusedViewBeforeBlur ?: return
    focusedViewBeforeBlur = null

    if (!viewToFocus.isAttachedToWindow) return
    if (viewToFocus.requestFocus() && restoresKeyboard) {
      viewToFocus.postDelayed({
        if (viewToFocus.isFocused) KeyboardUtils.show(viewToFocus)
      }, 100)
    }
  }

  fun setupKeyboardObserver() {
    val coordinator = coordinatorLayout ?: run {
      RNLog.e(reactContext, "TrueSheet: coordinatorLayout is null in setupKeyboardObserver")
      return
    }
    cleanupKeyboardObserver()
    keyboardObserver = TrueSheetKeyboardObserver(coordinator, reactContext).apply {
      delegate = object : TrueSheetKeyboardObserverDelegate {
        override fun keyboardWillShow(height: Int) {
          if (!shouldHandleKeyboard()) return
          isHandlingKeyboard = true
          // If a resize is in flight, restore to its target — not the stale current
          detentIndexBeforeKeyboard = if (pendingDetentIndex >= 0) pendingDetentIndex else currentDetentIndex
          pendingDetentIndex = -1
          // The keyboard settle reports nothing — report the detents change the
          // interrupted resize was holding back
          if (hasUnreportedDetentChange) {
            hasUnreportedDetentChange = false
            emitDetentChangeAtRest(detentIndexBeforeKeyboard)
          }
          // From where it's drawn — a show can restart while the sheet follows the last one
          keyboardShowStartTop = sheetView?.takeIf { it.isLaidOut }?.let { it.top + keyboardFollowOffset } ?: -1
          keyboardShowStartHeight = currentKeyboardInset
          // Commit the target index first so the container grows before the sheet expands
          currentDetentIndex = detents.size - 1
          setupSheetDetents()
          positionFooter()
          updateDimAmount(animated = true)
        }

        override fun keyboardWillHide() {
          if (!isHandlingKeyboard) return
          stopFollowingKeyboard(handOff = true)
          footerRidesKeyboardOut = sheetView?.let { it.top > detentCalculator.getFirstSheetTop(currentKeyboardInset) } == true
          // Mid-drag (the drag itself dismissed the keyboard) the release decides
          // the detent and a reconfigure would kill the gesture — the floor stops
          // stay put until the settle flushes the pending reconfigure
          if (interactionState is InteractionState.Dragging) {
            hasPendingSizeChange = true
            return
          }
          // The slide-out carries the sheet, footer, and dim (animateDismiss). A
          // settle here moves the sheet top under it, and an animated dim holds
          // the dim at full until the sheet is gone.
          if (isBeingDismissed) return
          if (detentIndexBeforeKeyboard >= 0) {
            currentDetentIndex = detentIndexBeforeKeyboard
            // A settle still heading to the keyboard detent would win the reconfigure
            if (pendingDetentIndex >= 0) pendingDetentIndex = detentIndexBeforeKeyboard
          }

          // A scroll-committed keyboard detent still holds the keyboard-shifted
          // top too — reconfigure so the sheet settles with the keyboard, once
          // any touch on the sheet lifts
          if (coordinatorLayout?.isTouchingSheet == true) {
            isKeyboardSettleDeferred = true
          } else {
            setupSheetDetents()
          }

          // Same-frame reposition — the reconfigure above shrinks the container
          // to the target detent, which yanks the bottom-pinned footer up until
          // the next keyboard animation frame repositions it.
          positionFooter()
          updateDimAmount(
            sheetTop = detentCalculator.getSheetTopForDetentIndex(currentDetentIndex),
            animated = true
          )
        }

        override fun keyboardDidShow(height: Int) {
          if (!isHandlingKeyboard) return
          sheetView?.let { followKeyboard(it) }
          // The keyboard's last frame has positioned the footer
          containerView?.footerView?.syncTranslationState()
        }

        override fun keyboardDidHide() {
          if (!isHandlingKeyboard) return
          isHandlingKeyboard = false
          containerView?.footerView?.syncTranslationState()
          isKeyboardDismissProgrammatic = false
          // Keep detentIndexBeforeKeyboard for the settle's detent-change check
          if (interactionState is InteractionState.Dragging) {
            hasPendingSizeChange = true
            return
          }
          detentIndexBeforeKeyboard = -1
          if (isBeingDismissed) return
          if (!isKeyboardSettleDeferred) {
            setupSheetDetents(applyState = false)
          }
          positionFooter()
          updateDimAmount(
            sheetTop = detentCalculator.getSheetTopForDetentIndex(currentDetentIndex),
            animated = true
          )
        }

        override fun keyboardDidChangeHeight(height: Int) {
          if (!isHandlingKeyboard) return
          // The settle can land before the keyboard does
          sheetView?.takeIf { keyboardShowStartTop >= 0 }?.let {
            followKeyboard(it)
            updateStateDimensions()
            emitChangePositionDelegate(it.top + keyboardFollowOffset)
          }
          positionFooter()
        }

        override fun keyboardDidResize(height: Int) {
          if (isHandlingKeyboard) setupSheetDetentsForSizeChange()
        }

        override fun focusDidChange(newFocus: View) {
          // Handle case where keyboard is already visible and focus moves into the sheet
          if (!shouldHandleKeyboard()) return
          if (detentIndexBeforeKeyboard < 0 && (keyboardObserver?.currentHeight ?: 0) > 0) {
            isHandlingKeyboard = true
            detentIndexBeforeKeyboard = currentDetentIndex
            currentDetentIndex = detents.size - 1
            setupSheetDetents()
            positionFooter()
          }
        }
      }
      start()
    }
  }

  fun cleanupKeyboardObserver() {
    keyboardObserver?.stop()
    keyboardObserver = null
    isHandlingKeyboard = false
    keyboardShowStartTop = -1
    keyboardFollowOffset = 0
  }

  /**
   * Draws the sheet where the keyboard has brought it while it shows. The
   * behavior settles to the keyboard detent on its own, ahead of the keyboard,
   * which leaves the footer (pinned above the keyboard) behind the content.
   */
  private fun followKeyboard(sheet: View) {
    if (keyboardShowStartTop < 0) return
    // By how far the keyboard has lifted the keyboard detent, which a footer
    // inset tucked under the keyboard holds back at first
    val startLift = detentCalculator.getKeyboardLift(keyboardShowStartHeight)
    val span = detentCalculator.getKeyboardLift(keyboardInset) - startLift
    val progress = if (isKeyboardTransitioning && span > 0) {
      ((detentCalculator.getKeyboardLift(currentKeyboardInset) - startLift).toFloat() / span).coerceIn(0f, 1f)
    } else {
      1f
    }
    if (progress >= 1f && !isSettling) {
      stopFollowingKeyboard()
      return
    }
    val targetTop = if (isSettling) detentCalculator.getSheetTopForDetentIndex(currentDetentIndex) else sheet.top
    val offset = keyboardShowStartTop + ((targetTop - keyboardShowStartTop) * progress).roundToInt() - sheet.top
    // On top of any stack translation
    sheet.translationY += offset - keyboardFollowOffset
    keyboardFollowOffset = offset
  }

  /**
   * [handOff] moves the sheet's top to where it's drawn, so the motion taking
   * over (a drag, the keyboard hiding) starts there. A dismiss keeps the
   * offset instead — the slide-out moves the sheet from where it's drawn.
   */
  private fun stopFollowingKeyboard(handOff: Boolean = false) {
    if (keyboardShowStartTop < 0) return
    keyboardShowStartTop = -1
    sheetView?.let {
      if (handOff) it.offsetTopAndBottom(keyboardFollowOffset)
      it.translationY -= keyboardFollowOffset
    }
    keyboardFollowOffset = 0
    if (!handOff) updateStateDimensions()
  }

  // =============================================================================
  // MARK: - Drag Handling
  // =============================================================================

  private fun getPositionDpForView(sheetView: View): Float =
    detentCalculator.getPositionDp(detentCalculator.getVisibleSheetHeight(sheetView.top))

  fun commitKeyboardDetent() {
    if (coordinatorLayout?.isTouchingSheet != true) return
    detentIndexBeforeKeyboard = -1
  }

  private fun handleSettling(sheetView: View) {
    // A keyboard-floor drag was released — the first settle frame reveals the target
    keyboardSettleStartTop = if (hasKeyboardFloor && interactionState is InteractionState.Dragging) sheetView.top else -1
  }

  /**
   * Dismisses the keyboard as soon as a released drag is known to land on a
   * keyboard-free stop, rather than waiting for the landing. BottomSheetBehavior
   * keeps its target private, so read it off the first settle frame: heading
   * down means the half stop or the floor; heading up from below the half stop
   * means the half stop; only heading up from above it means the expanded stop.
   */
  private fun dismissKeyboardForSettleTarget(sheetView: View) {
    if (keyboardSettleStartTop < 0) return
    val startTop = keyboardSettleStartTop
    keyboardSettleStartTop = -1

    val headingToKeyboardFreeStop = sheetView.top > startTop || startTop > detentCalculator.getKeyboardHalfStopTop()
    if (headingToKeyboardFreeStop && shouldHandleKeyboard()) dismissKeyboard()
  }

  private fun handleDragBegin(sheetView: View) {
    pendingDetentIndex = -1
    stopFollowingKeyboard(handOff = true)

    val position = getPositionDpForView(sheetView)
    val detent = detentCalculator.getDetentValueForIndex(currentDetentIndex)
    delegate?.viewControllerDidDragBegin(currentDetentIndex, position, detent)
    interactionState = InteractionState.Dragging(startTop = sheetView.top)
  }

  // Commits a non-keyboard detent and hides the keyboard; keyboardWillHide then
  // reconfigures the detents so the sheet settles at the committed index.
  private fun commitDetentAndDismissKeyboard(index: Int, sheetView: View) {
    val changed = index != knownDetentIndex
    detentIndexBeforeKeyboard = -1
    currentDetentIndex = index
    dismissKeyboard()
    setupDimmedBackground()

    if (!changed) return
    val position = getPositionDpForView(sheetView)
    val detent = detentCalculator.getDetentValueForIndex(index)
    delegate?.viewControllerDidChangeDetent(index, position, detent)
    this.sheetView?.updateGrabberAccessibilityValue(index, detents.size)
  }

  private fun handleDragChange(sheetView: View) {
    if (interactionState !is InteractionState.Dragging) return

    val position = getPositionDpForView(sheetView)
    val detent = detentCalculator.getDetentValueForIndex(currentDetentIndex)
    delegate?.viewControllerDidDragChange(currentDetentIndex, position, detent)
  }

  // =============================================================================
  // MARK: - Event Emission
  // =============================================================================

  private fun emitWillPresentEvents() {
    val (index, position, detent) = getDetentInfoWithValue(currentDetentIndex)
    parentSheetView?.viewControllerWillBlur()
    delegate?.viewControllerWillPresent(index, position, detent)
    delegate?.viewControllerWillFocus()
  }

  private fun emitWillDismissEvents() {
    delegate?.viewControllerWillBlur()
    delegate?.viewControllerWillDismiss()
    parentSheetView?.viewControllerWillFocus()
    TrueSheetStackManager.updateBackgroundAccessibility()

    // Dismissed mid-present: finishPresent() won't run. Stop blocking touches, and settle the
    // pending present well before didDismiss so JS clears isPresenting and unmounts the lazy native view
    coordinatorLayout?.blocksTouches = false
    presentPromise?.invoke()
    presentPromise = null
  }

  private fun emitDidDismissEvents() {
    val parent = parentSheetView
    parentSheetView = null

    delegate?.viewControllerDidBlur()
    delegate?.viewControllerDidDismiss(parent)

    dismissPromise?.invoke()
    dismissPromise = null
  }

  private fun emitChangePositionDelegate(currentTop: Int, realtime: Boolean = true) {
    if (isPresented && !isPresentAnimating && !isBeingDismissed) {
      val index = detentCalculator.getBackgroundIndex(currentTop, displayedBackgroundIndex)
      if (index != displayedBackgroundIndex) {
        displayedBackgroundIndex = index
        setupBackground()
      }
    }
    // Dedupe emissions for same position
    if (currentTop == lastEmittedPositionPx) return

    lastEmittedPositionPx = currentTop
    val visibleHeight = coordinatorHeight - currentTop
    val position = detentCalculator.getPositionDp(visibleHeight)
    val (interpolatedIndex, detent) = detentCalculator.getInterpolatedPositionInfo(currentTop)
    delegate?.viewControllerDidChangePosition(interpolatedIndex, position, detent, realtime)
  }

  /**
   * Updates position emission, footer, and dim amount together.
   * This pattern is commonly used during animations and state changes.
   */
  private fun updateSheetVisuals(effectiveTop: Int) {
    emitChangePositionDelegate(effectiveTop)
    positionFooter()
    updateDimAmount(effectiveTop)
  }

  // =============================================================================
  // MARK: - Detent Helpers
  // =============================================================================

  // Detents added or removed around the sheet's detent keep the sheet there, at
  // its new index; removing the detent itself falls back to the same index
  private fun keepDetentIndices(oldDetents: List<Double>) {
    if (!isPresented) return

    val knownIndex = knownDetentIndex
    pendingDetentIndex = indexInDetents(pendingDetentIndex, oldDetents)
    // The keyboard holds the sheet at the last detent
    currentDetentIndex = if (detentIndexBeforeKeyboard >= 0) {
      detents.size - 1
    } else {
      indexInDetents(currentDetentIndex, oldDetents)
    }
    detentIndexBeforeKeyboard = indexInDetents(detentIndexBeforeKeyboard, oldDetents)
    displayedBackgroundIndex = indexInDetents(displayedBackgroundIndex, oldDetents)

    val index = knownDetentIndex
    sheetView?.updateGrabberAccessibilityValue(index, detents.size)

    // didPresent reports the detent of a sheet still presenting
    if (isBeingDismissed || !isPresentFinished) return

    val detentRemoved = knownIndex in oldDetents.indices && oldDetents[knownIndex] !in detents
    if (index == knownIndex && !detentRemoved) return

    // A resize or reconfigure in flight reports where it lands instead, like
    // iOS — but a keyboard settle never reports the detent it holds the sheet at
    if (pendingDetentIndex >= 0 && isSettling && detentIndexBeforeKeyboard < 0) {
      hasUnreportedDetentChange = true
      return
    }

    emitDetentChangeAtRest(index)
  }

  // Reports the detent where it rests — the sheet may still be moving to it
  private fun emitDetentChangeAtRest(index: Int) {
    val sheetTop = detentCalculator.getSheetTopForDetentIndex(index)
    val position = detentCalculator.getPositionDp(detentCalculator.getVisibleSheetHeight(sheetTop))
    delegate?.viewControllerDidChangeDetent(index, position, detentCalculator.getDetentValueForIndex(index))
  }

  private fun indexInDetents(index: Int, oldDetents: List<Double>): Int {
    if (oldDetents == detents || index !in oldDetents.indices) return index
    val newIndex = detents.indexOf(oldDetents[index])
    return if (newIndex >= 0) newIndex else minOf(index, detents.size - 1)
  }

  // A settle before the next reconfigure lands on a stop of the detents the
  // behavior was configured with
  private fun getDetentIndexForState(state: Int): Int? {
    val index = detentCalculator.getDetentIndexForState(state, configuredDetents.size) ?: return null
    return indexInDetents(index, configuredDetents)
  }

  fun updateBehaviorMaxWidth() {
    val behavior = this.behavior ?: return
    val applyMaxWidth = maxContentWidth != null && !ScreenUtils.isPortraitPhone(reactContext)
    val newMaxWidth = if (applyMaxWidth) maxContentWidth!! else DEFAULT_MAX_WIDTH.dpToPx().toInt()
    if (behavior.maxWidth == newMaxWidth) return

    behavior.maxWidth = newMaxWidth
  }

  /**
   * Updates the Fabric state with the current/target detent size so Yoga sizes
   * the container to the sheet's visible height.
   */
  private fun updateStateDimensions() {
    if (detents.isEmpty()) return

    // Track the sheet following the keyboard in, which the settle can land ahead of
    sheetView?.takeIf { keyboardShowStartTop >= 0 }?.let {
      updateStateDimensionsForPosition(it.top + keyboardFollowOffset)
      return
    }

    val targetIndex = (if (pendingDetentIndex >= 0) pendingDetentIndex else currentDetentIndex)
      .coerceIn(0, detents.size - 1)
    val maxAvailableHeight = coordinatorHeight - topInset
    val newHeight = minOf(detentCalculator.getDetentHeight(detents[targetIndex]), maxAvailableHeight)
    val newWidth = getStateWidth()

    setStateDimensions(newWidth, newHeight)
  }

  /**
   * Tracks the sheet's visible height during drags and resize animations. Clamped to the
   * smallest detent — dragging below it slides the sheet out without resizing.
   */
  private fun updateStateDimensionsForPosition(sheetTop: Int) {
    if (detents.isEmpty()) return

    val maxAvailableHeight = coordinatorHeight - topInset
    val minHeight = minOf(
      detentCalculator.getDetentHeight(detents.first(), includeKeyboard = !hasKeyboardFloor),
      maxAvailableHeight
    )
    val newHeight = detentCalculator.getVisibleSheetHeight(sheetTop).coerceIn(minHeight, maxAvailableHeight)

    setStateDimensions(getStateWidth(), newHeight)
  }

  private fun getStateWidth(): Int {
    val applyMaxWidth = maxContentWidth != null && !ScreenUtils.isPortraitPhone(reactContext)
    val effectiveMaxWidth = if (applyMaxWidth) maxContentWidth!! else DEFAULT_MAX_WIDTH.dpToPx().toInt()
    return minOf(screenWidth, effectiveMaxWidth)
  }

  private fun setStateDimensions(width: Int, height: Int) {
    if (lastStateWidth == width && lastStateHeight == height) return

    lastStateWidth = width
    lastStateHeight = height
    delegate?.viewControllerDidChangeSize(width, height)
  }

  /**
   * Realtime (non-animated) counterpart of TrueSheetStackManager.updateParentTranslation,
   * driven by onSlide so the parent tracks this sheet's actual position.
   */
  private fun syncParentTranslation(sheetTop: Int) {
    val parent = parentSheetView ?: return
    val minSheetTop = detentCalculator.getSheetTopForDetentIndex(0)
    parent.syncTranslationForChild(sheetTop, minSheetTop)
  }

  fun translateSheet(translationY: Int, animated: Boolean = true, onEnd: (() -> Unit)? = null) {
    val sheet = sheetView ?: return

    if (!animated) {
      sheet.animate().cancel()
      sheet.translationY = translationY.toFloat()
      emitChangePositionDelegate(getVisibleTop(sheet))
      onEnd?.invoke()
      return
    }

    sheet.animate()
      .translationY(translationY.toFloat())
      .setDuration(TRANSLATE_ANIMATION_DURATION)
      .setUpdateListener { emitChangePositionDelegate(getVisibleTop(sheet)) }
      .withEndAction {
        // Riding down behind a child (or back up) changes which sheets cover which
        TrueSheetStackManager.updateBackgroundAccessibility()
        onEnd?.invoke()
      }
      .start()
  }

  private fun getDetentInfoWithValue(index: Int): Triple<Int, Float, Float> {
    val state = detentCalculator.getStateForDetentIndex(index)
    val detentIndex = detentCalculator.getDetentIndexForState(state) ?: 0
    val position = getPositionForDetentIndex(detentIndex)
    val detent = detentCalculator.getDetentValueForIndex(detentIndex)
    return Triple(detentIndex, position, detent)
  }

  private fun getPositionForDetentIndex(index: Int): Float {
    if (index < 0 || index >= detents.size) return screenHeight.pxToDp()

    sheetView?.let {
      val visibleSheetHeight = detentCalculator.getVisibleSheetHeight(it.top)
      if (visibleSheetHeight in 1..<coordinatorHeight) {
        return detentCalculator.getPositionDp(visibleSheetHeight)
      }
    }

    val detentHeight = detentCalculator.getDetentHeight(detents[index])
    return detentCalculator.getPositionDp(detentHeight)
  }

  // =============================================================================
  // MARK: - RootView Implementation
  // =============================================================================

  override fun onInitializeAccessibilityNodeInfo(info: AccessibilityNodeInfo) {
    super.onInitializeAccessibilityNodeInfo(info)
    (getTag(R.id.react_test_id) as? String)?.let { info.viewIdResourceName = it }
  }

  // =============================================================================
  // MARK: - RootView Touch Handling
  // =============================================================================

  override fun onInterceptTouchEvent(event: MotionEvent): Boolean {
    eventDispatcher?.let {
      touchDeduper.dispatch(event) { touch ->
        jsTouchDispatcher.handleTouchEvent(touch, it, reactContext)
      }
      jsPointerDispatcher.handleMotionEvent(event, it, true)
    }
    return super.onInterceptTouchEvent(event)
  }

  override fun requestDisallowInterceptTouchEvent(disallowIntercept: Boolean) {
    // Mirrors ReactSurfaceView: keep receiving onInterceptTouchEvent so
    // jsTouchDispatcher sees the gesture end, but forward the request up the tree.
    parent?.requestDisallowInterceptTouchEvent(disallowIntercept)
  }

  override fun onTouchEvent(event: MotionEvent): Boolean {
    eventDispatcher?.let {
      touchDeduper.dispatch(event) { touch ->
        jsTouchDispatcher.handleTouchEvent(touch, it, reactContext)
      }
      jsPointerDispatcher.handleMotionEvent(event, it, false)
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
    coordinatorLayout?.childDidClaimNativeGesture()
    eventDispatcher?.let {
      jsTouchDispatcher.onChildStartedNativeGesture(ev, it)
      jsPointerDispatcher.onChildStartedNativeGesture(childView, ev, it)
    }
  }

  override fun onChildEndedNativeGesture(childView: View, ev: MotionEvent) {
    eventDispatcher?.let { jsTouchDispatcher.onChildEndedNativeGesture(ev, it) }
    jsPointerDispatcher.onChildEndedNativeGesture()
  }

  override fun handleException(t: Throwable) {
    reactContext.reactApplicationContext.handleException(RuntimeException(t))
  }
}
