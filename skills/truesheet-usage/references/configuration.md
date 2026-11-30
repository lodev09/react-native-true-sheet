# Configuration Reference

Every TrueSheet prop with type, default value, and platform support.

**Legend:** 🍎 iOS · 🤖 Android · 🌐 Web

## Table of Contents

- [Sheet identity and control](#sheet-identity-and-control)
- [Sizing and detents](#sizing-and-detents)
- [Appearance](#appearance)
- [Blur](#blur)
- [Grabber](#grabber)
- [Accessibility](#accessibility)
- [Interaction](#interaction)
- [Dimming](#dimming)
- [Header and Footer](#header-and-footer)
- [Scrolling](#scrolling)
- [Layout and positioning](#layout-and-positioning)
- [Transitions](#transitions)
- [Initial presentation](#initial-presentation)
- [Web-specific](#web-specific)

---

## Sheet identity and control

| Prop | Type | Default | Platforms | Description |
|------|------|---------|-----------|-------------|
| `ref` | `React.Ref<TrueSheet>` | — | 🍎🤖🌐 | Imperative handle for `present`, `dismiss`, `resize` |
| `name` | `string` | — | 🍎🤖🌐 | Unique identifier for global method access. Must be unique across the app |

## Sizing and detents

| Prop | Type | Default | Platforms | Description |
|------|------|---------|-----------|-------------|
| `detents` | `SheetDetent[]` | `[0.5, 1]` | 🍎🤖🌐 | Up to 3 snap heights, sorted smallest → largest. Values: `'auto'`, `'peek'`, or `0`–`1` |
| `maxContentHeight` | `number` | — | 🍎🤖🌐 | Absolute max height in dp |
| `maxContentWidth` | `number` | — | 🍎🤖🌐 | Max width. Android/Web default to 640dp; iOS uses the system width. Ignored on phones in portrait |

**`SheetDetent` values:**

| Value | Platforms | Description |
|-------|-----------|-------------|
| `'auto'` | 🍎 16+ 🤖🌐 | Size to the content's natural height. With a plugged scrollable, sizes to the scroll content and resizes as it grows/shrinks |
| `'peek'` | 🍎 16+ 🤖🌐 | Collapsed height from the measured `header` + absolute `footer` + content through the bottom edge of a `TrueSheetPeek` component. Falls back to `150` when none provided |
| `number` | 🍎🤖🌐 | Fraction (0–1) of the screen height |

## Appearance

| Prop | Type | Default | Platforms | Description |
|------|------|---------|-----------|-------------|
| `backgroundColor` | `ColorValue` | System default | 🍎🤖🌐 | Native color effect on supported iOS 26.1+, painted color elsewhere. Blur wins on iOS. Use `backgroundStyle` for tints or exact colors. Android/Web default is Material 3 `colorSurfaceContainerLow` |
| `detentBackgrounds` | `(DetentBackground \| null)[]` | — | 🍎🤖🌐 | Entries match detent indices. Native iOS 26.1+ transitions, midpoint cross-fades elsewhere. Android/Web ignore blur entries |
| `background` | `ReactNode` | — | 🍎🤖🌐 | Custom node behind header/content/footer, above sheet effects. Wrapper fills the sheet and ignores touches. Size the node with `StyleSheet.absoluteFill` |
| `backgroundStyle` | `StyleProp<Pick<ViewStyle, 'backgroundColor'>>` | — | 🍎🤖🌐 | Only `backgroundColor` is applied. Opaque colors give an exact color, including over full-screen modals. Translucent colors tint glass/blur. Works without `background` |
| `cornerRadius` | `number` | System default | 🍎🤖🌐 | Corner radius. iOS uses the device's native radius; Android defaults to `16` (Material 3) |
| `elevation` | `number` | 4 | 🤖🌐 | Shadow depth |
| `style` | `ViewStyle` | — | 🍎🤖🌐 | Content style override. Content wraps its children's height by default — pass `flex: 1` to fill the sheet's visible height per detent |

The background wrapper does not affect detent heights. It applies across all detents.
See [Backgrounds](advanced-patterns.md#backgrounds) for recipes, custom blur, and iOS fallbacks.

### Per-detent backgrounds

```tsx
type DetentBackground =
  | string
  | { color: ColorValue; blur?: never }
  | { blur: BackgroundBlur; color?: never }

<TrueSheet
  detents={['peek', 'auto', 1]}
  detentBackgrounds={[null, { blur: 'system-material' }, '#18202b']}
/>
```

- Strings are color shorthand: `'#18202b'` equals `{ color: '#18202b' }`. Object entries accept color or blur, never both.
- `null`, `undefined`, or missing entries inherit the sheet background. A color entry overrides the sheet blur.
- Android/Web inherit the sheet background for blur entries.
- Fallbacks cross-fade past the midpoint in both directions, including `resize()`. Presentation starts at the requested entry.
- Native color/blur entries lose the glass touch response. Per-detent tinted glass is unsupported.
- `background`/`backgroundStyle` apply across all detents above these effects. An opaque wrapper hides them.

## Blur

| Prop | Type | Default | Platforms | Description |
|------|------|---------|-----------|-------------|
| `backgroundBlur` | `BackgroundBlur` | — | 🍎 | Takes precedence over `backgroundColor`. Native effect on supported iOS 26.1+, non-interactive blur view at system intensity elsewhere. Tint with `backgroundStyle` |

**`BackgroundBlur` values:** `'light'`, `'dark'`, `'default'`, `'extra-light'`, `'regular'`, `'prominent'`, `'system-ultra-thin-material'`, `'system-thin-material'`, `'system-material'`, `'system-thick-material'`, `'system-chrome-material'`, plus `-light` and `-dark` variants of each system material.

`blurOptions` and `BlurOptions` are removed in v4. Use a third-party blur in `background` for custom intensity or other platforms.
The fallback covers older iOS versions, missing effect setters, and design compatibility mode.
iOS 27+ ignores `UIDesignRequiresCompatibility` only in apps built with the iOS 27 SDK or later. Before iOS 26, the default is system-material blur.

## Grabber

| Prop | Type | Default | Platforms | Description |
|------|------|---------|-----------|-------------|
| `grabber` | `boolean` | `true` | 🍎🤖🌐 | Show the native drag handle. Auto-hidden when `draggable` is `false` |
| `grabberOptions` | `GrabberOptions` | — | 🍎🤖 | Customize grabber appearance. On iOS, providing any option replaces the system grabber with a custom vibrancy view |

**`GrabberOptions`:**
```tsx
{
  width?: number        // iOS: 36, Android: 32
  height?: number       // iOS: 5, Android: 4
  topMargin?: number    // iOS: 5, Android: 16
  cornerRadius?: number // default: height / 2
  color?: ColorValue
  adaptive?: boolean    // auto-contrast against light/dark mode (default: true)
}
```

## Accessibility

| Prop | Type | Default | Platforms | Description |
|------|------|---------|-----------|-------------|
| `accessibilityOptions` | `AccessibilityOptions` | — | 🍎🤖🌐 | Customize/localize screen-reader strings |

**`AccessibilityOptions`:**
```tsx
{
  grabberLabel?: string        // iOS: 'Sheet Grabber', Android: 'Drag handle'
  grabberHint?: string         // iOS only
  expandedValue?: string       // announced at the last detent (default: 'Expanded')
  collapsedValue?: string      // announced at the first detent (default: 'Collapsed')
  detentValue?: string         // intermediate detents; supports {index} and {count} (default: 'Detent {index} of {count}')
  expandActionLabel?: string   // Android only (default: 'Expand')
  collapseActionLabel?: string // Android only (default: 'Collapse')
  paneTitle?: string           // Android pane title / Web hidden dialog title
}
```

On iOS, grabber strings only apply when `grabberOptions` is provided (the system grabber is already localized).

## Interaction

| Prop | Type | Default | Platforms | Description |
|------|------|---------|-----------|-------------|
| `dismissible` | `boolean` | `true` | 🍎🤖🌐 | Whether the user can swipe to dismiss or tap outside. Blocked attempts fire `onDismissAttempt` |
| `draggable` | `boolean` | `true` | 🍎🤖🌐 | Whether the user can drag to resize. When `false`, the grabber is hidden |
| `dismissThreshold` | `'half' \| 'short'` | `'half'` | 🤖🌐 | Swipe distance to dismiss from the lowest detent. `'half'` matches iOS; `'short'` dismisses on a 56 dp drag or any fling, like Compose Material3 |

## Dimming

| Prop | Type | Default | Platforms | Description |
|------|------|---------|-----------|-------------|
| `dimmed` | `boolean` | `true` | 🍎🤖🌐 | Show background dim overlay |
| `dimColor` | `ColorValue` | `"black"` | 🍎🤖🌐 | Color of the dim overlay |
| `dimOpacity` | `number` | `0.5` | 🍎🤖🌐 | Opacity of the dim overlay (0–1). `0` is invisible but still blocks touches — use `dimmed={false}` for background interaction. On iOS a custom `dimColor`/`dimOpacity`/`dimBlur` replaces the system dim with its own layer; stacked sheets each add one, darkening the background |
| `dimBlur` | `BackgroundBlur` | — | 🍎🤖🌐 | Blur the content behind the sheet instead of tinting it, with the matching iOS material tint on every platform (`dimColor` ignored). `dimOpacity` sets blur intensity; the blur follows the sheet position (Web fades it). Android 12+ blurs unless the system turns window blurs off (battery saver, weak GPU, settings), otherwise only tints. Android re-blurs on every redraw — costly over animating content (video, maps) on low-end devices. Ignored when `dimmed={false}` |
| `dimmedDetentIndex` | `number` | `0` | 🍎🤖🌐 | Detent index at which dimming activates. Set to `1` to keep background interactive at the first detent |

## Header and Footer

| Prop | Type | Default | Platforms | Description |
|------|------|---------|-----------|-------------|
| `header` | `ReactElement \| ComponentType` | — | 🍎🤖🌐 | Fixed header rendered in a native container. Prefer passing an element over a component for perf |
| `headerStyle` | `ViewStyle` | — | 🍎🤖🌐 | Style for header container |
| `headerOptions` | `HeaderOptions` | — | 🍎🤖🌐 | Header layout behavior |
| `footer` | `ReactElement \| ComponentType` | — | 🍎🤖🌐 | Fixed footer pinned to the sheet's bottom edge. Prefer passing an element over a component for perf |
| `footerStyle` | `ViewStyle` | — | 🍎🤖🌐 | Style for footer container. Set the background here so it fills the safe-area inset |
| `footerOptions` | `FooterOptions` | — | 🍎🤖🌐 | Footer layout and keyboard behavior |

**`HeaderOptions`:**
```tsx
{
  position?: 'relative' | 'absolute' // default: 'relative'
}
```
- `'relative'`: takes space above the content, included in the `'auto'` detent height.
- `'absolute'`: floats over the content, pinned to the top edge, excluded from `'auto'`. Add top padding to your content so it starts below the header.

**`FooterOptions`:**
```tsx
{
  position?: 'relative' | 'absolute' // default: 'relative'
  keyboardOffset?: number            // default: 0 — absolute footers only
  avoidKeyboard?: boolean            // default: true — absolute footers only, native only
}
```
- `'relative'`: takes space below the content, included in `'auto'` but **excluded from `'peek'`** (pushed off-screen at peek). Stays in the layout flow behind the keyboard; with a plugged `scrollableRef`, its covered part adds no space above the keyboard in `'auto'`. If content is taller than the sheet (fixed detents), bound it with `flex: 1` on the sheet `style` so the footer stays visible.
- `'absolute'`: floats over the content, excluded from `'auto'` but **included in `'peek'`**, and rises above the keyboard. A plugged scrollable is padded by the measured footer height automatically (and the footer then counts toward `'auto'`); for non-scrolling content, add bottom padding yourself so it ends above the footer.
- `keyboardOffset` adjusts how far an absolute footer rises with the keyboard. Negative values tuck the footer's own bottom padding behind the keyboard.
- `avoidKeyboard: false` keeps an absolute footer pinned behind the keyboard. With footer inset adjustment enabled, only the uncovered portion adds scroll padding and contributes to the expanded `'auto'` height. The footer keeps its safe-area padding and ignores `keyboardOffset`.

**Safe area:** the footer absorbs the bottom safe-area inset as padding when `insetAdjustment` is `'automatic'` — don't add manual `paddingBottom: insets.bottom` or it doubles up. An absolute footer rises without a safe-area gap above the keyboard. With `avoidKeyboard: false`, it stays behind the keyboard and keeps the inset.

## Scrolling

| Prop | Type | Default | Platforms | Description |
|------|------|---------|-----------|-------------|
| `scrollableRef` | `RefObject<Component>` | — | 🍎🤖🌐 | Ref to the ScrollView/FlatList inside the content (imperative-handle lists like LegendList/FlashList work too). Wires nested scrolling, keyboard insets, and `'auto'` detent sizing. Replaces the v3 `scrollable` prop |
| `scrollableOptions` | `ScrollableOptions` | — | 🍎🤖🌐 | Fine-tune scrollable behavior |

**`ScrollableOptions`:**
```tsx
{
  contentInsetAdjustment?: 'automatic' | 'safe-area' | 'footer' | 'never'
                                            // what the sheet insets the scroll content's bottom for (default: 'automatic')
                                            // 'automatic': safe-area inset while it can scroll + absolute footer height (footer counts toward 'auto')
                                            // 'safe-area': safe area only (content scrolls under the footer); 'footer': footer only; 'never': none
                                            // safe-area part needs insetAdjustment 'automatic'; footer part is independent of it
  scrollingExpandsSheet?: boolean           // scrolling to top expands the sheet (default: true)
  keyboardScrollOffset?: number             // extra spacing above keyboard when scrolling to a focused input (default: 0)
  keyboardOffset?: number                   // adjust the keyboard bottom inset; pass -insets.bottom to cancel manual padding (default: 0)
  topScrollEdgeEffect?: ScrollEdgeEffect    // iOS 26+, applies to header + scroll top edge
  bottomScrollEdgeEffect?: ScrollEdgeEffect // iOS 26+, applies to footer + scroll bottom edge
}
```

**`ScrollEdgeEffect`:** `'automatic'` | `'hard'` | `'soft'` | `'hidden'` (default: `'hidden'`). iOS 26+ only.

Like any scroll view, a plugged scrollable needs a bounded height for fixed detents — pass `flex: 1` via the sheet's `style`. With an `'auto'` detent no flex is needed. On Android, nested scrolling is managed internally (`nestedScrollEnabled` is ignored) and `RefreshControl` is supported.

## Layout and positioning

| Prop | Type | Default | Platforms | Description |
|------|------|---------|-----------|-------------|
| `placement` | `'automatic' \| 'leading' \| 'center' \| 'trailing'` | `'automatic'` | 🍎🤖🌐 | Horizontal placement, follows layout direction. `'automatic'` vs `'center'` only differ on iOS 27+. Ignored on phones in portrait |
| `placementOffset` | `number` | `16` | 🤖🌐 | Edge margin when placement is leading/trailing |
| `foldOptions` | `FoldOptions` | — | 🍎 | Foldable tabletop behavior (iOS 27.1+). Book posture is system-handled via `placement` |
| `presentation` | `'page' \| 'form'` | `'page'` | 🍎🌐 | iPad/web (landscape/tablet) presentation. `'form'` is absolute and ignores `maxContentWidth`. iOS 17+ |
| `insetAdjustment` | `'automatic' \| 'never'` | `'automatic'` | 🍎🤖 | Bottom safe-area handling. `'never'` keeps the layout as-is for precise sizing |

**`FoldOptions`:** (tabletop = half-open with a horizontal fold)
```tsx
{
  hingeDetentIndex?: number                  // this detent rests on the hinge; other postures keep its value
  hingeBehavior?: 'none' | 'avoid' | 'snap'  // default: 'none'
}
```
- `'avoid'`: caps every detent at the hinge. Detents above it collapse onto it, so keep one detent above the hinge.
- `'snap'`: like `'avoid'`, and moves to `hingeDetentIndex` on fold, back to the previous detent on unfold (unless the user moved it off the hinge).
- Detents keep their order around `hingeDetentIndex`: lower ones stay below it, higher ones above it.

## Transitions

| Prop | Type | Default | Platforms | Description |
|------|------|---------|-----------|-------------|
| `transitionRef` | `RefObject<Component>` | — | 🍎 | View the sheet zooms out of on present and back into on dismiss (iOS 18+). Resolved on each `present()`, so it can mount after the sheet |
| `transitionOptions` | `TransitionOptions` | — | 🍎 | Tune the zoom or pick a system transition (iOS 18+) |

**`TransitionOptions`:**
```tsx
{
  type?: 'zoom' | 'cross-dissolve' | 'cover-vertical' | 'flip-horizontal'  // default: 'zoom'
  alignmentRect?: { x: number; y: number; width: number; height: number }  // zoom: frame in the sheet the source lines up with
  interactiveDismiss?: boolean                                             // zoom: swipe down from the lowest detent zooms back (true) or slides (false). default: true
}
```
- `'zoom'` without `transitionRef` uses the default transition. The other types ignore `transitionRef`.
- `interactiveDismiss: false` doesn't block swipe dismissal — use `dismissible={false}`.
- The zoom keeps the sheet's own dim: style it with `dimColor`/`dimBlur`.
- The zoom doesn't move the sheet frame: `onPositionChange` reports the rest position on present and the off-screen position when dismiss starts, nothing in between.

## Initial presentation

| Prop | Type | Default | Platforms | Description |
|------|------|---------|-----------|-------------|
| `initialDetentIndex` | `number` | `-1` | 🍎🤖🌐 | Auto-present at this detent on mount. `-1` means don't auto-present |
| `initialDetentAnimated` | `boolean` | `true` | 🍎🤖🌐 | Animate the initial presentation |
| `lazy` | `boolean` | `true` | 🍎🤖 | Mount content on first presentation. Set to `false` to mount content immediately without presenting, so `'auto'` detents measure settled content — call `present()` after your readiness signal. Content stays mounted after dismiss. SwiftUI-hosted views still only measure during presentation |

## Web-specific

| Prop | Type | Default | Platforms | Description |
|------|------|---------|-----------|-------------|
| `detached` | `boolean` | `false` | 🌐 | Render as a floating card instead of bottom-attached |
| `detachedOffset` | `number` | `16` | 🌐 | Gap from bottom edge for detached sheets |
