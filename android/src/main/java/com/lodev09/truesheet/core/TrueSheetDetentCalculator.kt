package com.lodev09.truesheet.core

import com.facebook.react.uimanager.PixelUtil.dpToPx
import com.facebook.react.uimanager.PixelUtil.pxToDp
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.util.RNLog
import com.google.android.material.bottomsheet.BottomSheetBehavior

/**
 * Provides screen dimensions and content measurements for detent calculations.
 */
interface TrueSheetDetentCalculatorDelegate {
  val screenHeight: Int
  val coordinatorHeight: Int
  val detents: MutableList<Double>
  val contentHeight: Int
  val headerHeight: Int
  val absoluteHeader: Boolean
  val footerHeight: Int
  val absoluteFooter: Boolean

  /**
   * True while the plugged scrollable is padded by the absolute footer's
   * height (see ScrollableOptions.footerInsetAdjustment) — the footer then
   * counts toward the auto detent like a relative one, so the content ends
   * above it.
   */
  val footerInsetAdjustment: Boolean

  /**
   * True while the auto detent follows the footer's overlap with the
   * keyboard: an absolute footer padding the plugged scrollable, or a
   * relative footer with a plugged scrollable. Plain content keeps the
   * default keyboard sizing.
   */
  val footerKeyboardAdjustment: Boolean
  val footerAvoidsKeyboard: Boolean
  val footerKeyboardOffset: Int
  val peekContentHeight: Int
  val contentBottomInset: Int
  val maxContentHeight: Int?
  val keyboardInset: Int
  val topInset: Int

  /**
   * True while the keyboard holds the sheet up: the collapsed stop then sits at
   * the keyboard-free first detent (the "floor") so a drag-down dismisses the
   * keyboard before it can dismiss the sheet.
   */
  val hasKeyboardFloor: Boolean
}

/**
 * Handles all detent-related calculations for the bottom sheet.
 */
class TrueSheetDetentCalculator(private val reactContext: ThemedReactContext) {

  var delegate: TrueSheetDetentCalculatorDelegate? = null

  private val screenHeight: Int get() = delegate?.screenHeight ?: 0
  private val coordinatorHeight: Int get() = delegate?.coordinatorHeight ?: 0
  private val detents: List<Double> get() = delegate?.detents ?: emptyList()
  private val contentHeight: Int get() = delegate?.contentHeight ?: 0

  private val headerHeight: Int get() = delegate?.headerHeight ?: 0
  private val footerHeight: Int get() = delegate?.footerHeight ?: 0
  private val peekContentHeight: Int get() = delegate?.peekContentHeight ?: 0
  private val contentBottomInset: Int get() = delegate?.contentBottomInset ?: 0
  private val maxContentHeight: Int? get() = delegate?.maxContentHeight
  private val keyboardInset: Int get() = delegate?.keyboardInset ?: 0
  private val footerKeyboardOffset: Int get() = delegate?.footerKeyboardOffset ?: 0
  private val topInset: Int get() = delegate?.topInset ?: 0
  private val hasKeyboardFloor: Boolean get() = delegate?.hasKeyboardFloor == true

  /**
   * An absolute footer floats over the content and contributes no height to
   * the auto detent — unless it pads the scrollable, then the content ends
   * above it like a relative footer.
   */
  private val footerInAuto: Boolean
    get() = delegate?.absoluteFooter == false || delegate?.footerInsetAdjustment == true

  /**
   * Height for auto (-1.0) detents: content + header + footer height.
   * An absolute (floating) header or footer overlaps the content, so it contributes no height.
   */
  private val autoDetentHeight: Int
    get() = contentHeight +
      (if (delegate?.absoluteHeader == true) 0 else headerHeight) +
      (if (footerInAuto) footerHeight else 0)

  /**
   * Bottom inset for auto detents. A footer counted in the auto height owns
   * the sheet's bottom edge, so it absorbs the inset instead of adding it.
   */
  private val autoDetentBottomInset: Int
    get() = if (footerHeight > 0 && footerInAuto) 0 else contentBottomInset

