# Troubleshooting

Common issues and fixes when using TrueSheet, organized by symptom.

## Table of Contents

- [Dark background colors shift over full-screen modals](#dark-background-colors-shift-over-full-screen-modals)
- [Background color no longer tints the blur](#background-color-no-longer-tints-the-blur)
- [Need custom blur intensity](#need-custom-blur-intensity)
- [Content renders with zero height or gets clipped](#content-renders-with-zero-height-or-gets-clipped)
- [Blank screen after modal dismiss (iOS)](#blank-screen-after-modal-dismiss-ios)
- [Sheet stays on screen after unmounting (iOS)](#sheet-stays-on-screen-after-unmounting-ios)
- [Sheet snaps without animation on keyboard dismiss (iOS, RN 0.83–0.85)](#sheet-snaps-without-animation-on-keyboard-dismiss-ios-rn-083085)
- [Gesture handler not working (Android)](#gesture-handler-not-working-android)
- [initialDetentIndex sheet covers or misses a deep-linked screen (iOS)](#initialdetentindex-sheet-covers-or-misses-a-deep-linked-screen-ios)
- [Sheet route shows briefly before a redirect (Web)](#sheet-route-shows-briefly-before-a-redirect-web)
- [View trails the sheet while dragging (Web)](#view-trails-the-sheet-while-dragging-web)
- [Large title doesn't collapse on scroll (iOS)](#large-title-doesnt-collapse-on-scroll-ios)
- [Sheet floats with side and bottom margins (iOS 26+)](#sheet-floats-with-side-and-bottom-margins-ios-26)
- [Sheet pushed off-screen when the keyboard opens (Android)](#sheet-pushed-off-screen-when-the-keyboard-opens-android)
- [Gap above the keyboard](#gap-above-the-keyboard)
- [Doubled bottom padding in footer or scroll content](#doubled-bottom-padding-in-footer-or-scroll-content)
- [Last scroll item hidden behind an absolute footer](#last-scroll-item-hidden-behind-an-absolute-footer)
- [Overlays render behind the sheet](#overlays-render-behind-the-sheet)
- [Zoom transition doesn't run (iOS)](#zoom-transition-doesnt-run-ios)
- [Sheet screen crashes: ScreenContainer is not attached under ReactRootView (Android)](#sheet-screen-crashes-screencontainer-is-not-attached-under-reactrootview-android)
- [Sheet lands on the wrong detent after changing detents](#sheet-lands-on-the-wrong-detent-after-changing-detents)
- ['auto' detent is too short or wrong on first present](#auto-detent-is-too-short-or-wrong-on-first-present)
- [@expo/ui Host opens small, then grows](#expoui-host-opens-small-then-grows)
- [Keyboard hides input](#keyboard-hides-input)
- [autoFocus input doesn't focus on the next present](#autofocus-input-doesnt-focus-on-the-next-present)
- [Sheet doesn't build (Xcode version)](#sheet-doesnt-build-xcode-version)
- [EAS Build fails](#eas-build-fails)
- [Patched react-native-screens not applied on EAS](#patched-react-native-screens-not-applied-on-eas)

---

## Dark background colors shift over full-screen modals

**Cause:** On supported iOS 26.1+, the native color effect can shift dark, low-chroma colors.

**Fix:** Paint an exact opaque color with the background wrapper:

```tsx
<TrueSheet backgroundStyle={{ backgroundColor: '#18202b' }} />
```

## Background color no longer tints the blur

**Cause:** On iOS, `backgroundBlur` takes precedence over `backgroundColor`.

**Fix:** Move the tint to `backgroundStyle.backgroundColor`:

```tsx
<TrueSheet
  backgroundBlur="system-material"
  backgroundStyle={{ backgroundColor: 'rgba(0, 122, 255, 0.25)' }}
/>
```

For tinted Liquid Glass, omit `backgroundBlur` and `backgroundColor`.

## Need custom blur intensity

**Cause:** v4 removes `blurOptions`. The built-in blur uses system intensity and ignores touches.

**Fix:** Use a third-party blur in `background`, sized with `StyleSheet.absoluteFill`.
See the [custom blur example](advanced-patterns.md#custom-blur). The blur library controls platform support.

## Content renders with zero height or gets clipped

**Symptom:** `flex: 1` children render with zero height, content taller than the sheet gets clipped, or a `FlashList` renders a blank sheet.

**Cause:** In v4, the sheet's content lays out naturally — it wraps its children's height like a regular view, instead of filling the sheet.

**Fixes:**

1. **`flex: 1` children collapse** — pass `flex: 1` via the sheet's `style` prop so the content fills the sheet's visible height:
   ```tsx
   <TrueSheet style={{ flex: 1 }} detents={[0.5, 1]}>
     <View style={{ flex: 1 }}>{/* now fills */}</View>
   </TrueSheet>
   ```
2. **Content taller than the sheet gets clipped** — use a ScrollView plugged via `scrollableRef` with `flex: 1` on the sheet's `style`, or size your layout with `flexGrow`, `flexBasis`, or fixed heights.
3. **`FlashList` blank with `'auto'`** (rows exist in the accessibility tree but nothing draws) — FlashList wraps its scroll view in a `flex: 1` view that collapses to zero height. Add `style={{ flex: 1 }}` to the sheet; `'auto'` still sizes it to the list:
   ```tsx
   <TrueSheet detents={['auto']} scrollableRef={listRef} style={{ flex: 1 }}>
     <FlashList ref={listRef} data={data} renderItem={renderItem} />
   </TrueSheet>
   ```
4. **Still misbehaving?** Move the sheet higher in the component tree — a container may interfere with the sheet's content rendering.

## Blank screen after modal dismiss (iOS)

**Symptom:** Screen goes blank after dismissing a React Native `Modal` when a sheet is also visible.

**Cause:** React Native bug — dismissing a Modal with another view controller presented on top only dismisses the topmost one, leaving the Modal inconsistent. A fix is pending upstream ([PR #55005](https://github.com/facebook/react-native/pull/55005)).

**Fix:** Dismiss the sheet first, then dismiss the Modal:

```tsx
await sheet.current?.dismiss()
setModalVisible(false)
```

## Sheet stays on screen after unmounting (iOS)

**Symptom:** A sheet removed from the tree while presented stays on screen and blocks touches. Or a sheet mounted in the same render as the unmount gets no `onWillPresent`/`onDidPresent`, and its `scrollableRef` inputs stay under the keyboard.

**Cause:** Unmount never dismisses — a known limitation, not a bug. Fabric reuses the presented native sheet, so a sheet mounted in the same render takes it over and skips its present setup. Android and Web close without animation.

**Fix:** Keep the sheet mounted (content is lazy), or dismiss before unmounting:

```tsx
await sheet.current?.dismiss()
setIsMenuOpen(false)
setIsFormOpen(true)
```

Before a whole screen unmounts (e.g. sign-out), call `await TrueSheet.dismissAll()`.

## Sheet snaps without animation on keyboard dismiss (iOS, RN 0.83–0.85)

**Symptom:** On React Native 0.83–0.85, the sheet snaps back to its detent without animation when the keyboard is dismissed.

**Cause:** RN 0.83 made `canBecomeFirstResponder` return `YES` on every `RCTViewComponentView`, disrupting `UISheetPresentationController`'s keyboard avoidance animation. Fixed upstream in RN 0.86.

**Fix:** Apply the [react-native patch](https://github.com/lodev09/react-native-true-sheet/blob/v3/.yarn/patches/react-native-npm-0.85.3.patch) that gates it behind the `enableImperativeFocus` feature flag. Remove the patch once on 0.86+.

## Gesture handler not working (Android)

**Symptom:** Gestures (swipe, tap) from `react-native-gesture-handler` don't fire inside the sheet.

**Fix:** Wrap sheet content in `GestureHandlerRootView` with `flexGrow: 1`:

```tsx
import { GestureHandlerRootView } from 'react-native-gesture-handler'

<TrueSheet detents={[0.5, 1]}>
  <GestureHandlerRootView style={{ flexGrow: 1 }}>
    {/* Your gesture-enabled content */}
  </GestureHandlerRootView>
</TrueSheet>
```

Use `flexGrow: 1` instead of `flex: 1` — the sheet's content wraps its natural height by default, so a `flex: 1` child collapses to zero height. Alternatively, pass `flex: 1` via the sheet's `style` prop to fill the sheet.

## initialDetentIndex sheet covers or misses a deep-linked screen (iOS)

**Symptom:** On a cold start, a deep link opens a modal or a sheet-navigator sheet over a screen with an `initialDetentIndex` sheet. That sheet presents on top of the deep-linked screen, or doesn't present at all.

**Cause:** The sheet presents while the deep-linked screen is still opening.

**Fix:** Hold `initialDetentIndex` at `-1` until the screen is focused, then flip it to `0` — don't call `present()` on focus. See [Deep linking](./advanced-patterns.md#deep-linking).

## Sheet route shows briefly before a redirect (Web)

**Symptom:** On web, a sheet-navigator route that redirects or calls `router.back()` on its first render shows its sheet for a moment before it closes.

**Cause:** Expo Router loads web routes lazily by default (`asyncRoutes`), so the route's screen renders only after its sheet has opened.

**Fix:** Redirect before navigating to the sheet route, or turn off async routes for web: `['expo-router', { asyncRoutes: { web: false } }]` in the app config plugins. Every route then ships in the initial web bundle.

## View trails the sheet while dragging (Web)

**Symptom:** On web, a view moved from `onPositionChange` or `animatedPosition` (e.g. a floating button) lags about a frame behind the sheet during a touch drag.

**Cause:** The browser scrolls the sheet before JS hears about it. Known limitation.

**Fix:** Accept it, or move the view with a `ScrollTimeline` during the drag. See [Views that follow the sheet](./advanced-patterns.md#views-that-follow-the-sheet).

## Large title doesn't collapse on scroll (iOS)

**Symptom:** With a native stack's `headerLargeTitleEnabled`, the large title stays expanded while the screen scrolls.

**Cause:** iOS tracks the scroll view through the screen's first child. A `TrueSheet` rendered before the scroll view takes that spot.

**Fix:** Render `<TrueSheet>` after the scroll view.

## Sheet floats with side and bottom margins (iOS 26+)

**Symptom:** On iPhone, the sheet floats as an inset card at partial detents (e.g. `0.6`) and only attaches to the screen edges at `1`.

**Cause:** The Liquid Glass sheet layout from `UISheetPresentationController`. No public API changes it. `presentation`, `placement`, `maxContentWidth`, and `insetAdjustment` have no effect.

**Fix:** Opt out of Liquid Glass app-wide with `UIDesignRequiresCompatibility` (see [Liquid Glass](./advanced-patterns.md#liquid-glass-ios-26)). `backgroundColor`/`backgroundBlur` only replace the effect, the sheet still floats. iOS 27+ ignores the key in apps built with the iOS 27 SDK or later.

## Sheet pushed off-screen when the keyboard opens (Android)

**Symptom:** Focusing an input low in the sheet (e.g. in the footer) pushes the sheet's top and header off-screen and leaves a gap above the keyboard.

**Cause:** The activity uses `android:windowSoftInputMode="adjustPan"` (Expo: `softwareKeyboardLayoutMode: 'pan'`). Android pans the whole window on top of the sheet's own keyboard handling.

**Fix:** Use `adjustResize` (the React Native and Expo default). If the rest of the app needs `adjustPan`, switch while the sheet is presented, e.g. with `react-native-keyboard-controller`:

```tsx
<TrueSheet
  onWillPresent={() => KeyboardController.setInputMode(AndroidSoftInputModes.SOFT_INPUT_ADJUST_RESIZE)}
  onDidDismiss={() => KeyboardController.setDefaultMode()}
>
```

## Gap above the keyboard

**Symptom:** A gap appears between the keyboard and the scroll content or footer.

**Cause:** Your content or footer renders its own bottom padding, which stacks on top of the sheet's keyboard inset.

**Fixes:**

- Scroll content: pass a negative `keyboardOffset` in `scrollableOptions` to cancel the padding, e.g. `scrollableOptions={{ keyboardOffset: -insets.bottom }}`.
- Absolute footer: pass a negative `keyboardOffset` in `footerOptions` to tuck the padding behind the keyboard, e.g. `footerOptions={{ position: 'absolute', keyboardOffset: -16 }}`.

## Doubled bottom padding in footer or scroll content

**Symptom:** Extra spacing at the bottom of the footer or the last scroll item.

**Cause:** v4 handles the bottom safe-area inset natively — the footer absorbs it as padding, and a plugged scrollable gets it while the content can scroll. Manual `useSafeAreaInsets()` padding gets applied twice.

**Fix:** Remove manual safe-area padding from the footer and scroll content. To manage it yourself instead, opt out with `scrollableOptions={{ contentInsetAdjustment: 'never' }}` (scrollable) or `insetAdjustment="never"` (whole sheet).

## Last scroll item hidden behind an absolute footer

**Symptom:** The end of a `ScrollView`/`FlatList` sits under a `footerOptions={{ position: 'absolute' }}` footer and can't be scrolled into view.

**Cause:** An absolute footer floats over the content and takes no layout space, so the scroll view extends behind it. The sheet only pads a scrollable it knows about.

**Fix:** Pass the scroll view via `scrollableRef` and keep `contentInsetAdjustment` at `'automatic'` (default) or `'footer'` — the scroll content is padded by the measured footer height and the footer counts toward the `'auto'` detent. Remove any hard-coded `paddingBottom: FOOTER_HEIGHT` from `contentContainerStyle`, or it doubles up.

## Overlays render behind the sheet

**Symptom:** Dropdowns, toasts, or dialogs from portal-based libraries render behind the sheet.

**Cause:** Sheets are presented natively, above the React Native view hierarchy.

**Fix:** Render overlays in `TrueSheetOverlay`. See [Advanced Patterns: Overlays on sheets](./advanced-patterns.md#overlays-on-sheets).

## Zoom transition doesn't run (iOS)

**Symptom:** With `transitionRef` set, the sheet still slides up from the bottom.

**Cause:** iOS 17 or below, `transitionOptions.type` is not `'zoom'`, or the ref doesn't reach a native view when `present()` runs. A view that React flattens away (e.g. a plain `View` with no style) has no native view, and a ref that's still `null` resolves to no source.

**Fix:** Point `transitionRef` at a view that renders natively (a `Pressable`, a `View` with a background, or any view with `collapsable={false}`), and call `present()` after it mounts. Check the device runs iOS 18+.

## Sheet screen crashes: ScreenContainer is not attached under ReactRootView (Android)

**Symptom:** Presenting a sheet screen (Sheet Navigator / Expo Router) or rendering inside `TrueSheetOverlay` crashes on Android with `IllegalStateException: ScreenContainer is not attached under ReactRootView`.

**Cause:** A `react-native-screens` container (native stack, bottom tabs, drawer) is rendered inside a sheet screen or overlay. Sheets and overlays render outside the app's root view, where `react-native-screens` can't attach.

**Fix:** Keep native stacks in the base screen (the first screen is a regular view, so wrapping your app there works). Don't nest them in sheet screens or overlays. For multi-step flows inside a sheet, make each step its own sheet screen (Expo Router: sibling routes under the `Sheet` layout, no nested `_layout.tsx` with `<Stack>`). See [Advanced Patterns: Nesting navigators](./advanced-patterns.md#nesting-navigators).

## Sheet lands on the wrong detent after changing detents

**Symptom:** After changing `detents` while the sheet is presented, a `resize()` lands on the wrong detent, or `detentBackgrounds`/`dimmedDetentIndex` apply to the wrong one.

**Cause:** The sheet keeps its detent through a `detents` change (its index may shift). A `resize()` or `present()` called right after the change can reach the native sheet first and run against the old detents — on Android even from an effect. Index-based props don't follow along.

**Fix:** Defer the call so the new detents land first, and change index-based props with `detents`:

```tsx
const detents: SheetDetent[] = hasPeek ? ['peek', 0.45, 1] : [0.45, 1]

const showPlace = () => {
  setHasPeek(true)
  setTimeout(() => sheet.current?.resize(2))
}

return <TrueSheet ref={sheet} detents={detents} dimmedDetentIndex={detents.indexOf(1)} />
```

## 'auto' detent is too short or wrong on first present

**Symptom:** A sheet with `detents={['auto']}` opens at the wrong height when content loads asynchronously, then corrects itself.

**Cause:** Content mounts lazily on first `present()`, so `'auto'` measures before the content settles.

**Fix:** Set `lazy={false}` to mount content immediately without presenting, then call `present()` after your readiness signal (native only). SwiftUI-hosted views still only measure during presentation.

```tsx
<TrueSheet ref={sheet} lazy={false} detents={['auto']}>
```

## @expo/ui Host opens small, then grows

**Symptom:** With `detents={['auto']}`, a sheet containing `@expo/ui`'s `<Host matchContents>` opens small, then grows to fit the content.

**Cause:** Compose/SwiftUI content only measures once attached to a window, and sheet content attaches on `present()`. The `Host` reports its size mid-animation. `lazy={false}` doesn't help — it mounts earlier but doesn't attach.

**Fix:** Give the `Host` a known height instead of `matchContents`:

```tsx
const [height, setHeight] = useState(480);

<Host
  style={{ height }}
  onLayoutContent={({ nativeEvent }) => nativeEvent.height > 0 && setHeight(nativeEvent.height)}
>
  <DateTimePicker displayedComponents="date" variant="picker" />
</Host>
```

## Keyboard hides input

**Symptom:** TextInput inside the sheet is obscured by the keyboard.

TrueSheet has built-in keyboard avoidance — this usually means something else is wrong:

1. **Plug the scroll view via `scrollableRef`** — the sheet auto-scrolls to keep the focused input visible. Add `keyboardScrollOffset` for extra spacing:
   ```tsx
   <TrueSheet scrollableRef={scrollableRef} scrollableOptions={{ keyboardScrollOffset: 16 }}>
   ```
2. **Footer behavior**: an **absolute** footer (`footerOptions={{ position: 'absolute' }}`) rises above the keyboard automatically. Set `avoidKeyboard: false` to keep it behind the keyboard. With footer inset adjustment enabled, a tall footer retains scroll padding for the portion above the keyboard. A **relative** footer (default) stays in the layout flow behind the keyboard.

## autoFocus input doesn't focus on the next present

**Symptom:** A `TextInput` with `autoFocus` focuses on the first present, but not after the sheet is dismissed and presented again.

**Cause:** `autoFocus` only fires when the input mounts. With `lazy={false}`, content stays mounted after dismiss.

**Fix:** Focus the input in `onWillPresent` (keyboard rises with the sheet) or `onDidPresent` (after it lands):

```tsx
<TrueSheet lazy={false} onWillPresent={() => inputRef.current?.focus()}>
```

## Sheet doesn't build (Xcode version)

**Requirement:** Xcode 26.1+ for Liquid Glass support and latest TrueSheet features.

Check your Xcode version: `xcodebuild -version`

## EAS Build fails

For Expo EAS builds, ensure you're using a build image with Xcode 26.1+:

```json
// eas.json
{
  "build": {
    "production": {
      "ios": {
        "image": "latest"
      }
    }
  }
}
```

## Patched react-native-screens not applied on EAS

**Symptom:** On Expo SDK 56+ EAS builds, the sheet dismisses when navigating (or a full-screen modal fails to present over it), even though it works locally with the [react-native-screens patch](./advanced-patterns.md#navigating-from-sheets) applied.

**Cause:** Expo SDK 56+ ships `react-native-screens` as a precompiled XCFramework on EAS — patches applied via `patch-package`/`pnpm patch`/Yarn `patches` are silently ignored, while local builds compile from source.

**Fix:** Build from source. Either disable precompiled modules per profile in `eas.json`:

```json
{
  "build": {
    "development": { "env": { "EXPO_USE_PRECOMPILED_MODULES": "0" } },
    "production": { "env": { "EXPO_USE_PRECOMPILED_MODULES": "0" } }
  }
}
```

Or opt out only `react-native-screens` in `package.json` (keeps everything else precompiled):

```json
{
  "expo": {
    "autolinking": {
      "ios": { "buildFromSource": ["react-native-screens"] }
    }
  }
}
```

Avoid `ios.buildReactNativeFromSource: true` — it rebuilds RN core and is much slower.
