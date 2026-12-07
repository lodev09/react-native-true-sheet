package com.lodev09.truesheet.core

import android.content.Context
import android.graphics.RenderEffect
import android.graphics.Shader
import android.os.Build
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import androidx.annotation.RequiresApi
import com.lodev09.truesheet.TrueSheetView

/**
 * Manages TrueSheet stacking behavior.
 * Tracks presented sheets and handles visibility when sheets stack on top of each other.
 */
object TrueSheetStackManager {

  private val presentedSheetStack = mutableListOf<TrueSheetView>()

  /**
   * Returns the topmost presented and visible sheet, skipping sheets that are dismissing.
   * A dismissing sheet can't parent a new one: its dim would suppress the child's own dim
   * and then disappear with it, leaving the child undimmed.
   * Must be called within synchronized block.
   */
  private fun findTopmostSheet(): TrueSheetView? =
    presentedSheetStack.lastOrNull {
      it.viewController.run { isPresented && isSheetVisible && !isBeingDismissed }
    }

  /**
   * Returns the topmost sheet hidden by screen navigation that was presented from the same
   * screen as the given sheet. Sheets presented on the covering screen must not parent to it,
   * or the hidden sheet would receive focus and blur events while it can't be seen.
   * Must be called within synchronized block.
   */
  private fun findScreenHiddenSheet(sheetView: TrueSheetView): TrueSheetView? {
    val screenTag = RNScreensEventObserver.findPresenterScreenTag(sheetView)
    if (screenTag == 0) return null

    return presentedSheetStack.lastOrNull {
      it.viewController.run { isPresented && wasHiddenByScreen && !isBeingDismissed } &&
        it.screensEventObserver?.presenterScreenTag == screenTag
    }
  }

  /**
   * Registers a sheet in the stack and returns its parent sheet if any.
   * Only returns a parent if it's in the same container (e.g., same Screen).
   */
  @JvmStatic
  fun registerSheet(sheetView: TrueSheetView): TrueSheetView? {
    synchronized(presentedSheetStack) {
      val parentSheet = (findTopmostSheet() ?: findScreenHiddenSheet(sheetView))
        ?.takeIf { it.rootContainerView == sheetView.rootContainerView }

      if (!presentedSheetStack.contains(sheetView)) {
        presentedSheetStack.add(sheetView)
      }

      return parentSheet
    }
  }

  /**
   * Unregisters a sheet from the stack.
   */
  @JvmStatic
  fun unregisterSheet(sheetView: TrueSheetView) {
    synchronized(presentedSheetStack) {
      presentedSheetStack.remove(sheetView)
    }
  }

  /**
   * Updates parent sheet translation based on the child sheet's position.
   */
  @JvmStatic
  fun updateParentTranslation(sheetView: TrueSheetView) {
    if (sheetView.viewController.parentSheetView == null) return

    // Post to ensure layout is complete before reading position
    sheetView.viewController.post {
      // The child may have started dismissing since this was posted. A finished dismiss clears parentSheetView.
      if (sheetView.viewController.isBeingDismissed) return@post
      val parentSheet = sheetView.viewController.parentSheetView ?: return@post

      val childMinSheetTop = sheetView.viewController.detentCalculator.getSheetTopForDetentIndex(0)
      val childCurrentSheetTop = sheetView.viewController.detentCalculator.getSheetTopForDetentIndex(
        sheetView.viewController.currentDetentIndex
      )
      // Cap to minimum detent position. A child pushed down by its own child sits below its detent, and the parent
      // must follow it there, or re-placing the stack (as on resume) brings the parent up above the top sheet.
      val childSheetTop = maxOf(childMinSheetTop, childCurrentSheetTop + sheetView.viewController.currentTranslationY)
      parentSheet.updateTranslationForChild(childSheetTop)
    }
  }

  /**
   * Returns all sheets presented on top of the given sheet (children/descendants)
   * that are in the same container. Returns them in reverse order (top-most first) for proper dismissal.
   */
  @JvmStatic
  fun getSheetsAbove(sheetView: TrueSheetView): List<TrueSheetView> {
    synchronized(presentedSheetStack) {
      val index = presentedSheetStack.indexOf(sheetView)
      if (index < 0 || index >= presentedSheetStack.size - 1) return emptyList()
      val rootContainer = sheetView.rootContainerView
      return presentedSheetStack.subList(index + 1, presentedSheetStack.size)
        .filter { it.rootContainerView == rootContainer }
        .reversed()
    }
  }

