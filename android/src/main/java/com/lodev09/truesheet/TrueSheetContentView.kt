package com.lodev09.truesheet

import android.annotation.SuppressLint
import android.graphics.Rect
import android.os.Build
import android.text.Editable
import android.text.TextWatcher
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import android.widget.EditText
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout
import com.facebook.react.uimanager.PixelUtil.dpToPx
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.views.view.ReactViewGroup
import com.lodev09.truesheet.core.TrueSheetKeyboardObserver
import com.lodev09.truesheet.core.TrueSheetKeyboardObserverDelegate
import com.lodev09.truesheet.utils.ScreenUtils
import com.lodev09.truesheet.utils.isDescendantOf
import com.lodev09.truesheet.utils.smoothScrollTo
import kotlin.math.roundToInt

/**
 * What the sheet insets the bottom of the scroll content for — the safe area
 * while it can scroll, and/or an absolute footer floating over it.
 */
enum class TrueSheetContentInsetAdjustment(val safeArea: Boolean, val footer: Boolean) {
  AUTOMATIC(safeArea = true, footer = true),
  SAFE_AREA(safeArea = true, footer = false),
  FOOTER(safeArea = false, footer = true),
  NEVER(safeArea = false, footer = false);

  companion object {
    fun fromString(value: String?): TrueSheetContentInsetAdjustment =
      when (value) {
        "safe-area" -> SAFE_AREA
        "footer" -> FOOTER
        "never" -> NEVER
        else -> AUTOMATIC
      }
  }
}

data class ScrollableOptions(
  val keyboardScrollOffset: Float = 0f,
  val keyboardOffset: Float = 0f,
  val scrollingExpandsSheet: Boolean = true,
  val contentInsetAdjustment: TrueSheetContentInsetAdjustment = TrueSheetContentInsetAdjustment.AUTOMATIC
)

/**
 * Delegate interface for content view size changes
 */
interface TrueSheetContentViewDelegate {
  fun contentViewDidChangeSize(width: Int, height: Int)
  fun contentViewDidScroll()
  fun contentViewScrollViewDidChange()

  /**
   * Layout height of an absolute footer floating over the content, including
   * its absorbed safe-area inset — 0 for a relative footer.
   */
  val absoluteFooterHeight: Int

  // Includes the controller's translation during sheet transitions.
  val absoluteFooterTop: Int

  /**
   * false when an absolute footer stays behind the keyboard instead of rising
   * above it.
   */
  val footerAvoidsKeyboard: Boolean

  /**
   * How far an absolute footer rises from its layout position to sit above
   * the keyboard, less what it rides down with a dragged sheet — 0 while it
   * stays put, including while the sheet doesn't handle the keyboard.
   */
  val footerKeyboardShift: Int

  /**
   * A relative footer sits below the content and absorbs the bottom safe-area
   * inset — the scrollable doesn't reach the sheet's bottom edge, so no
   * content inset is applied (mirrors iOS, where UIKit resolves this
   * geometrically via the scroll view's safe area).
   */
  val hasRelativeFooter: Boolean
}

/**
 * Content view that holds the main sheet content
 * This is the first child of TrueSheetContainerView
 */
@SuppressLint("ViewConstructor")
class TrueSheetContentView(private val reactContext: ThemedReactContext) : ReactViewGroup(reactContext) {
  var delegate: TrueSheetContentViewDelegate? = null

  private var detectedScrollView: ViewGroup? = null

  /**
   * Content height measured unconstrained by the shadow node — the height the
   * content wants regardless of container bounds (see
   * TrueSheetContentViewShadowNode). Falls back to the view height before the
   * first state update.
   */
  val naturalHeight: Int
    get() = if (lastNaturalHeight > 0) lastNaturalHeight else height

  private var lastNaturalHeight = 0

  fun updateNaturalHeight(heightDp: Double) {
    // Round like Yoga's pixel grid — truncating leaves the container 1px short of its content
    val heightPx = heightDp.toFloat().dpToPx().roundToInt()
    if (heightPx == lastNaturalHeight) return
    lastNaturalHeight = heightPx
    delegate?.contentViewDidChangeSize(width, heightPx)
  }

  private var keyboardScrollOffset: Float = 0f

  /**
   * Adjustment added to the keyboard bottom inset applied to the detected
   * scrollable — negative values reduce the inset (e.g. to cancel out safe-area
   * padding already baked into the content's paddingBottom).
   */
  private var keyboardOffset: Float = 0f

