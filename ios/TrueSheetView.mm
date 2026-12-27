//
//  Created by Jovanni Lo (@lodev09)
//  Copyright (c) 2024-present. All rights reserved.
//
//  This source code is licensed under the MIT license found in the
//  LICENSE file in the root directory of this source tree.
//

#ifdef RCT_NEW_ARCH_ENABLED

#import "TrueSheetView.h"
#import "TrueSheetContainerView.h"
#import "TrueSheetContentView.h"
#import "TrueSheetFooterView.h"
#import "TrueSheetModule.h"
#import "TrueSheetOverlayView.h"
#import "TrueSheetViewController.h"
#import "core/RNScreensEventObserver.h"
#import "events/TrueSheetDragEvents.h"
#import "events/TrueSheetFocusEvents.h"
#import "events/TrueSheetLifecycleEvents.h"
#import "events/TrueSheetStateEvents.h"
#import "utils/PlatformUtil.h"
#import "utils/WindowUtil.h"

#import <react/renderer/components/TrueSheetSpec/EventEmitters.h>
#import <react/renderer/components/TrueSheetSpec/Props.h>
#import <react/renderer/components/TrueSheetSpec/RCTComponentViewHelpers.h>
#import <react/renderer/components/TrueSheetSpec/TrueSheetInsets.h>
#import <react/renderer/components/TrueSheetSpec/TrueSheetViewComponentDescriptor.h>
#import <react/renderer/components/TrueSheetSpec/TrueSheetViewShadowNode.h>
#import <react/renderer/components/TrueSheetSpec/TrueSheetViewState.h>

#import <React/RCTConversions.h>
#import <React/RCTFabricComponentsPlugins.h>
#import <React/RCTLog.h>
#import <React/RCTSurfaceTouchHandler.h>
#import <React/RCTUtils.h>
#import <React/UIView+React.h>
#import <react/renderer/core/State.h>

using namespace facebook::react;

@interface TrueSheetView () <TrueSheetViewControllerDelegate,
  TrueSheetContainerViewDelegate,
  RNScreensEventObserverDelegate>
@end

// Runs the block on the main queue once the controller's transition ends, or
// on the next main-queue turn when it has none.
static void TrueSheetRunAfterTransition(UIViewController *controller, dispatch_block_t block) {
  id<UIViewControllerTransitionCoordinator> coordinator = controller.transitionCoordinator;
  if (!coordinator) {
    dispatch_async(dispatch_get_main_queue(), block);
    return;
  }

  [coordinator animateAlongsideTransition:nil
                               completion:^(id<UIViewControllerTransitionCoordinatorContext> context) {
                                 dispatch_async(dispatch_get_main_queue(), block);
                               }];
}

@implementation TrueSheetView {
  TrueSheetContainerView *_containerView;
  TrueSheetViewController *_controller;
  RCTSurfaceTouchHandler *_touchHandler;
  TrueSheetViewShadowNode::ConcreteState::Shared _state;
  UIView *_snapshotView;
  CGSize _lastStateSize;
  NSInteger _initialDetentIndex;
  TrueSheetViewInsetAdjustment _insetAdjustment;
  ScrollableOptions *_scrollableOptions;
  NSInteger _scrollableHandle;
  // Source for an initialDetentIndex present (the transitionHandle prop)
  NSInteger _transitionHandle;
  // Source of the current or last presentation, reused when navigation re-presents it
  NSInteger _presentedTransitionHandle;
  TrueSheetViewTransitionOptionsStruct _transitionOptions;
  BOOL _initialDetentAnimated;
  BOOL _isSheetUpdatePending;
  BOOL _pendingLayoutUpdate;
  BOOL _didInitiallyPresent;
  BOOL _isInitialPresentScheduled;
  BOOL _dismissedByNavigation;
  BOOL _pendingNavigationRepresent;
  BOOL _pendingMountEvent;
  BOOL _pendingSizeChange;
  BOOL _pendingPropsUpdate;
  BOOL _isPresentPending;
  BOOL _isPresenting;
  NSUInteger _pendingPresentGeneration;
  TrueSheetCompletionBlock _pendingPresentCompletion;
  NSArray *_pendingDetents;
  RNScreensEventObserver *_screensEventObserver;
}

#pragma mark - Initialization

- (instancetype)initWithFrame:(CGRect)frame {
  if (self = [super initWithFrame:frame]) {
    static const auto defaultProps = std::make_shared<const TrueSheetViewProps>();
    _props = defaultProps;

    self.hidden = YES;
    self.userInteractionEnabled = NO;

    _controller = [[TrueSheetViewController alloc] init];
    _controller.delegate = self;

    _touchHandler = [[RCTSurfaceTouchHandler alloc] init];
    _containerView = nil;
    _snapshotView = nil;
    _lastStateSize = CGSizeZero;
    _initialDetentIndex = -1;
    _initialDetentAnimated = YES;
    _isSheetUpdatePending = NO;

    _screensEventObserver = [[RNScreensEventObserver alloc] init];
    _screensEventObserver.delegate = self;
  }
  return self;
}

- (void)didMoveToWindow {
  [super didMoveToWindow];

  if (!self.window)
    return;

  if (_pendingNavigationRepresent && !_controller.isPresented) {
    _pendingNavigationRepresent = NO;
    [self presentAtIndex:_controller.activeDetentIndex
                animated:YES
        transitionHandle:_presentedTransitionHandle
              completion:nil];
    return;
  }

  [self presentInitialIfNeeded];
}

// A host mounted under a full-screen modal never gets didMoveToWindow, and its
// props can land before it's inserted (no superview yet), so retry on insert.
- (void)didMoveToSuperview {
  [super didMoveToSuperview];

  if (!self.window && [self presentationWindow]) {
    [self presentInitialIfNeeded];
  }
}