  /**
   * Bottom inset for peek detents. An absolute footer counts toward the peek
   * height and absorbs the inset, so it isn't added again.
   */
  private val peekDetentBottomInset: Int
    get() = if (footerHeight > 0 && delegate?.absoluteFooter == true) 0 else contentBottomInset

  /**
   * Height for peek (-2.0) detents: header + footer + peek content height.
   * A relative footer is pushed off-screen at peek, so it contributes no height.
   * Falls back to 150dp when none is present.
   */
  private val peekDetentHeight: Int
    get() {
      val height = headerHeight +
        (if (delegate?.absoluteFooter == true) footerHeight else 0) +
        peekContentHeight
      return if (height > 0) height else DEFAULT_PEEK_HEIGHT.dpToPx().toInt()
    }

  /**
   * Calculate the height in pixels for a given detent value.
   * @param detent The detent value: -1.0 for content-fit, -2.0 for peek, or 0.0-1.0 for screen fraction
   */
  fun getDetentHeight(detent: Double, includeKeyboard: Boolean = true): Int =
    getDetentHeight(detent, keyboardHeight = if (includeKeyboard) keyboardInset else 0)

  private fun getDetentHeight(detent: Double, keyboardHeight: Int): Int =
    minOf(getKeyboardLiftedHeight(detent, keyboardHeight), screenHeight + contentBottomInset)

  /**
   * How far [keyboardHeight] lifts the last detent, short of the screen top.
   */
  fun getKeyboardLift(keyboardHeight: Int): Int {
    val detent = detents.last()
    return getKeyboardLiftedHeight(detent, keyboardHeight) - getKeyboardLiftedHeight(detent, 0)
  }

  // The detent height with the keyboard, before the screen caps it
  private fun getKeyboardLiftedHeight(detent: Double, keyboardHeight: Int): Int {
    val baseHeight = if (detent == -1.0) {
      autoDetentHeight + autoDetentBottomInset
    } else if (detent == -2.0) {
      peekDetentHeight + peekDetentBottomInset
    } else {
      if (detent <= 0.0 || detent > 1.0) {
        throw IllegalArgumentException("TrueSheet: detent fraction ($detent) must be between 0 and 1")
      }
      (detent * screenHeight).toInt() + contentBottomInset
    }

    // The keyboard covers part of a footer counted in the auto height: a
    // footer behind it (pinned or relative) down to its part above the
    // keyboard, a rising footer only its inset, which rides below the
    // keyboard's top edge — less what keyboardOffset raises it by (see
    // positionFooter).
    val footerKeyboardOverlap = if (keyboardHeight > 0 &&
      footerHeight > 0 &&
      detent == -1.0 &&
      delegate?.footerKeyboardAdjustment == true
    ) {
      if (delegate?.absoluteFooter == true && delegate?.footerAvoidsKeyboard == true) {
        minOf(keyboardHeight, contentBottomInset - footerKeyboardOffset)
      } else {
        minOf(keyboardHeight, footerHeight)
      }
    } else {
      0
    }
    // The keyboard replaces the auto detent's bottom inset instead of stacking on top of it.
    val bottomInsetKeyboardOverlap = if (keyboardHeight > 0 && detent == -1.0) {
      minOf(keyboardHeight, autoDetentBottomInset)
    } else {
      0
    }
    // maxContentHeight caps the content; the keyboard lifts the sheet on top of it, as on iOS.
    val cappedHeight = minOf(
      baseHeight - footerKeyboardOverlap - bottomInsetKeyboardOverlap,
      maxContentHeight ?: Int.MAX_VALUE
    )
    return cappedHeight + keyboardHeight
  }

  fun getBackgroundIndex(sheetTop: Int, displayedIndex: Int): Int {
    if (detents.isEmpty()) return -1

    val height = getVisibleSheetHeight(sheetTop)
    var nextIndex = displayedIndex.coerceIn(0, detents.size - 1)
    var distance = kotlin.math.abs(height - getVisibleSheetHeight(getSheetTopForDetentIndex(nextIndex)))
    for (index in detents.indices) {
      val nextDistance = kotlin.math.abs(height - getVisibleSheetHeight(getSheetTopForDetentIndex(index)))
      if (nextDistance < distance) {
        nextIndex = index
        distance = nextDistance
      }
    }
    return nextIndex
  }