  /**
   * How much of keyboardOffset actually landed in the applied inset — the
   * caret reveal compensates by this so it still targets the real keyboard edge.
   */
  private var appliedKeyboardOffset = 0

  private var keyboardObserver: TrueSheetKeyboardObserver? = null

  private var watchedEditText: EditText? = null
  private var caretTextWatcher: TextWatcher? = null

  var scrollableOptions: ScrollableOptions? = null
    set(value) {
      field = value
      keyboardScrollOffset = value?.keyboardScrollOffset?.dpToPx() ?: 0f
      keyboardOffset = value?.keyboardOffset?.dpToPx() ?: 0f
      updateContentInset()
    }

  /**
   * Bottom safe-area inset applied to the scrollable's content padding while
   * the content can scroll — Android counterpart of iOS's
   * `contentInsetAdjustmentBehavior="automatic"`. Already zero when the
   * sheet's `insetAdjustment` is `'never'`.
   */
  var bottomInset: Int = 0
    set(value) {
      if (field == value) return
      field = value
      updateContentInset()
    }

  private var baseBottomInset = 0
  private var keyboardBottomInset = 0

  // Keyboard inset before scrollableOptions.keyboardOffset adjusts it
  private var keyboardOverlap = 0

  /**
   * Height of the absolute footer the scroll content is padded by (see
   * ScrollableOptions.contentInsetAdjustment), applied on top of the
   * safe-area or keyboard inset.
   */
  private var footerBottomInset = 0

  private var scrollBottomGap: Int? = null
  private var scrollViewportHeight = -1

  // An ancestor scroll or Fabric frame update (e.g. a detent resize) can move
  // or resize the viewport without a layout pass.
  private val scrollPositionListener = ViewTreeObserver.OnPreDrawListener {
    // A handle can arrive while its view isn't under the content yet, as on a
    // screen still detached mid-transition, and nothing else looks for it
    // again. Fabric attaches the view without a layout pass, so look on each
    // frame until one finds it.
    if (detectedScrollView == null && findScrollView() != null) {
      delegate?.contentViewScrollViewDidChange()
    }
    val gap = measureScrollBottomGap()
    if (gap != scrollBottomGap || (detectedScrollView?.height ?: -1) != scrollViewportHeight) {
      updateContentInset(gap)
    }
    true
  }

  private val scrollableLayoutListener = ViewTreeObserver.OnGlobalLayoutListener {
    updateContentInset()
  }

  private val scrollContentLayoutListener = View.OnLayoutChangeListener { _, _, _, _, _, _, _, _, _ ->
    updateContentInset()
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    viewTreeObserver.addOnGlobalLayoutListener(scrollableLayoutListener)
    viewTreeObserver.addOnPreDrawListener(scrollPositionListener)
  }

  override fun onDetachedFromWindow() {
    viewTreeObserver.removeOnGlobalLayoutListener(scrollableLayoutListener)
    viewTreeObserver.removeOnPreDrawListener(scrollPositionListener)
    super.onDetachedFromWindow()
  }

  /**
   * React tag of the user-provided scrollable (see the `scrollableRef` prop).
   * Setting a new handle clears the currently resolved ScrollView.
   */
  var scrollableHandle: Int = -1
    set(value) {
      if (field == value) return
      field = value
      clearScrollable()
    }

  override fun addView(child: View?, index: Int) {
    super.addView(child, index)
    checkScrollViewChanged()
  }

  override fun removeViewAt(index: Int) {
    super.removeViewAt(index)
    checkScrollViewChanged()
  }

  private fun checkScrollViewChanged() {
    if (detectedScrollView == null || detectedScrollView?.isDescendantOf(this) == false) {
      delegate?.contentViewScrollViewDidChange()
    }
  }

  fun setupScrollable() {
    // Check if the detected scroll view is still valid (still in view hierarchy)
    if (detectedScrollView != null && detectedScrollView?.isDescendantOf(this) == false) {
      clearScrollable()
    }

    if (detectedScrollView != null) {
      return
    }

    val scrollView = findScrollView() ?: return

    detectedScrollView = scrollView

    scrollView.isNestedScrollingEnabled = true
    (scrollView.parent as? SwipeRefreshLayout)?.isNestedScrollingEnabled = false

    scrollView.setOnScrollChangeListener { _, _, scrollY, _, oldScrollY ->
      if (scrollY != oldScrollY) {
        delegate?.contentViewDidScroll()
      }
    }

    // Restore the inset before ReactScrollView's listener clamps the offset.
    scrollView.getChildAt(0)?.let { child ->
      if (scrollView is View.OnLayoutChangeListener) child.removeOnLayoutChangeListener(scrollView)
      child.addOnLayoutChangeListener(scrollContentLayoutListener)
      if (scrollView is View.OnLayoutChangeListener) child.addOnLayoutChangeListener(scrollView)
    }

    updateContentInset()
  }