// JS holds initialDetentIndex back one commit so effect-driven content (e.g. a
// navigation footer set via setOptions) commits together with it — by the time
// the prop lands the tree is final and the sheet presents at its final height.
// Called from didMoveToWindow (re-attach), didMoveToSuperview (insert under a
// full-screen modal) and finalizeUpdates (the prop arriving after attach, which
// didMoveToWindow won't re-fire for).
- (void)presentInitialIfNeeded {
  if (_initialDetentIndex < 0 || _didInitiallyPresent)
    return;

  UIViewController *vc = [self findPresentingViewController];

  // Only present if the view controller is in the same window
  if (!vc || vc.view.window != [self presentationWindow]) {
    // Animate next time when sheet finally moves to the correct window
    _initialDetentAnimated = YES;
    return;
  }

  // A sheet still animating out of the presenter (e.g. our own controller,
  // recycled mid-dismissal), or a presenter still animating in (e.g. a Modal
  // opening), blocks presentation — retry once its transition ends, with the
  // initialDetentIndex current by then. Scheduled like the deferred present
  // below, so a dismiss() meanwhile cancels it.
  UIViewController *dismissing = vc.presentedViewController;
  UIViewController *transitioning = dismissing.isBeingDismissed ? dismissing : vc.isBeingPresented ? vc : nil;
  if (transitioning) {
    // An opening presenter brings the sheet in with it, so keep the caller's choice
    if (dismissing.isBeingDismissed) {
      _initialDetentAnimated = YES;
    }
    _didInitiallyPresent = YES;
    _isInitialPresentScheduled = YES;

    __weak __typeof(self) weakSelf = self;
    TrueSheetRunAfterTransition(transitioning, ^{
      __typeof(self) strongSelf = weakSelf;
      if (!strongSelf || !strongSelf->_isInitialPresentScheduled)
        return;
      strongSelf->_isInitialPresentScheduled = NO;
      strongSelf->_didInitiallyPresent = NO;
      [strongSelf presentInitialIfNeeded];
    });
    return;
  }

  _didInitiallyPresent = YES;
  _isInitialPresentScheduled = YES;

  // Deferred a runloop turn so sibling mounts from the current transaction
  // (e.g. a footer committed alongside the prop) land before measuring.
  // A dismiss() meanwhile cancels it.
  __weak __typeof(self) weakSelf = self;
  dispatch_async(dispatch_get_main_queue(), ^{
    __typeof(self) strongSelf = weakSelf;
    if (!strongSelf || !strongSelf->_isInitialPresentScheduled)
      return;
    strongSelf->_isInitialPresentScheduled = NO;

    // initialDetentIndex withdrawn meanwhile — present again if it comes back
    if (strongSelf->_initialDetentIndex < 0) {
      strongSelf->_didInitiallyPresent = NO;
      return;
    }

    if (strongSelf->_controller.isPresented || strongSelf->_controller.isBeingPresented)
      return;

    [strongSelf presentAtIndex:strongSelf->_initialDetentIndex
                      animated:strongSelf->_initialDetentAnimated
              transitionHandle:strongSelf->_transitionHandle
                    completion:^(BOOL success, NSError *_Nullable error) {
                      // Present can fail if the view detached during this turn —
                      // reset so the next attach/prop update retries.
                      if (!success) {
                        strongSelf->_didInitiallyPresent = NO;
                      }
                    }];
  });
}

- (void)dealloc {
  [_screensEventObserver stopObserving];
  _screensEventObserver = nil;

  [self cancelPendingPresent];

  if (_controller && _controller.presentingViewController) {
    // Find the root presenting controller to dismiss the entire stack
    UIViewController *root = _controller.presentingViewController;
    while (root.presentingViewController != nil) {
      root = root.presentingViewController;
    }
    [root dismissViewControllerAnimated:YES completion:nil];
  }

  _didInitiallyPresent = NO;
  _dismissedByNavigation = NO;
  _pendingNavigationRepresent = NO;

  _controller.delegate = nil;
  _controller = nil;

  [_snapshotView removeFromSuperview];
  _snapshotView = nil;
}

#pragma mark - RCTComponentViewProtocol

+ (ComponentDescriptorProvider)componentDescriptorProvider {
  return concreteComponentDescriptorProvider<TrueSheetViewComponentDescriptor>();
}

- (void)updateLayoutMetrics:(const LayoutMetrics &)layoutMetrics
           oldLayoutMetrics:(const LayoutMetrics &)oldLayoutMetrics {
  [super updateLayoutMetrics:layoutMetrics oldLayoutMetrics:oldLayoutMetrics];

  // RN 0.88+ resets layout metrics on recycle, so the next mount force-applies
  // `hidden` from the display type and would reveal this host over the screen.
  self.hidden = YES;
}

