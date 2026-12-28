# Agent Instructions

## Rules

1. YOU MUST NOT commit changes yourself until I explicitly tell you to.
2. YOU MUST NOT create summary documents unless you are told to.
3. YOU MUST NOT add code comments that are obvious.
4. YOU MUST check whether a reported bug is a user code issue or a known limitation before fixing it. See [Triaging an issue](#triaging-an-issue).

## Project Overview

`@lodev09/react-native-true-sheet`: a bottom sheet library for React Native. New Architecture (Fabric) only, React Native 0.82+.

- **Native**: `TrueSheetView` (hidden host) → controller → `ContainerView` → Header/Content/Footer. Codegen (`TrueSheetSpec`) builds the interfaces from `src/fabric/` and `src/specs/`. Shared shadow nodes and state live in `common/cpp/`.
- **iOS**: `UISheetPresentationController`. tvOS builds stubs only (`ios/tvos/`).
- **Android**: `CoordinatorLayout` + `BottomSheetBehavior` in the activity window, with a `DimView` behind the sheet.
- **Web**: `*.web.tsx` files built on CSS scroll snap and Radix Dialog (`src/web/drawer.tsx`, `src/web/scroll.ts`).

Where things live:

- `example/`: `bare` and `expo` (also runs on web) apps. Repro screens are in `example/expo/app/repro/`.
- `docs/content/docs/next/`: the docs to edit. `latest/` and `v3/` are snapshots. `scripts/release.sh` copies `next/` to `latest/` on each release.
- `skills/truesheet-usage/`: the consumer-facing AI skill.
- `.agents/skills/`: repo skills (`changelog`, `e2e`, `preview`).

## Common Tasks

### Triaging an issue

Rule out user error before proposing a fix:

1. Compare the repro with the docs (`troubleshooting.mdx`, limitation callouts in guides) and the skill's "Rules That Save Debugging Time".
2. Search closed issues for the same root cause: `gh search issues --repo lodev09/react-native-true-sheet "<keywords>"`. Issues closed as not planned or answered as intentional are known limitations.
3. If the repro relies on unsupported usage, it's a user issue. Point to the docs and the workaround, and don't patch the library around it. If the limitation isn't documented yet, document it (docs + skill) instead.

Example: unmounting a presented sheet doesn't dismiss it (#395, #912, #1099). Users must `dismiss()` first. Dismissing on unmount or in `prepareForRecycle` is rejected because it blanks the content and delays a react-native-screens modal dismissal.

### Adding a prop or event

Keep every layer in sync:

- Native spec (`src/fabric/`), public types (`TrueSheet.types.ts`), and the pass-through in `TrueSheet.tsx`
- iOS and Android implementations. Android events must also be registered in `getExportedCustomDirectEventTypeConstants` in `TrueSheetViewManager.kt`.
- Web (`TrueSheet.web.tsx`), or mark it unsupported in the docs platform columns
- Docs, the skill, and the changelog

### Adding an iOS source folder

`RNTrueSheet.podspec` (CocoaPods) and `Package.swift` (SwiftPM) both build `ios/` and `common/cpp/`. CocoaPods flattens headers and SwiftPM does not, so add any new folder that holds headers to `headerSearchPaths` in `Package.swift`. The release build only uses CocoaPods, so a missing entry breaks SwiftPM apps silently.

### Verifying changes

`yarn tidy` runs typecheck, ESLint, Prettier, `objclint`, `cpplint`, and `ktlint`. `yarn test` runs Jest. For native or web behavior, follow the `e2e` skill.

### Updating the AI skill

Whenever the docs change (new prop, event, method, guide, limitation, or troubleshooting entry), update `skills/truesheet-usage/` to match in the same PR:

- `SKILL.md`: quick-start recipes, "Rules That Save Debugging Time", platform table
- `references/configuration.md`: props (mirror `reference/configuration.mdx` + `types.mdx`)
- `references/api.md`: events and methods
- `references/advanced-patterns.md`: navigation, reanimated, web, overlays, jest, migration
- `references/troubleshooting.md`: symptom → cause → fix entries

The skill summarizes the docs, it does not copy them. Keep entries terse and code-first. Add a `💡 Others` changelog entry when the skill changes.

### Creating a Pull Request

When creating a PR, use the template from `.github/PULL_REQUEST_TEMPLATE.md`.

**After creating a PR, always update `CHANGELOG.md`.** Do this immediately after creating the PR, before moving on to other tasks.

### Changelog

Follow the `changelog` skill (`.agents/skills/changelog`) to add, extend, or skip the PR's entry in the `Unreleased` section of `CHANGELOG.md`. CI fails without an entry unless the PR has the `no changelog` label.