  /**
   * Re-applies the base content inset — the part of the bottom safe-area inset
   * the scrollable overlaps, while its content reaches into it, no relative
   * footer absorbs it, and `contentInsetAdjustment` includes the safe area.
   */
  fun updateContentInset() = updateContentInset(measureScrollBottomGap())

  private fun updateContentInset(gap: Int?) {
    scrollBottomGap = gap
    scrollViewportHeight = detectedScrollView?.height ?: -1
    val scrollView = detectedScrollView ?: return

    val enabled = scrollableOptions?.contentInsetAdjustment?.safeArea ?: true
    baseBottomInset = if (enabled && delegate?.hasRelativeFooter != true) {
      scrollableSafeAreaInset(scrollView)
    } else {
      0
    }

    updateScrollViewInsetForKeyboard(keyboardObserver?.currentHeight ?: 0)
  }

  private fun scrollableSafeAreaInset(scrollView: ViewGroup): Int {
    if (bottomInset == 0) return 0
    val child = scrollView.getChildAt(0) ?: return 0
    val gap = scrollBottomGap ?: return 0
    val overlap = (bottomInset - gap).coerceIn(0, bottomInset)
    val viewportHeight = scrollView.height - scrollView.paddingTop - scrollView.paddingBottom
    return if (child.measuredHeight > viewportHeight - overlap) overlap else 0
  }

  /**
   * Re-applies the inset for the footer's current position from the last
   * layout's measurements, without clamping the scroll position — the
   * scrollable's resize that follows settles it.
   */
  fun updateFooterInset() = applyBottomInset()

  // The keyboard covers the safe-area region, so the larger inset wins over a sum
  private fun applyBottomInset() {
    val safeAreaInset = maxOf(baseBottomInset, keyboardBottomInset)
    footerBottomInset = footerInsetAbove(safeAreaInset)
    setScrollContentInset(safeAreaInset + footerBottomInset)
  }

  // A rising footer covers the scrollable from its top down to whatever the
  // safe-area or keyboard inset already covers. Its top follows the keyboard
  // through one formula, so the total inset stays continuous as the footer
  // starts to move. It's derived from the keyboard height and the sheet's
  // position rather than the positioned top, which may lag a frame behind.
  // The keyboard inset counts before scrollableOptions.keyboardOffset, so the
  // offset still lands in the total. A pinned footer uses its positioned top
  // so overlap follows the sheet's animation, even before the container
  // reaches its final height, and adds only the overlap not already covered
  // by the safe-area or keyboard inset.
  private fun footerInsetAbove(safeAreaInset: Int): Int {
    if (scrollableOptions?.contentInsetAdjustment?.footer == false) return 0
    val footerHeight = delegate?.absoluteFooterHeight ?: 0
    if (footerHeight <= 0) return 0

    val gap = scrollBottomGap ?: return 0

    if (delegate?.footerAvoidsKeyboard != false) {
      val keyboardShift = delegate?.footerKeyboardShift ?: 0
      return maxOf(0, footerHeight + keyboardShift - gap - maxOf(baseBottomInset, keyboardOverlap))
    }

    val container = parent as? View ?: return 0
    val footerExtent = container.height - (delegate?.absoluteFooterTop ?: return 0)
    return maxOf(0, footerExtent - gap - safeAreaInset)
  }

  private fun measureScrollBottomGap(): Int? {
    val scrollView = detectedScrollView ?: return null
    if (delegate?.hasRelativeFooter == true || scrollableOptions?.contentInsetAdjustment == TrueSheetContentInsetAdjustment.NEVER) {
      return null
    }
    val container = parent as? View ?: return null
    // Layout positions only — like UIKit's safe area, transforms don't move the inset
    var scrollBottom = scrollView.height
    var view: View = scrollView
    while (view !== container) {
      // Clipped out of the hierarchy (e.g. removeClippedSubviews) — keep the last gap
      val parentView = view.parent as? View ?: return scrollBottomGap
      scrollBottom += view.top - parentView.scrollY
      view = parentView
    }
    return container.height - scrollBottom
  }