- (void)updateProps:(Props::Shared const &)props oldProps:(Props::Shared const &)oldProps {
  [super updateProps:props oldProps:oldProps];

  const auto &newProps = *std::static_pointer_cast<TrueSheetViewProps const>(props);

  // Detents (-1 represents "auto")
  NSMutableArray *detents = [NSMutableArray new];
  for (const auto &detent : newProps.detents) {
    [detents addObject:@(detent)];
  }

  if (oldProps) {
    const auto &prevProps = *std::static_pointer_cast<TrueSheetViewProps const>(oldProps);
    if (newProps.detents != prevProps.detents || newProps.insetAdjustment != prevProps.insetAdjustment) {
      _pendingLayoutUpdate = YES;
    }
  }

  if (_isPresenting) {
    _pendingDetents = detents;
  } else {
    _controller.detents = detents;
    _pendingDetents = nil;
  }

  // Background color
  _controller.backgroundColor = RCTUIColorFromSharedColor(newProps.backgroundColor);

  NSMutableArray<NSDictionary *> *detentBackgrounds = [NSMutableArray new];
  ContextContainer contextContainer;
  PropsParserContext parserContext{-1, contextContainer};
  for (const auto &entry : newProps.detentBackgrounds) {
    NSMutableDictionary *background = [NSMutableDictionary new];
    UIColor *color = RCTUIColorFromSharedColor(entry.color);
    if (color) {
      background[@"color"] = color;
    }
    if (!entry.blur.empty()) {
      auto blur = TrueSheetViewBackgroundBlur::None;
      fromRawValue(parserContext, RawValue(entry.blur), blur);
      background[@"blur"] = @(static_cast<int>(blur));
    }
    [detentBackgrounds addObject:background];
  }
  if (![_controller.detentBackgrounds isEqualToArray:detentBackgrounds]) {
    _controller.detentBackgrounds = detentBackgrounds;
  }

  // Blur tint
  _controller.backgroundBlur = newProps.backgroundBlur;

  // Corner radius
  _controller.cornerRadius = newProps.cornerRadius < 0 ? nil : @(newProps.cornerRadius);

  // Content height
  _controller.maxContentHeight = newProps.maxContentHeight != 0.0 ? @(newProps.maxContentHeight) : nil;

  // Content width
  _controller.maxContentWidth = newProps.maxContentWidth != 0.0 ? @(newProps.maxContentWidth) : nil;

  _controller.placement = newProps.placement;

  _controller.foldOptions = newProps.foldOptions;

  _controller.grabber = newProps.grabber;

  // Grabber options - check if any non-default values are set
  const auto &grabberOpts = newProps.grabberOptions;
  UIColor *grabberColor = RCTUIColorFromSharedColor(grabberOpts.color);
  BOOL hasGrabberOptions = grabberOpts.width > 0 || grabberOpts.height > 0 || grabberOpts.topMargin > 0 ||
                           grabberOpts.cornerRadius >= 0 || grabberColor != nil || !grabberOpts.adaptive;

  if (hasGrabberOptions) {
    GrabberOptions *options = [[GrabberOptions alloc] init];
    if (grabberOpts.width > 0)
      options.width = @(grabberOpts.width);
    if (grabberOpts.height > 0)
      options.height = @(grabberOpts.height);
    if (grabberOpts.topMargin > 0)
      options.topMargin = @(grabberOpts.topMargin);
    if (grabberOpts.cornerRadius >= 0)
      options.cornerRadius = @(grabberOpts.cornerRadius);
    if (grabberColor)
      options.color = grabberColor;
    options.adaptive = grabberOpts.adaptive;
    _controller.grabberOptions = options;
  } else {
    _controller.grabberOptions = nil;
  }

  // Accessibility options - applied to the custom grabber
  _controller.accessibilityOptions = newProps.accessibilityOptions;

  _controller.presentation = newProps.presentation;
  _controller.dismissible = newProps.dismissible;
  _controller.draggable = newProps.draggable;
  _controller.dimmed = newProps.dimmed;
  _controller.dimOpacity = newProps.dimOpacity < 0 ? nil : @(newProps.dimOpacity);
  _controller.dimColor = RCTUIColorFromSharedColor(newProps.dimColor);

  auto dimBlur = TrueSheetViewBackgroundBlur::None;
  fromRawValue(parserContext, RawValue(toString(newProps.dimBlur)), dimBlur);
  _controller.dimBlur = dimBlur;

  if (newProps.dimmedDetentIndex >= 0) {
    _controller.dimmedDetentIndex = @(newProps.dimmedDetentIndex);
  }

  _initialDetentIndex = newProps.initialDetentIndex;
  _initialDetentAnimated = newProps.initialDetentAnimated;

  _scrollableHandle = newProps.scrollableHandle;
  _transitionHandle = newProps.transitionHandle;
  _transitionOptions = newProps.transitionOptions;

  const auto &scrollableOpts = newProps.scrollableOptions;
  ScrollableOptions *options = [[ScrollableOptions alloc] init];
  options.contentInsetAdjustment = scrollableOpts.contentInsetAdjustment;
  options.keyboardScrollOffset = scrollableOpts.keyboardScrollOffset;
  options.keyboardOffset = scrollableOpts.keyboardOffset;
  options.scrollingExpandsSheet = scrollableOpts.scrollingExpandsSheet;
  options.topScrollEdgeEffect = scrollableOpts.topScrollEdgeEffect;
  options.bottomScrollEdgeEffect = scrollableOpts.bottomScrollEdgeEffect;

  // nil while every option is at its default
  BOOL hasScrollableOptions = options.keyboardScrollOffset > 0 || options.keyboardOffset != 0 ||
                              !options.scrollingExpandsSheet ||
                              options.contentInsetAdjustment != TrueSheetViewContentInsetAdjustment::Automatic ||
                              options.topScrollEdgeEffect != TrueSheetViewTopScrollEdgeEffect::Hidden ||
                              options.bottomScrollEdgeEffect != TrueSheetViewBottomScrollEdgeEffect::Hidden;
  _scrollableOptions = hasScrollableOptions ? options : nil;

  _controller.scrollingExpandsSheet = options.scrollingExpandsSheet;

  _controller.absoluteHeader = newProps.headerOptions.position == TrueSheetViewPosition::Absolute;
  _controller.absoluteFooter = newProps.footerOptions.footerPosition == TrueSheetViewFooterPosition::Absolute;
  _controller.footerInsetAdjustment =
    options.footerInsetAdjustment && _controller.absoluteFooter && _scrollableHandle > 0;
  _controller.footerKeyboardAdjustment =
    _controller.absoluteFooter ? _controller.footerInsetAdjustment : _scrollableHandle > 0;

  CGFloat footerKeyboardOffset = newProps.footerOptions.keyboardOffset;
  BOOL footerAvoidsKeyboard = newProps.footerOptions.avoidKeyboard;
  if (_controller.footerKeyboardOffset != footerKeyboardOffset ||
      _controller.footerAvoidsKeyboard != footerAvoidsKeyboard) {
    _controller.footerKeyboardOffset = footerKeyboardOffset;
    _controller.footerAvoidsKeyboard = footerAvoidsKeyboard;
    [_containerView updateFooterKeyboardOffset];
    // The auto detent follows where the footer sits above the keyboard
    if (_controller.keyboardHeight > 0) {
      [self setupSheetDetentsForSizeChange];
    }
  }

  _insetAdjustment = newProps.insetAdjustment;
  _controller.insetAdjustment = _insetAdjustment;

  [self setupScrollable];
}

- (void)updateState:(const State::Shared &)state oldState:(const State::Shared &)oldState {
  _state = std::static_pointer_cast<TrueSheetViewShadowNode::ConcreteState const>(state);

  if (_controller && !_controller.isStackedBehindChild) {
    CGSize size = _controller.view.frame.size;
    if (size.width < 1 || size.height < 1) {
      // Pre-present the controller has no layout yet. Seed with screen
      // dimensions so content (e.g. a FlatList viewport) can lay out and
      // measure before the sheet presents (parity with Android).
      UIWindow *window = [WindowUtil keyWindow];
      size = window ? window.bounds.size : UIScreen.mainScreen.bounds.size;
    }
    [self viewControllerDidChangeSize:size];
  }
}

/**
 * Updates Fabric state with container dimensions for Yoga layout.
 */
- (void)updateStateWithSize:(CGSize)size {
  if (!_state)
    return;

  if (fabs(size.width - _lastStateSize.width) < 0.5 && fabs(size.height - _lastStateSize.height) < 0.5)
    return;

  _lastStateSize = size;

  // Every animated size change lands here: resize(), the grabber, the keyboard, the hinge
  if ([UIView inheritedAnimationDuration] > 0) {
    [self layoutPendingContent];
  }

  auto stateData = _state->getData();
  stateData.containerWidth = static_cast<float>(size.width);
  stateData.containerHeight = static_cast<float>(size.height);

  // RN 0.82+ processes immediate state updates in the same layout pass, so Yoga
  // resizes the container synchronously with the sheet (e.g. inside UIKit's
  // animation block during detent transitions).
  _state->updateState(std::move(stateData), facebook::react::EventQueue::UpdateMode::unstable_Immediate);
}

- (void)finalizeUpdates:(RNComponentViewUpdateMask)updateMask {
  [super finalizeUpdates:updateMask];

  // Emit pending mount event now that eventEmitter is available
  if (_pendingMountEvent && (updateMask & RNComponentViewUpdateMaskEventEmitter)) {
    _pendingMountEvent = NO;
    [TrueSheetLifecycleEvents emitMount:_eventEmitter];
  }

  if (!(updateMask & RNComponentViewUpdateMaskProps) || !_controller)
    return;

  // Registered on mount, not on window attach: a host mounted under a
  // full-screen modal has no window yet but must still answer dismiss().
  if (self.tag > 0) {
    [TrueSheetModule registerView:self withTag:@(self.tag)];
  }

  [self setupScrollable];

  if (_isPresenting) {
    _pendingPropsUpdate = YES;
  } else if (_controller.isPresented) {
    _pendingPropsUpdate = YES;
    [self setupSheetDetentsForSizeChange];
  } else if (_initialDetentIndex >= 0) {
    _pendingLayoutUpdate = NO;
    if ([self presentationWindow]) {
      [self presentInitialIfNeeded];
    }
  }
}