  /**
   * Get the expected sheet top position for a detent index.
   */
  fun getSheetTopForDetentIndex(index: Int): Int {
    if (index < 0 || index >= detents.size) {
      RNLog.w(reactContext, "TrueSheet: Detent index ($index) is out of bounds (0..${detents.size - 1})")
      return coordinatorHeight
    }
    // With a keyboard floor only the last detent stays keyboard-shifted — it's
    // the keyboard-expanded resting position; the stops below it are keyboard-free
    val isKeyboardFreeStop = hasKeyboardFloor && index != detents.size - 1
    return getSheetTop(detents[index], keyboardHeight = if (isKeyboardFreeStop) 0 else keyboardInset)
  }

  /**
   * Top of the lowest stop the sheet can rest at: the keyboard floor while it's
   * active, else the first detent.
   */
  fun getLowestSheetTop(): Int = if (hasKeyboardFloor) getSheetTop(detents[0], keyboardHeight = 0) else getSheetTopForDetentIndex(0)

  /**
   * Top of the first detent lifted by [keyboardHeight] — the lowest stop as if
   * every detent were keyboard-shifted. Takes the animating height so it
   * follows the keyboard in and out.
   */
  fun getFirstSheetTop(keyboardHeight: Int): Int = getSheetTop(detents[0], keyboardHeight)

  /**
   * Top of the half stop while the keyboard floor is active: the keyboard-free
   * second detent, or the floor itself for a single detent.
   */
  fun getKeyboardHalfStopTop(): Int = getSheetTop(detents[minOf(1, detents.size - 1)], keyboardHeight = 0)

  // Clamp to the space the sheet can actually occupy — matching
  // setupSheetDetents. A keyboard-inflated detent height can exceed it,
  // placing the expected top above the screen while the real sheet stops
  // at the top inset.
  private fun getSheetTop(detent: Double, keyboardHeight: Int): Int {
    val maxAvailableHeight = coordinatorHeight - topInset
    return coordinatorHeight - minOf(getDetentHeight(detent, keyboardHeight), maxAvailableHeight)
  }

  /**
   * Calculate visible sheet height from sheet top position.
   */
  fun getVisibleSheetHeight(sheetTop: Int): Int = coordinatorHeight - sheetTop

  /**
   * Convert visible sheet height to position in dp.
   */
  fun getPositionDp(visibleSheetHeight: Int): Float = (screenHeight - visibleSheetHeight).pxToDp()

  /**
   * Returns the raw screen fraction for a detent index (without bottomInset).
   */
  fun getDetentValueForIndex(index: Int): Float {
    if (index < 0 || index >= detents.size) return 0f
    val value = detents[index]
    return if (value == -1.0) {
      autoDetentHeight.toFloat() / screenHeight.toFloat()
    } else if (value == -2.0) {
      peekDetentHeight.toFloat() / screenHeight.toFloat()
    } else {
      value.toFloat()
    }
  }

  // ====================================================================
  // MARK: - State Mapping
  // ====================================================================

  /**
   * Maps detent index to BottomSheetBehavior state based on detent count.
   */
  fun getStateForDetentIndex(index: Int): Int {
    val stateMap = getDetentStateMap() ?: return BottomSheetBehavior.STATE_HIDDEN
    // With a keyboard floor the keyboard-expanded last detent lives at the
    // expanded stop — the half stop (which may share its index) is keyboard-free
    if (hasKeyboardFloor && index == detents.size - 1) return BottomSheetBehavior.STATE_EXPANDED
    return stateMap.entries.find { it.value == index }?.key ?: BottomSheetBehavior.STATE_HIDDEN
  }

  /**
   * Maps BottomSheetBehavior state to detent index.
   * @param detentCount The number of detents the behavior was configured with
   * @return The detent index, or null if state is not mapped
   */
  fun getDetentIndexForState(state: Int, detentCount: Int = detents.size): Int? {
    val stateMap = getDetentStateMap(detentCount) ?: return null
    return stateMap[state]
  }