  @JvmStatic
  fun removeSheet(sheetView: TrueSheetView) {
    synchronized(presentedSheetStack) {
      presentedSheetStack.remove(sheetView)
    }
  }

  @JvmStatic
  fun clear() {
    synchronized(presentedSheetStack) {
      presentedSheetStack.clear()
    }
  }

  /**
   * Returns true if the given sheet is the topmost presented sheet in its container.
   */
  @JvmStatic
  fun isTopmostSheet(sheetView: TrueSheetView): Boolean {
    synchronized(presentedSheetStack) {
      val rootContainer = sheetView.rootContainerView
      return presentedSheetStack.lastOrNull { it.rootContainerView == rootContainer } == sheetView
    }
  }

  /**
   * Returns the topmost presented sheet, or null if none.
   */
  @JvmStatic
  fun getTopmostSheet(): TrueSheetView? {
    synchronized(presentedSheetStack) {
      return findTopmostSheet()
    }
  }

  private class BackgroundViewState(view: View) {
    val accessibility = view.importantForAccessibility
    val descendantFocusability = (view as? ViewGroup)?.descendantFocusability
    val focusableInTouchMode = view.isFocusableInTouchMode
    val focusable = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      view.focusable
    } else if (view.isFocusable) {
      View.FOCUSABLE
    } else {
      View.NOT_FOCUSABLE
    }