- (void)prepareForRecycle {
  [super prepareForRecycle];

  // A presented sheet is intentionally not dismissed on unmount. Users must
  // dismiss() first. Dismissing here would slide the sheet out blank, since
  // React already removed its content. Under a
  // react-native-screens modal, UIKit also waits for the sheet's dismissal
  // before it dismisses the modal, so goBack() lags behind the sheet.

  // Pooled mid-dismissal: the next mount can reuse this host — and its
  // controller — while the previous sheet is still animating out. Detach until
  // that transition ends so its tail (didBlur, didDismiss, position) can't reach
  // the new mount, then hand the controller back and let auto-present retry.
  if (_controller.isBeingDismissed) {
    _controller.delegate = nil;

    __weak __typeof(self) weakSelf = self;
    TrueSheetRunAfterTransition(_controller, ^{
      __typeof(self) strongSelf = weakSelf;
      if (!strongSelf)
        return;

      strongSelf->_controller.delegate = strongSelf;
      strongSelf->_controller.activeDetentIndex = -1;
      if ([strongSelf presentationWindow]) {
        [strongSelf presentInitialIfNeeded];
      }
    });
  }

  [self cancelPendingPresent];

  // A delegate detached above drops the didPresent that would clear it
  _isPresenting = NO;
  _pendingDetents = nil;

  _lastStateSize = CGSizeZero;
  _didInitiallyPresent = NO;
  _isInitialPresentScheduled = NO;
  _dismissedByNavigation = NO;
  _pendingNavigationRepresent = NO;
}

#pragma mark - Child Component Mounting

- (void)cleanupContainerView {
  if (_containerView == nil)
    return;

  _containerView.delegate = nil;
  [_touchHandler detachFromView:_containerView];
  [_containerView removeFromSuperview];

  _containerView = nil;
}

- (void)mountChildComponentView:(UIView<RCTComponentViewProtocol> *)childComponentView index:(NSInteger)index {
  if (![childComponentView isKindOfClass:[TrueSheetContainerView class]])
    return;

  if (_containerView != nil && _containerView != childComponentView) {
    RCTLogWarn(@"TrueSheet: Sheet can only have one container component.");
    [self cleanupContainerView];
  }

  if (_snapshotView) {
    [_snapshotView removeFromSuperview];
    _snapshotView = nil;
  }

  _containerView = (TrueSheetContainerView *)childComponentView;
  _containerView.delegate = self;

  [_touchHandler attachToView:_containerView];
  [_controller.view addSubview:_containerView];
  [_controller.view bringSubviewToFront:_containerView];
  _controller.accessibilityContentView = _containerView;
  [_controller setupAccessibilityContainer];

  CGFloat contentHeight = [_containerView contentHeight];
  if (contentHeight > 0) {
    _controller.contentHeight = @(contentHeight);
  }

  CGFloat headerHeight = [_containerView headerHeight];
  if (headerHeight > 0) {
    _controller.headerHeight = @(headerHeight);
  }

  if ([_containerView footerHeight] > 0) {
    [self syncFooterMetrics];
  }

  CGFloat peekContentHeight = [_containerView peekContentHeight];
  if (peekContentHeight > 0) {
    _controller.peekContentHeight = @(peekContentHeight);
  }

  if (_eventEmitter) {
    [TrueSheetLifecycleEvents emitMount:_eventEmitter];
  } else {
    _pendingMountEvent = YES;
  }
}

- (void)unmountChildComponentView:(UIView<RCTComponentViewProtocol> *)childComponentView index:(NSInteger)index {
  if (![childComponentView isKindOfClass:[TrueSheetContainerView class]])
    return;

  if (_containerView == nil || _containerView != childComponentView)
    return;

  if (_controller.isPresented) {
    UIView *superView = _containerView.superview;
    UIView *snapshot = [_containerView snapshotViewAfterScreenUpdates:NO];
    if (snapshot) {
      snapshot.frame = _containerView.frame;
      [superView insertSubview:snapshot belowSubview:_containerView];
      _snapshotView = snapshot;
    }
  }

  [self cleanupContainerView];
}

#pragma mark - TurboModule Methods