  private fun setScrollContentInset(inset: Int) {
    val scrollView = detectedScrollView ?: return
    val child = scrollView.getChildAt(0) ?: return
    scrollView.clipToPadding = false
    // ScrollView's canScrollVertically ignores bottom padding. Extend the
    // content bounds instead, keeping Fabric's measured height as the baseline.
    child.bottom = child.top + child.measuredHeight + inset
  }

  fun clearScrollable() {
    detectedScrollView?.setOnScrollChangeListener(null as View.OnScrollChangeListener?)
    detectedScrollView?.getChildAt(0)?.removeOnLayoutChangeListener(scrollContentLayoutListener)
    detectedScrollView?.isNestedScrollingEnabled = false
    (detectedScrollView?.parent as? SwipeRefreshLayout)?.isNestedScrollingEnabled = true
    setScrollContentInset(0)
    detectedScrollView = null
    baseBottomInset = 0
    keyboardBottomInset = 0
    keyboardOverlap = 0
    footerBottomInset = 0
    appliedKeyboardOffset = 0
  }

  /**
   * Resolves the user-provided `scrollableHandle` within the content subtree —
   * React tags are view ids on Android.
   */
  fun findScrollView(): ViewGroup? {
    if (detectedScrollView != null) return detectedScrollView
    if (scrollableHandle <= 0) return null
    return findViewById<View>(scrollableHandle) as? ViewGroup
  }

  // ==================== Keyboard Handling ====================