  /**
   * Returns state-to-index mapping based on detent count.
   */
  private fun getDetentStateMap(detentCount: Int = detents.size): Map<Int, Int>? =
    when (detentCount) {
      // With one detent halfExpandedRatio matches the peek height, so the
      // behavior can settle HALF_EXPANDED at the same position (e.g. an upward
      // drag release) — map it too, or the settle is unmappable
      1 -> mapOf(
        BottomSheetBehavior.STATE_COLLAPSED to 0,
        BottomSheetBehavior.STATE_HALF_EXPANDED to 0,
        BottomSheetBehavior.STATE_EXPANDED to 0
      )

      2 -> mapOf(
        BottomSheetBehavior.STATE_COLLAPSED to 0,
        BottomSheetBehavior.STATE_HALF_EXPANDED to 1,
        BottomSheetBehavior.STATE_EXPANDED to 1
      )

      3 -> mapOf(
        BottomSheetBehavior.STATE_COLLAPSED to 0,
        BottomSheetBehavior.STATE_HALF_EXPANDED to 1,
        BottomSheetBehavior.STATE_EXPANDED to 2
      )

      else -> null
    }

  // ====================================================================
  // MARK: - Interpolation
  // ====================================================================

  /**
   * Find which segment the position falls into for interpolation.
   * @return Triple(fromIndex, toIndex, progress) where progress is 0-1, or null if no detents
   */
  private fun findSegmentForPosition(positionPx: Int): Triple<Int, Int, Float>? {
    val count = detents.size
    if (count == 0) return null

    // A single keyboard-shifted detent can rest down at its keyboard floor —
    // that range is still index 0, not a dismissal
    val floorPos = getLowestSheetTop()

    // Position is below the lowest stop (sheet is being dragged down to dismiss)
    if (positionPx > floorPos) {
      val range = coordinatorHeight - floorPos
      val progress = if (range > 0) (positionPx - floorPos).toFloat() / range else 0f
      return Triple(-1, 0, progress)
    }

    if (count == 1) return Triple(0, 0, 0f)

    val lastPos = getSheetTopForDetentIndex(count - 1)
    // Position is above last detent
    if (positionPx < lastPos) {
      return Triple(count - 1, count - 1, 0f)
    }

    // Find the segment containing this position
    for (i in 0 until count - 1) {
      val pos = getSheetTopForDetentIndex(i)
      val nextPos = getSheetTopForDetentIndex(i + 1)

      // Skip degenerate segments — keyboard growth can clamp adjacent detents
      // to the same top; falling through reports the topmost detent
      if (pos == nextPos) continue

      if (positionPx in nextPos..pos) {
        val range = pos - nextPos
        val progress = if (range > 0) (pos - positionPx).toFloat() / range else 0f
        return Triple(i, i + 1, maxOf(0f, minOf(1f, progress)))
      }
    }

    return Triple(count - 1, count - 1, 0f)
  }

  /**
   * Returns interpolated continuous index (e.g., 0.5 = halfway between detent
   * 0 and 1) and screen fraction for a position, sharing a single segment
   * lookup — this runs on every position frame.
   */
  fun getInterpolatedPositionInfo(positionPx: Int): Pair<Float, Float> {
    if (detents.isEmpty()) return Pair(-1f, 0f)

    val (fromIndex, toIndex, progress) = findSegmentForPosition(positionPx)
      ?: return Pair(0f, getDetentValueForIndex(0))

    if (fromIndex == -1) {
      return Pair(-progress, maxOf(0f, getDetentValueForIndex(0) * (1 - progress)))
    }

    val fromDetent = getDetentValueForIndex(fromIndex)
    val toDetent = getDetentValueForIndex(toIndex)
    return Pair(fromIndex + progress, fromDetent + progress * (toDetent - fromDetent))
  }

  companion object {
    private const val DEFAULT_PEEK_HEIGHT = 150f
  }
}