- (void)presentAtIndex:(NSInteger)index
              animated:(BOOL)animated
      transitionHandle:(NSInteger)transitionHandle
            completion:(nullable TrueSheetCompletionBlock)completion {
  if (_controller.isBeingPresented || _controller.isPresented || _isPresentPending) {
    RCTLogWarn(@"TrueSheet: sheet is already presented. Use resize() to change detent.");
    if (completion) {
      completion(YES, nil);
    }
    return;
  }

  UIViewController *presentingViewController = [self findPresentingViewController];
  if (!presentingViewController) {
    if (!self.window) {
      RCTLogWarn(
        @"TrueSheet: sheet is not in a window. Present it once its screen is visible, or use initialDetentIndex.");
    }

    NSError *error = [NSError errorWithDomain:@"com.lodev09.TrueSheet"
                                         code:1001
                                     userInfo:@{NSLocalizedDescriptionKey : @"No presenting view controller found"}];
    if (completion) {
      completion(NO, error);
    }
    return;
  }

  // A controller still animating out of the presenter (e.g. a navigation modal
  // closing), or a presenter still animating in (e.g. a Modal opening), makes
  // UIKit queue this presentation and refuse another one meanwhile, so everything
  // measured below goes stale before it starts. Present once that transition ends.
  UIViewController *dismissing = presentingViewController.presentedViewController;
  id<UIViewControllerTransitionCoordinator> blockingCoordinator = nil;
  if (dismissing.isBeingDismissed) {
    blockingCoordinator = dismissing.transitionCoordinator;
  } else if (presentingViewController.isBeingPresented) {
    blockingCoordinator = presentingViewController.transitionCoordinator;
  }
  if (blockingCoordinator) {
    _isPresentPending = YES;
    _pendingPresentCompletion = completion;
    NSUInteger generation = ++_pendingPresentGeneration;

    __weak __typeof(self) weakSelf = self;
    [blockingCoordinator animateAlongsideTransition:nil
                                         completion:^(id<UIViewControllerTransitionCoordinatorContext> context) {
                                           dispatch_async(dispatch_get_main_queue(), ^{
                                             __typeof(self) strongSelf = weakSelf;
                                             if (!strongSelf || !strongSelf->_isPresentPending ||
                                                 strongSelf->_pendingPresentGeneration != generation)
                                               return;

                                             TrueSheetCompletionBlock pendingCompletion =
                                               strongSelf->_pendingPresentCompletion;
                                             strongSelf->_isPresentPending = NO;
                                             strongSelf->_pendingPresentCompletion = nil;
                                             [strongSelf presentAtIndex:index
                                                               animated:animated
                                                       transitionHandle:transitionHandle
                                                             completion:pendingCompletion];
                                           });
                                         }];
    return;
  }

  // Reset navigation dismiss flag when presenting (handles view recycling edge cases).
  // Not before a deferred present: until it runs, the sheet is still hidden by navigation.
  _dismissedByNavigation = NO;

  // Parked by a presentation that never reached didPresent
  if (_pendingDetents) {
    _controller.detents = _pendingDetents;
    _pendingDetents = nil;
  }

  // Before anything reads `sheetPresentationController`, which creates the presentation controller.
  _presentedTransitionHandle = transitionHandle;
  [self setupPreferredTransitionInWindow:presentingViewController.view.window];
  [_controller setupAnchorViewInView:presentingViewController.view];
  [_controller setupSheetSizing];
  [_controller setupSheetProps];

  // Detect before measuring so a first-time detection doesn't shift sizes mid-animation.
  [self setupScrollable];

  // Measure synchronously so the presentation starts at the right height —
  // async size reports would otherwise land mid-animation and force a
  // detent retarget that snaps the presentation stack.
  if (_containerView) {
    _controller.contentHeight = @([_containerView contentHeight]);
    _controller.headerHeight = @([_containerView headerHeight]);
    [self syncFooterMetrics];
    _controller.peekContentHeight = @([_containerView peekContentHeight]);
  }
  _pendingSizeChange = NO;
  // Props queued while the previous presentation dismissed — applied above.
  _pendingPropsUpdate = NO;

  [self refreshFooterBottomInset];
  [_controller setupSheetDetents];
  [_controller setupActiveDetentWithIndex:index];

  [_screensEventObserver capturePresenterScreenFromView:self];
  [_screensEventObserver startObservingWithState:_state.get()->getData()];

  UIWindow *window = presentingViewController.view.window;
  // Wider than isBeingPresented: UIKit can queue the transition past this call,
  // and clears isBeingPresented at viewDidAppear, before didPresent applies what was parked.
  _isPresenting = YES;
  [presentingViewController presentViewController:_controller
                                         animated:animated
                                       completion:^{
                                         [TrueSheetOverlayView bringOverlaysToFrontInWindow:window];
                                         if (completion) {
                                           completion(YES, nil);
                                         }
                                       }];

  // Presenting adds the sheet's transition view on top of the window once the
  // transition starts — re-front overlays alongside it so the first frame is
  // already ordered (and again on completion in case the transition was queued)
  id<UIViewControllerTransitionCoordinator> coordinator = _controller.transitionCoordinator;
  if (coordinator) {
    [coordinator
      animateAlongsideTransition:^(id<UIViewControllerTransitionCoordinatorContext> context) {
        [TrueSheetOverlayView bringOverlaysToFrontInWindow:window];
      }
                      completion:nil];
  } else {
    [TrueSheetOverlayView bringOverlaysToFrontInWindow:window];
  }
}

- (void)setupPreferredTransitionInWindow:(UIWindow *)window {
#if RNTS_IPHONE_OS_VERSION_AVAILABLE(18_0)
  if (@available(iOS 18.0, *)) {
    UIViewControllerTransition *transition = [self preferredTransitionInWindow:window];
    if (transition) {
      // `.automatic` resolves to full screen under a preferred transition.
      _controller.modalPresentationStyle = UIModalPresentationPageSheet;
    }
    _controller.preferredTransition = transition;
  }
#endif
}

#if RNTS_IPHONE_OS_VERSION_AVAILABLE(18_0)
- (nullable UIViewControllerTransition *)preferredTransitionInWindow:(UIWindow *)window API_AVAILABLE(ios(18.0)) {
  switch (_transitionOptions.transitionType) {
    case TrueSheetViewTransitionType::CrossDissolve:
      return [UIViewControllerTransition crossDissolveTransition];
    case TrueSheetViewTransitionType::CoverVertical:
      return [UIViewControllerTransition coverVerticalTransition];
    case TrueSheetViewTransitionType::FlipHorizontal:
      return [UIViewControllerTransition flipHorizontalTransition];
    case TrueSheetViewTransitionType::Zoom:
      break;
  }

  // Zooms the sheet out of the presentation's source view, and back into it on dismiss.
  UIView *sourceView = _presentedTransitionHandle > 0 ? [window viewWithTag:_presentedTransitionHandle] : nil;
  if (!sourceView) {
    return nil;
  }

  UIZoomTransitionOptions *options = [[UIZoomTransitionOptions alloc] init];
  BOOL interactiveDismiss = _transitionOptions.interactiveDismiss;
  __weak TrueSheetViewController *weakController = _controller;
  options.interactiveDismissShouldBegin = ^BOOL(UIZoomTransitionInteractionContext *context) {
    // The zoom's drag otherwise wins over the sheet's own, so a drag down from a higher
    // detent would dismiss instead of resizing.
    return interactiveDismiss && weakController.currentDetentIndex <= 0;
  };

  const auto &rect = _transitionOptions.alignmentRect;
  if (rect.width > 0 && rect.height > 0) {
    CGRect alignmentRect = CGRectMake(rect.x, rect.y, rect.width, rect.height);
    options.alignmentRectProvider = ^CGRect(UIZoomTransitionAlignmentRectContext *context) {
      return alignmentRect;
    };
  }

  NSInteger handle = _presentedTransitionHandle;
  __weak UIView *weakSourceView = sourceView;
  return [UIViewControllerTransition
       zoomWithOptions:options
    sourceViewProvider:^UIView *(UIZoomTransitionSourceViewProviderContext *context) {
      // Zooming inserts a view next to the source. Skip a source that is
      // leaving with its sheet (e.g. dismissAll) or was recycled, so React
      // can't unmount its siblings while that view shifts their indices.
      UIView *view = weakSourceView;
      if (!view.window || view.tag != handle || context.sourceViewController.isBeingDismissed) {
        return nil;
      }
      return view;
    }];
}
#endif

- (void)resizeToIndex:(NSInteger)index completion:(nullable TrueSheetCompletionBlock)completion {
  if (!_controller.isPresented) {
    RCTLogWarn(@"TrueSheet: Cannot resize. Sheet is not presented.");
    if (completion) {
      completion(YES, nil);
    }
    return;
  }

  // updateStateWithSize is too late for a view already waiting for layout: UIKit's
  // layout pass is under way there, and layoutIfNeeded inside it skips that view.
  [self layoutPendingContent];

  [_controller.sheetPresentationController animateChanges:^{
    [self->_controller resizeToDetentIndex:index];
  }];

  if (completion) {
    completion(YES, nil);
  }
}

- (TrueSheetViewController *)viewController {
  return _controller;
}

// Gone or still animating out. A sheet still animating in isn't hidden yet.
- (BOOL)isHiddenByNavigation {
  return _dismissedByNavigation &&
         (_controller.isBeingDismissed || (!_controller.isPresented && !_controller.isBeingPresented));
}

