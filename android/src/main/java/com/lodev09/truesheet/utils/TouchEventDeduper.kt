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

  /**
   * Calls [handle] with [event], unless it was already dispatched.
   *
   * When a view is removed under a finger, Android cancels its touch with a new event whose
   * downTime isn't the gesture's (`ViewGroup.cancelTouchTarget`). JSTouchDispatcher drops a cancel
   * it has no matching down for, so JS would keep the responder and spend the next tap on
   * releasing it. Such a cancel is dispatched with the gesture's own downTime instead.
   */
  fun dispatch(event: MotionEvent, handle: (MotionEvent) -> Unit) {
    if (!shouldDispatch(event)) return

    // JSTouchDispatcher keys the touch by the down's eventTime
    if (event.actionMasked == MotionEvent.ACTION_DOWN) gestureDownTime = event.eventTime

    if (event.actionMasked != MotionEvent.ACTION_CANCEL ||
      gestureDownTime == Long.MIN_VALUE ||
      event.downTime == gestureDownTime
    ) {
      handle(event)
      return
    }

    val cancel = MotionEvent.obtain(gestureDownTime, event.eventTime, event.action, event.x, event.y, event.metaState)
    cancel.source = event.source
    handle(cancel)
    cancel.recycle()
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