    fun restore(view: View) {
      view.importantForAccessibility = accessibility
      if (view is ViewGroup) view.descendantFocusability = descendantFocusability!!
      view.isFocusableInTouchMode = focusableInTouchMode
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        view.setFocusable(focusable)
      } else {
        view.isFocusable = focusable == View.FOCUSABLE
      }
    }
  }

  private val savedBackgroundState = HashMap<View, BackgroundViewState>()

  /**
   * Hides what sheets block from accessibility, mirroring BottomSheetDialog behavior. Sheets
   * live in the same window as the app content, so without this TalkBack can traverse behind
   * them. Hides a sheet covered by one presented over it, and in each root container
   * everything behind its topmost dimmed sheet. Views above it stay reachable, and so do
   * overlays, which draw above every sheet from any index. Hidden views can't take keyboard or
   * D-pad focus either, so Tab and the arrow keys stay out of them, and focus on one moves into
   * the topmost sheet of its root.
   *
   * Derived from the current stack state and idempotent — call whenever a
   * sheet presents, dismisses, settles, or changes its dim state.
   */
  @JvmStatic
  fun updateBackgroundAccessibility() {
    synchronized(presentedSheetStack) {
      val activeSheets = presentedSheetStack.filter {
        it.viewController.run { isPresented && isSheetVisible && !isBeingDismissed }
      }
      val hiddenViews = HashSet<View>()

      for ((index, sheet) in activeSheets.withIndex()) {
        val sheetsAbove = activeSheets.drop(index + 1).filter { it.rootContainerView == sheet.rootContainerView }
        if (sheet.isCoveredBy(sheetsAbove)) sheet.viewController.coordinatorLayout?.let { hiddenViews.add(it) }
      }

      val roots = HashSet<ViewGroup>()
      for (sheet in activeSheets.asReversed()) {
        if (!sheet.viewController.isDimmedAtCurrentDetent) continue
        val coordinator = sheet.viewController.coordinatorLayout ?: continue
        val root = coordinator.parent as? ViewGroup ?: continue
        if (!roots.add(root)) continue

        for (i in 0 until root.indexOfChild(coordinator)) {
          val child = root.getChildAt(i)
          if (child !is TrueSheetOverlayRootView) hiddenViews.add(child)
        }
      }

      // Also restores views that left their root, or whose root no longer has a dimmed sheet
      savedBackgroundState.keys.filter { it !in hiddenViews }.forEach {
        savedBackgroundState.remove(it)!!.restore(it)
      }
      for (view in hiddenViews) {
        savedBackgroundState.getOrPut(view) { BackgroundViewState(view) }
        view.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
        if (view is ViewGroup) view.descendantFocusability = ViewGroup.FOCUS_BLOCK_DESCENDANTS
      }

      // Blocking descendant focus leaves a focused view focused
      for (view in hiddenViews) {
        val focused = view.findFocus() ?: continue
        activeSheets.lastOrNull { it.viewController.coordinatorLayout?.parent === view.parent }
          ?.viewController?.takeFocus(focused)
      }
      // Disabling a focused view can move focus immediately. Save and hand it off first.
      hiddenViews.forEach { it.isFocusable = false }
    }
  }

  /**
   * Whether [sheetsAbove] together hide this sheet from view. Sheets reach the bottom, so one
   * whose top is no lower hides the columns it spans whole; the sheet is covered once those
   * spans leave no gap across its width. Tops are the detent tops plus the stack translation,
   * which a parent rides down behind its child by (unless expanded).
   */
  private fun TrueSheetView.isCoveredBy(sheetsAbove: List<TrueSheetView>): Boolean {
    val sheet = viewController.sheetView ?: return false
    // Not laid out yet
    if (sheet.right <= sheet.left) return false

    val top = stackedSheetTop
    val spans = sheetsAbove
      .filter { it.stackedSheetTop <= top }
      .mapNotNull { it.viewController.sheetView }
      .sortedBy { it.left }

    var coveredTo = sheet.left
    for (span in spans) {
      if (span.left > coveredTo) return false
      coveredTo = maxOf(coveredTo, span.right)
      if (coveredTo >= sheet.right) return true
    }
    return false
  }

  private val TrueSheetView.stackedSheetTop: Int
    get() = viewController.run { detentCalculator.getSheetTopForDetentIndex(currentDetentIndex) + currentTranslationY }

  private val blurredViews = HashMap<View, Float>()
  private var crossWindowBlurEnabled: Boolean? = null

  /**
   * Whether a blur can render: Android 12+, unless the system turns window blurs off for
   * battery saver, a device that can't keep up, or the user's settings. Presented sheets
   * update their blurs as it changes.
   */
  @JvmStatic
  fun isBlurEnabled(context: Context): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return false
    crossWindowBlurEnabled?.let { return it }

    val windowManager = context.getSystemService(WindowManager::class.java)
    windowManager.addCrossWindowBlurEnabledListener { enabled ->
      crossWindowBlurEnabled = enabled
      synchronized(presentedSheetStack) { presentedSheetStack.toList() }
        .filter { it.viewController.isPresented }
        .forEach { it.viewController.updateBlurs() }
    }
    return windowManager.isCrossWindowBlurEnabled.also { crossWindowBlurEnabled = it }
  }

  /**
   * Blurs every view behind a sheet with a dim blur by the strongest blur among the sheets
   * above it: app content and lower sheets. Overlays render above every sheet and stay sharp.
   *
   * Derived from the current stack state and idempotent — call whenever a sheet's blur radius changes.
   */
  @RequiresApi(Build.VERSION_CODES.S)
  @JvmStatic
  fun updateDimBlur() {
    synchronized(presentedSheetStack) {
      val sheetRadii = presentedSheetStack
        .mapNotNull { sheet -> sheet.viewController.run { coordinatorLayout?.let { it to dimBlurRadius } } }
        .toMap()

      val radii = HashMap<View, Float>()
      sheetRadii.keys.mapNotNull { it.parent as? ViewGroup }.toSet().forEach { root ->
        var radius = 0f
        for (i in root.childCount - 1 downTo 0) {
          val child = root.getChildAt(i)
          if (child is TrueSheetOverlayRootView) continue
          if (radius >= 0.5f) radii[child] = radius
          sheetRadii[child]?.let { radius = maxOf(radius, it) }
        }
      }

      // Includes views of a dismissed sheet's root that are no longer behind any blur
      blurredViews.keys.filter { it !in radii }.forEach {
        it.setRenderEffect(null)
        blurredViews.remove(it)
      }
      radii.forEach { (view, radius) ->
        if (blurredViews[view] == radius) return@forEach
        view.setRenderEffect(RenderEffect.createBlurEffect(radius, radius, Shader.TileMode.CLAMP))
        blurredViews[view] = radius
      }
    }
  }

  /**
   * Returns the root presented sheet for dismissAll.
   * Starts from the topmost sheet and walks up to find the root of its stack.
   * Stops at modal boundary (parent hidden by modal) or when there's no parent.
   */
  @JvmStatic
  fun getRootSheet(): TrueSheetView? {
    synchronized(presentedSheetStack) {
      val topmost = presentedSheetStack.lastOrNull { it.viewController.isPresented } ?: return null

      var current: TrueSheetView = topmost
      while (true) {
        val parent = current.viewController.parentSheetView ?: return current

        if (parent.viewController.wasHiddenByScreen) {
          return current
        }

        current = parent
      }
    }
  }
}