- (void)emitDismissedPosition {
  [TrueSheetStateEvents emitPositionChange:_eventEmitter
                                     index:-1
                                  position:_controller.screenHeight
                                    detent:0
                                  realtime:NO];
}

/**
 * Drops a deferred present and resolves its caller. Returns whether one was pending.
 */
- (BOOL)cancelPendingPresent {
  if (!_isPresentPending) {
    return NO;
  }

  TrueSheetCompletionBlock pendingCompletion = _pendingPresentCompletion;
  _isPresentPending = NO;
  _pendingPresentCompletion = nil;
  if (pendingCompletion) {
    pendingCompletion(YES, nil);
  }
  return YES;
}

- (void)dismissAnimated:(BOOL)animated completion:(nullable TrueSheetCompletionBlock)completion {
  // Cancels a scheduled initialDetentIndex present on every path below
  BOOL hadInitialPresentScheduled = _isInitialPresentScheduled;
  _isInitialPresentScheduled = NO;

  // JS still sees a sheet hidden by navigation as open, so turn the hide into a real dismissal.
  if (self.isHiddenByNavigation) {
    _dismissedByNavigation = NO;
    [TrueSheetLifecycleEvents emitWillDismiss:_eventEmitter];

    // Still animating out: viewControllerDidDismiss emits didDismiss when it lands, then resolve.
    if (_controller.isBeingDismissed) {
      TrueSheetRunAfterTransition(_controller, ^{
        if (completion) {
          completion(YES, nil);
        }
      });
      return;
    }

    [self cancelPendingPresent];
    [self viewControllerDidDismiss];
    if (completion) {
      completion(YES, nil);
    }
    return;
  }

  // Dismissing before a deferred present starts cancels it — nothing was presented.
  // A sheet already open with a scheduled initialDetentIndex present still dismisses below.
  if ([self cancelPendingPresent] ||
      (hadInitialPresentScheduled && !_controller.isPresented && !_controller.isBeingPresented)) {
    if (completion) {
      completion(YES, nil);
    }
    return;
  }

  // Still animating in (isPresented flips at viewDidAppear): dismiss once the presentation lands
  id<UIViewControllerTransitionCoordinator> presentCoordinator =
    _controller.isBeingPresented ? _controller.transitionCoordinator : nil;
  if (presentCoordinator) {
    __weak __typeof(self) weakSelf = self;
    [presentCoordinator animateAlongsideTransition:nil
                                        completion:^(id<UIViewControllerTransitionCoordinatorContext> context) {
                                          dispatch_async(dispatch_get_main_queue(), ^{
                                            [weakSelf dismissAnimated:animated completion:completion];
                                          });
                                        }];
    return;
  }

  // A cancelled swipe keeps isBeingDismissed set while the sheet springs back: try again once it settles
  id<UIViewControllerTransitionCoordinator> dismissCoordinator =
    _controller.isBeingDismissed ? _controller.transitionCoordinator : nil;
  if (dismissCoordinator) {
    __weak __typeof(self) weakSelf = self;
    [dismissCoordinator animateAlongsideTransition:nil
                                        completion:^(id<UIViewControllerTransitionCoordinatorContext> context) {
                                          BOOL cancelled = context.isCancelled;
                                          dispatch_async(dispatch_get_main_queue(), ^{
                                            __typeof(self) strongSelf = weakSelf;
                                            if (cancelled && strongSelf) {
                                              [strongSelf dismissAnimated:animated completion:completion];
                                            } else if (completion) {
                                              completion(YES, nil);
                                            }
                                          });
                                        }];
    return;
  }

  if (_controller.isBeingDismissed || !_controller.isPresented) {
    RCTLogWarn(@"TrueSheet: sheet is already dismissed. No need to dismiss it again.");

    if (completion) {
      completion(YES, nil);
    }
    return;
  }

  // Dismiss from the presenting view controller to dismiss this sheet and all its children
  UIViewController *presenter = _controller.presentingViewController;
  [presenter dismissViewControllerAnimated:animated
                                completion:^{
                                  if (completion) {
                                    completion(YES, nil);
                                  }
                                }];
}

- (void)dismissStackAnimated:(BOOL)animated completion:(nullable TrueSheetCompletionBlock)completion {
  if (_controller.isBeingDismissed || !_controller.isPresented) {
    RCTLogWarn(@"TrueSheet: sheet is already dismissed. No need to dismiss it again.");

    if (completion) {
      completion(YES, nil);
    }
    return;
  }

  // Only dismiss presented children, not this sheet itself
  UIViewController *presented = _controller.presentedViewController;
  if (!presented) {
    if (completion) {
      completion(YES, nil);
    }
    return;
  }

  // A controller already animating out of this sheet (e.g. a navigation modal
  // closing) makes UIKit treat the dismiss below as dismissing this sheet
  // itself. Wait for that transition, then dismiss whatever is still on top.
  if (presented.isBeingDismissed) {
    __weak __typeof(self) weakSelf = self;
    TrueSheetRunAfterTransition(presented, ^{
      __typeof(self) strongSelf = weakSelf;
      // Dismissed while waiting: resolve without the already-dismissed warning
      if (strongSelf && strongSelf->_controller.isPresented && !strongSelf->_controller.isBeingDismissed) {
        [strongSelf dismissStackAnimated:animated completion:completion];
      } else if (completion) {
        completion(YES, nil);
      }
    });
    return;
  }

  // Calling dismiss on _controller dismisses all VCs presented on top of it, but keeps _controller presented
  [_controller dismissViewControllerAnimated:animated
                                  completion:^{
                                    if (completion) {
                                      completion(YES, nil);
                                    }
                                  }];
}

#pragma mark - TrueSheetContainerViewDelegate

/**
 * Coalesces prop and size changes outside Fabric's mount transaction so
 * the footer's layout can mount inside UIKit's resize animation.
 */