  fun setupKeyboardHandler() {
    if (keyboardObserver != null) return

    keyboardObserver = TrueSheetKeyboardObserver(this, reactContext).apply {
      delegate = object : TrueSheetKeyboardObserverDelegate {
        // Drive the inset per keyboard animation frame so the content tracks
        // the keyboard edge instead of jumping to the final inset up front.
        // On hide, the shrinking inset gradually clamps the scroll position
        // back in sync with the keyboard.
        override fun keyboardDidChangeHeight(height: Int) {
          updateScrollViewInsetForKeyboard(height)

          // Follow the caret frame-by-frame — only API 30+ delivers
          // incremental heights; legacy fires once after the keyboard is
          // already up, where keyboardDidShow's smooth reveal takes over
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && !isHiding) {
            scrollToFocusedInput(smooth = false)
          }
        }

        override fun keyboardDidShow(height: Int) {
          attachCaretListener()
          scrollToFocusedInput()
        }

        // A taller keyboard can cover the caret, and legacy has no per-frame follow
        override fun keyboardDidResize(height: Int) {
          scrollToFocusedInput()
        }

        override fun keyboardWillHide() {
          detachCaretListener()
        }

        override fun focusDidChange(newFocus: View) {
          attachCaretListener()
          scrollToFocusedInput()
        }
      }
      start()
    }
  }

  fun cleanupKeyboardHandler() {
    detachCaretListener()
    keyboardObserver?.stop()
    keyboardObserver = null
  }

  private fun attachCaretListener() {
    val focused = findFocus() as? EditText
    if (focused === watchedEditText) return

    detachCaretListener()
    if (focused == null) return

    val watcher = object : TextWatcher {
      override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
      override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {}
      override fun afterTextChanged(s: Editable?) {
        focused.post { scrollToFocusedInput() }
      }
    }

    focused.addTextChangedListener(watcher)
    watchedEditText = focused
    caretTextWatcher = watcher
  }

  private fun detachCaretListener() {
    caretTextWatcher?.let { watchedEditText?.removeTextChangedListener(it) }
    caretTextWatcher = null
    watchedEditText = null
  }

  private fun updateScrollViewInsetForKeyboard(keyboardHeight: Int) {
    val scrollView = detectedScrollView ?: return

    // Short or nested scroll views can end above the sheet's bottom edge.
    // Their position also accounts for space occupied by a relative footer.
    keyboardBottomInset = if (keyboardHeight > 0) {
      val location = IntArray(2)
      scrollView.getLocationInWindow(location)
      val keyboardTop = ScreenUtils.getRealScreenHeight(reactContext) - keyboardHeight
      val baseInset = maxOf(0, location[1] + scrollView.height - keyboardTop)
      keyboardOverlap = baseInset
      val adjustedInset = maxOf(0, baseInset + keyboardOffset.toInt())
      appliedKeyboardOffset = adjustedInset - baseInset
      if (delegate?.footerAvoidsKeyboard == false) {
        appliedKeyboardOffset += footerInsetAbove(maxOf(baseBottomInset, adjustedInset)) -
          footerInsetAbove(maxOf(baseBottomInset, baseInset))
      }
      adjustedInset
    } else {
      keyboardOverlap = 0
      appliedKeyboardOffset = 0
      0
    }
    applyBottomInset()
    clampScrollPosition()
  }

  // Content bounds changes don't re-clamp the scroll position until the next layout
  // pass — clamp synchronously so the content follows the shrinking inset on
  // every keyboard frame instead of snapping afterwards
  private fun clampScrollPosition() {
    val scrollView = detectedScrollView ?: return
    val child = scrollView.getChildAt(0) ?: return
    val maxScrollY = maxOf(0, child.height - (scrollView.height - scrollView.paddingTop - scrollView.paddingBottom))
    if (scrollView.scrollY > maxScrollY) {
      scrollView.scrollTo(scrollView.scrollX, maxScrollY)
    }
  }

  private fun scrollToFocusedInput(smooth: Boolean = true) {
    val scrollView = detectedScrollView ?: findScrollView() ?: return
    val focusedView = findFocus() ?: return
    if (!focusedView.isDescendantOf(scrollView)) return

    val focusedLocation = IntArray(2)
    val scrollViewLocation = IntArray(2)
    focusedView.getLocationOnScreen(focusedLocation)
    scrollView.getLocationOnScreen(scrollViewLocation)

    val viewTop = focusedLocation[1] - scrollViewLocation[1] + scrollView.scrollY

    // Resolve the caret's line within the focused input so we follow the cursor
    // rather than the input's full bounds (which over-scrolls tall inputs).
    val editText = focusedView as? EditText
    val layout = editText?.layout

    val caretTop: Int
    val caretBottom: Int
    if (editText != null && layout != null) {
      val line = layout.getLineForOffset(editText.selectionEnd.coerceAtLeast(0))
      val textTop = viewTop + editText.totalPaddingTop - editText.scrollY
      caretTop = textTop + layout.getLineTop(line)
      caretBottom = textTop + layout.getLineBottom(line)
    } else {
      // A view that draws its own fields, such as a Compose host, reports the
      // focused one here, or an empty rect when it has none. Others report
      // their bounds, offset by their own scroll.
      val focusedRect = Rect()
      focusedView.getFocusedRect(focusedRect)
      if (focusedRect.isEmpty) focusedView.getDrawingRect(focusedRect)
      caretTop = viewTop + focusedRect.top - focusedView.scrollY
      caretBottom = viewTop + focusedRect.bottom - focusedView.scrollY
    }

    val offset = keyboardScrollOffset.toInt()
    val appliedInset = maxOf(baseBottomInset, keyboardBottomInset) + footerBottomInset
    val visibleHeight = scrollView.height - scrollView.paddingBottom - appliedInset + appliedKeyboardOffset
    val visibleTop = scrollView.scrollY
    val visibleBottom = scrollView.scrollY + visibleHeight

    // An absolute footer floats over the viewport's bottom edge — extend the
    // caret target by the part of it over the visible range. None while the
    // footer inset is applied (the range already ends above it), once the
    // keyboard covers the footer, or when the footer stays behind the keyboard.
    val container = parent as? View
    val footerOcclusion = if (container == null ||
      delegate?.footerAvoidsKeyboard == false ||
      (delegate?.absoluteFooterHeight ?: 0) <= 0
    ) {
      0
    } else {
      val containerLocation = IntArray(2)
      container.getLocationOnScreen(containerLocation)
      val footerTop = containerLocation[1] + (delegate?.absoluteFooterTop ?: 0)
      maxOf(0, scrollViewLocation[1] + visibleHeight - footerTop)
    }

    val targetY = when {
      caretBottom + offset + footerOcclusion > visibleBottom ->
        caretBottom + offset + footerOcclusion - visibleHeight

      caretTop - offset < visibleTop ->
        (caretTop - offset).coerceAtLeast(0)

      else -> return
    }

    if (smooth) {
      scrollView.smoothScrollTo(0, targetY)
    } else {
      scrollView.scrollTo(0, targetY)
    }
  }

  companion object {
    const val TAG_NAME = "TrueSheet"
  }
}
