package com.lodev09.truesheet.utils

import android.view.MotionEvent

/**
 * Guards a nested RootView against dispatching the same [MotionEvent] to JS twice, and against
 * losing the cancel of a view removed mid-touch.
 *
 * An event that no child consumes reaches both `onInterceptTouchEvent` and `onTouchEvent`,
 * so dispatching from both starts a second JS touch stream for the same gesture.
 *
 * A plain root can live with that, but the sheet's roots are nested: touches that hit no
 * React child resolve to the root's own tag, and the second stream then finds that view
 * already holding the responder, so React only asks its ancestors - handing the touch to
 * touchables outside the sheet.
 */
internal class TouchEventDeduper {
  private var downTime = Long.MIN_VALUE
  private var eventTime = Long.MIN_VALUE
  private var action = -1
  private var gestureDownTime = Long.MIN_VALUE
  private var pointers = arrayOf(MotionEvent.PointerProperties())
  private var coords = arrayOf(MotionEvent.PointerCoords())

  /**
   * Calls [handle] with [event], unless it was already dispatched.
   *
   * When a view is removed under a finger, Android cancels its touch with a new event whose
   * downTime isn't the gesture's (`ViewGroup.cancelTouchTarget`). JSTouchDispatcher drops a cancel
   * it has no matching down for, so JS would keep the responder and spend the next tap on
   * releasing it. Android also reports only pointer 0, so restore the active pointers too.
   */
  fun dispatch(event: MotionEvent, handle: (MotionEvent) -> Unit) {
    if (!shouldDispatch(event)) return

    // JSTouchDispatcher keys the touch by the down's eventTime
    val start = gestureDownTime
    when (event.actionMasked) {
      MotionEvent.ACTION_DOWN -> gestureDownTime = event.eventTime
      MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> gestureDownTime = Long.MIN_VALUE
    }

    if (gestureDownTime != Long.MIN_VALUE) updatePointers(event)

    if (event.actionMasked != MotionEvent.ACTION_CANCEL || start == Long.MIN_VALUE || event.downTime == start) {
      handle(event)
      return
    }

    val cancel = MotionEvent.obtain(
      start, event.eventTime, MotionEvent.ACTION_CANCEL, pointers.size, pointers, coords,
      event.metaState, event.buttonState, event.xPrecision, event.yPrecision,
      event.deviceId, event.edgeFlags, event.source, event.flags
    )
    try {
      handle(cancel)
    } finally {
      cancel.recycle()
    }
  }

  private fun updatePointers(event: MotionEvent) {
    val lifting = event.actionMasked == MotionEvent.ACTION_POINTER_UP
    val count = if (lifting) event.pointerCount - 1 else event.pointerCount
    if (pointers.size != count) {
      pointers = Array(count) { MotionEvent.PointerProperties() }
      coords = Array(count) { MotionEvent.PointerCoords() }
    }

    var index = 0
    for (i in 0 until event.pointerCount) {
      if (lifting && i == event.actionIndex) continue
      event.getPointerProperties(i, pointers[index])
      event.getPointerCoords(i, coords[index])
      index++
    }
  }

  private fun shouldDispatch(event: MotionEvent): Boolean {
    if (event.downTime == downTime && event.eventTime == eventTime && event.action == action) {
      return false
    }

    downTime = event.downTime
    eventTime = event.eventTime
    action = event.action
    return true
  }
}