- (void)setupSheetDetentsForSizeChange {
  // Keep the footer's absorbed inset in sync with the latest measured heights
  // even before presenting, so the sheet presents at its final size.
  [self refreshFooterBottomInset];

  // Retargeting the in-flight presentation makes UIKit snap the whole stack
  // (including the sheet behind) instead of animating. Defer to didPresent —
  // presentAtIndex measured synchronously, so this is usually a no-op.
  if (_isPresenting) {
    _pendingSizeChange = YES;
    return;
  }

  // Not presented: presentAtIndex measures at present time.
  if (!_controller.isPresented || _isSheetUpdatePending)
    return;

  // Dismissing: the sheet is going away — touching detents perturbs the
  // presentation stack, visibly glitching the sheet behind. An interactive
  // dismiss can still cancel, so retry once the transition resolves.
  if (_controller.isBeingDismissed) {
    id<UIViewControllerTransitionCoordinator> coordinator = _controller.transitionCoordinator;
    if (coordinator) {
      _isSheetUpdatePending = YES;

      __weak __typeof(self) weakSelf = self;
      [coordinator animateAlongsideTransition:nil
                                   completion:^(id<UIViewControllerTransitionCoordinatorContext> context) {
                                     dispatch_async(dispatch_get_main_queue(), ^{
                                       __typeof(self) strongSelf = weakSelf;
                                       if (!strongSelf)
                                         return;

                                       strongSelf->_isSheetUpdatePending = NO;
                                       [strongSelf setupSheetDetentsForSizeChange];
                                     });
                                   }];
    }
    return;
  }

  _isSheetUpdatePending = YES;

  dispatch_async(dispatch_get_main_queue(), ^{
    self->_isSheetUpdatePending = NO;
    if (!self->_containerView || !self->_controller.isPresented || self->_controller.isBeingDismissed)
      return;

    // First, so the peek and footer measurements below see queued content
    [self layoutPendingContent];

    // Refresh here (not just on peek size events) since the peek's offset
    // within the content can change without its own size changing.
    self->_controller.peekContentHeight = @([self->_containerView peekContentHeight]);
    [self refreshFooterBottomInset];

    // Size first: the props rebuild refreshes the heights itself, hiding the
    // change from the controller and skipping its post-resize settle.
    [self->_controller setupSheetDetentsForSizeChange];
    if (self->_pendingPropsUpdate) {
      self->_pendingPropsUpdate = NO;
      [self applySheetPropsUpdate];
    }
  });
}

- (void)containerViewContentDidChangeSize:(CGSize)newSize {
  _controller.contentHeight = @(newSize.height);
  [self setupSheetDetentsForSizeChange];
}

- (void)containerViewHeaderDidChangeSize:(CGSize)newSize {
  _controller.headerHeight = @(newSize.height);
  [self setupSheetDetentsForSizeChange];
}

- (void)containerViewFooterDidChangeSize:(CGSize)newSize {
  [self syncFooterMetrics];
  [self setupSheetDetentsForSizeChange];
  [_controller refreshAccessibilityContainer];
}

- (void)containerViewDidMountTransaction {
  [_controller refreshAccessibilityContainerIfChanged];
}

- (void)containerViewPeekDidChangeSize:(CGSize)newSize {
  [self setupSheetDetentsForSizeChange];
}

// When the ScrollView changes (e.g. conditional remount), re-detect the new ScrollView.
- (void)containerViewScrollViewDidChange {
  [self setupScrollable];
}

#pragma mark - TrueSheetViewControllerDelegate

- (void)viewControllerWillPresentAtIndex:(NSInteger)index position:(CGFloat)position detent:(CGFloat)detent {
  _controller.activeDetentIndex = index;
  // Before emitting, so an input focused in onWillPresent raises a tracked keyboard
  [_containerView setupKeyboardObserverWithViewController:_controller];
  [TrueSheetLifecycleEvents emitWillPresent:_eventEmitter index:index position:position detent:detent];
}

- (void)viewControllerDidPresentAtIndex:(NSInteger)index position:(CGFloat)position detent:(CGFloat)detent {
  _isPresenting = NO;
  [TrueSheetLifecycleEvents emitDidPresent:_eventEmitter index:index position:position detent:detent];

  if (_pendingPropsUpdate) {
    _pendingPropsUpdate = NO;
    [self layoutPendingContent];
    [self applySheetPropsUpdate];
  }

  if (_pendingSizeChange) {
    _pendingSizeChange = NO;
    [self setupSheetDetentsForSizeChange];
  }
}

- (void)viewControllerDidDrag:(UIGestureRecognizerState)state
                        index:(NSInteger)index
                     position:(CGFloat)position
                       detent:(CGFloat)detent {
  switch (state) {
    case UIGestureRecognizerStateBegan:
      [TrueSheetDragEvents emitDragBegin:_eventEmitter index:index position:position detent:detent];
      break;
    case UIGestureRecognizerStateChanged:
      [TrueSheetDragEvents emitDragChange:_eventEmitter index:index position:position detent:detent];
      break;
    case UIGestureRecognizerStateEnded:
    case UIGestureRecognizerStateCancelled:
      [TrueSheetDragEvents emitDragEnd:_eventEmitter index:index position:position detent:detent];
      break;
    default:
      break;
  }
}

- (void)viewControllerWillDismiss {
  if (!_dismissedByNavigation) {
    [TrueSheetLifecycleEvents emitWillDismiss:_eventEmitter];
  }
}

- (void)viewControllerDidAttemptDismiss {
  [TrueSheetLifecycleEvents emitDismissAttempt:_eventEmitter];
}

- (void)viewControllerDidDismiss {
  _isPresenting = NO;
  [_containerView cleanupKeyboardObserver];
  if (!_dismissedByNavigation) {
    _dismissedByNavigation = NO;
    _pendingNavigationRepresent = NO;

    _controller.activeDetentIndex = -1;
    [TrueSheetLifecycleEvents emitDidDismiss:_eventEmitter];
  }
}

- (void)viewControllerDidChangeDetent:(NSInteger)index position:(CGFloat)position detent:(CGFloat)detent {
  if (_controller.activeDetentIndex != index) {
    _controller.activeDetentIndex = index;
  }
  [TrueSheetStateEvents emitDetentChange:_eventEmitter index:index position:position detent:detent];
  [_controller refreshAccessibilityContainerIfChanged];
}

- (void)viewControllerDidChangePosition:(CGFloat)index
                               position:(CGFloat)position
                                 detent:(CGFloat)detent
                               realtime:(BOOL)realtime {
  [TrueSheetStateEvents emitPositionChange:_eventEmitter index:index position:position detent:detent realtime:realtime];
}

- (void)viewControllerDidChangeSize:(CGSize)size {
  [self updateStateWithSize:size];
}

// Layouts during a drag or resize measure the keyboard against UIKit's in-flight
// sheet transform, leaving the footer's keyboard slide off by a few points. Eased,
// as correcting a resize in one frame shows.
- (void)viewControllerDidSettle {
  [UIView animateWithDuration:0.2
                        delay:0
                      options:UIViewAnimationOptionAllowUserInteraction
                   animations:^{
                     [self->_containerView updateFooterKeyboardOffset];
                   }
                   completion:nil];
}

- (void)viewControllerSafeAreaInsetsDidChange {
  [self refreshFooterBottomInset];
  [_containerView updateFooterKeyboardOffset];
}

- (void)viewControllerWillFocus {
  [TrueSheetFocusEvents emitWillFocus:_eventEmitter];
}

- (void)viewControllerDidFocus {
  [TrueSheetFocusEvents emitDidFocus:_eventEmitter];
}

- (void)viewControllerWillBlur {
  [TrueSheetFocusEvents emitWillBlur:_eventEmitter];
}

- (void)viewControllerDidBlur {
  [TrueSheetFocusEvents emitDidBlur:_eventEmitter];
}

#pragma mark - RNScreensEventObserverDelegate

- (void)presenterScreenWillDisappear {
  if (_controller.isPresented && !_controller.isBeingDismissed) {
    _dismissedByNavigation = YES;
    [self dismissAnimated:YES completion:nil];
  }
}

- (void)presenterScreenWillAppear {
  if (_dismissedByNavigation && !_controller.isPresented && !_controller.isBeingPresented) {
    if ([self presentationWindow]) {
      [self presentAtIndex:_controller.activeDetentIndex
                  animated:YES
          transitionHandle:_presentedTransitionHandle
                completion:nil];
    } else {
      _pendingNavigationRepresent = YES;
    }
  }
}

- (void)presenterInteractiveDismissDidBegin {
  [_controller beginInteractiveDismiss];
}

- (void)presenterInteractiveDismissDidUpdate:(CGFloat)progress {
  [_controller updateInteractiveDismiss:progress];
}

- (void)presenterInteractiveDismissDidEnd:(BOOL)cancelled duration:(NSTimeInterval)duration {
  if (cancelled) {
    [_controller cancelInteractiveDismissWithDuration:duration];
    return;
  }

  // Only a sheet on screen or still animating in is hidden by navigation; a closed one has nothing to hide.
  if ((!_controller.isPresented && !_controller.isBeingPresented) || _controller.isBeingDismissed) {
    [_controller finishInteractiveDismissWithDuration:duration completion:nil];
    return;
  }

  _dismissedByNavigation = YES;
  __weak __typeof(self) weakSelf = self;
  [_controller finishInteractiveDismissWithDuration:duration
                                         completion:^{
                                           [weakSelf dismissAnimated:NO completion:nil];
                                         }];
}

#pragma mark - Private Helpers

// UIKit lays the sheet out inside animateChanges:, and a size change there mounts
// synchronously (updateStateWithSize). A view mounted since the last layout pass,
// or one from a commit still queued for the main thread, would get its first
// layout inside the animation and grow in from a zero frame.
- (void)layoutPendingContent {
  [UIView performWithoutAnimation:^{
    // An immediate state update mounts every commit still queued for the main thread
    if (self->_state) {
      auto stateData = self->_state->getData();
      self->_state->updateState(std::move(stateData), facebook::react::EventQueue::UpdateMode::unstable_Immediate);
    }
    [self->_containerView layoutIfNeeded];
  }];
}

- (void)setupScrollable {
  if (!_containerView)
    return;

  _containerView.scrollableOptions = _scrollableOptions;
  _containerView.scrollableHandle = _scrollableHandle;
  _containerView.safeAreaInsetAdjustment = (_scrollableOptions ? _scrollableOptions.safeAreaInsetAdjustment : YES) &&
                                           _insetAdjustment == TrueSheetViewInsetAdjustment::Automatic;
  _containerView.footerInsetAdjustment = _controller.footerInsetAdjustment;
  [self refreshFooterBottomInset];
  [_containerView setupScrollable];
}

// footerHeight and appliedFooterBottomInset must stay paired — detent math
// subtracts exactly the inset baked into the measured footer height (see
// autoDetentBottomInset/peekDetentBottomInset).
- (void)syncFooterMetrics {
  _controller.footerHeight = @([_containerView footerHeight]);
  _controller.appliedFooterBottomInset = [_containerView footerAppliedBottomInset];
}

// Recomputes the inset the footer absorbs and pushes it down. The inset
// depends on measured heights and detents (see maxNaturalDetentHeight), so
// this runs on size and detent changes — not just prop updates.
- (void)refreshFooterBottomInset {
  if (!_containerView)
    return;

  // appliedFooterBottomInset is NOT set here — it tracks what's actually
  // baked into the footer's measured height (reported with its layout), not
  // what was just pushed. Setting it at push time desyncs the pair and lets
  // a seeded inset read as natural content height (see maxNaturalDetentHeight).
  CGFloat inset = _controller.footerBottomInset;
  _containerView.footerBottomInset = inset;

  // Publish the inset so a footer set later (e.g. navigation setOptions) is
  // padded on its very first layout instead of resizing the sheet twice.
  if (_insetAdjustment == TrueSheetViewInsetAdjustment::Automatic) {
    TrueSheetInsets::setBottomSafeArea(inset);
  }
}

// Callers run layoutPendingContent first.
- (void)applySheetPropsUpdate {
  BOOL pendingLayoutUpdate = _pendingLayoutUpdate;
  _pendingLayoutUpdate = NO;

  if (_pendingDetents) {
    _controller.detents = _pendingDetents;
    _pendingDetents = nil;
    [self refreshFooterBottomInset];
  }

  UIView *presenterView = _controller.presentingViewController.view;
  [_controller setupAnchorViewInView:presenterView];

  [_controller setupSheetSizing];

  [_controller.sheetPresentationController animateChanges:^{
    [self->_controller setupSheetProps];
    if (pendingLayoutUpdate) {
      [self->_controller setupSheetDetentsForDetentsChange];
    } else {
      [self->_controller setupSheetDetents];
    }
    [self->_controller applyActiveDetent];
  }];
  [_controller setupDraggable];

  // setupSheetProps refreshed it before the detents applied a new dim threshold
  [_controller refreshAccessibilityContainerIfChanged];
}

/**
 * The window this sheet presents in. A full-screen modal takes the views under
 * it out of the window. A sheet hosted beside the stack that presented it (e.g. a
 * sheet navigator's sheet, next to its base screen) still sits above that stack,
 * so it presents in the modal's window. A sheet inside that stack waits for its
 * screen to come back.
 */
- (nullable UIWindow *)presentationWindow {
  if (self.window)
    return self.window;

  UIView *rootView = self;
  while (rootView.superview) {
    rootView = rootView.superview;
  }

  // A detached view controller's root view still responds through its controller
  UIResponder *responder = rootView.nextResponder;
  if (![responder isKindOfClass:[UIViewController class]])
    return nil;

  // react-native-screens keeps a presented screen's reactSuperview on its stack
  UIViewController *modal = ((UIViewController *)responder).presentedViewController;
  UIView *presentingStack = modal.viewIfLoaded.reactSuperview;
  if (modal.isBeingDismissed || ![presentingStack isDescendantOfView:rootView] ||
      [self isDescendantOfView:presentingStack])
    return nil;

  return modal.view.window;
}

- (UIViewController *)findPresentingViewController {
  UIViewController *rootViewController = [self presentationWindow].rootViewController;
  if (!rootViewController)
    return nil;

  // Find topmost presented view controller that is not being dismissed
  while (rootViewController.presentedViewController) {
    UIViewController *presented = rootViewController.presentedViewController;

    // Skip any view controller that is being dismissed
    if (presented.isBeingDismissed) {
      break;
    }
    rootViewController = presented;
  }

  return rootViewController;
}

@end

Class<RCTComponentViewProtocol> TrueSheetViewCls(void) {
  return TrueSheetView.class;
}

#endif  // RCT_NEW_ARCH_ENABLED
