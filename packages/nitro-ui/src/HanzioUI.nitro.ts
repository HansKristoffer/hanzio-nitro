import { Android, iOS, type HybridObject } from 'nitro-core';
import type { View, ViewController } from 'nitro-ui-renderer/hybrids';

export * from '#nitro/HanzioModalScreen';
export * from '#nitro/HanzioContextMenuView';
export * from '#nitro/HanzioMenuButton';
export * from '#nitro/HanzioHeaderButtons';
export * from '#nitro/HanzioSymbolIconView';
export * from '#nitro/HanzioSegmentedControlView';
export * from '#nitro/HanzioActivityIndicatorView';
export * from '#nitro/HanzioSwipeActionsView';
export * from '#nitro/HanzioHeaderBar';
export * from '#nitro/HanzioRefreshControlView';
export * from '#nitro/HanzioSwitchView';
export * from '#nitro/HanzioDatePickerView';
export * from '#nitro/HanzioTextFieldView';
export * from '#nitro/HanzioTextAreaView';
export * from '#nitro/HanzioSliderView';
export * from '#nitro/HanzioPopoverView';
export * from '#nitro/HanzioBarChartView';
export * from '#nitro/HanzioUITools';

export interface MenuItem {
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  readonly systemImage: string;
  readonly parent: string;
  readonly group: string;
  readonly section: string;
  readonly destructive: boolean;
  readonly disabled: boolean;
  readonly on: boolean;
}

export interface HeaderButton {
  readonly id: string;
  readonly title: string;
  readonly systemImage: string;
  readonly androidIcon: string;
  readonly leading: boolean;
  readonly separate: boolean;
  readonly prominent: boolean;
  readonly disabled: boolean;
  readonly tintColor: string;
  readonly menu: MenuItem[];
}

export interface SwipeAction {
  readonly id: string;
  readonly title: string;
  readonly accessibilityLabel: string;
  readonly systemImage: string;
  readonly fill: string;
  readonly iconColor: string;
}

export interface SymbolPreload {
  readonly name: string;
  readonly size: number;
  readonly color: string;
}

/**
 * Presents its children inside a native `UISheetPresentationController` or full-screen modal
 * (`formSheet`, `pageSheet`, `fullScreenModal`) with optional fractional `detents` (e.g. `[0.5, 1]`).
 */
@iOS({ language: 'swift', implementation: { className: 'HybridHanzioModalScreen' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridHanzioModalScreen' } })
export declare class HanzioModalScreen extends View {
  public constructor();
  readonly viewController: ViewController;
  presentation: string;
  detents: number[];
  showGrabber: boolean;
  sheetBackgroundColor: string;
  setOnDismiss(listener?: () => void): void;
  dismiss(): void;
}

/** Native long-press context menu (`UIContextMenuInteraction` on iOS, `PopupMenu` on Android). */
@iOS({ language: 'swift', implementation: { className: 'HybridHanzioContextMenuView' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridHanzioContextMenuView' } })
export declare class HanzioContextMenuView extends View {
  public constructor();
  items: MenuItem[];
  menuTitle: string;
  setOnSelect(listener?: (id: string) => void): void;
}

/** Native tap/long-press menu button (`UIButton` + `UIMenu` on iOS, `PopupMenu` on Android). */
@iOS({ language: 'swift', implementation: { className: 'HybridHanzioMenuButton' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridHanzioMenuButton' } })
export declare class HanzioMenuButton extends View {
  public constructor();
  items: MenuItem[];
  accessibilityTitle: string;
  opensOnLongPress: boolean;
  setOnSelect(listener?: (id: string) => void): void;
  setOnPress(listener?: () => void): void;
}

/**
 * Puts buttons in the native header of the screen it is rendered in (`UIBarButtonItem` on iOS,
 * `Toolbar` menu items on Android). Draws nothing itself.
 */
@iOS({ language: 'swift', implementation: { className: 'HybridHanzioHeaderButtons' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridHanzioHeaderButtons' } })
export declare class HanzioHeaderButtons extends View {
  public constructor();
  /** The screen's controller. iOS needs it to have the buttons ready before the screen is pushed. */
  viewController: ViewController | undefined;
  buttons: HeaderButton[];
  tintColor: string;
  setOnPress(listener?: (id: string) => void): void;
  setOnSelect(listener?: (id: string, itemId: string) => void): void;
}

/**
 * Adds a large title, a subtitle and a search field to the native header of the screen it is
 * rendered in. Draws nothing itself.
 */
@iOS({ language: 'swift', implementation: { className: 'HybridHanzioHeaderBar' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridHanzioHeaderBar' } })
export declare class HanzioHeaderBar extends View {
  public constructor();
  viewController: ViewController | undefined;
  largeTitle: boolean;
  subtitle: string;
  /** Empty means no search field. */
  searchPlaceholder: string;
  setOnSearchChange(listener?: (text: string) => void): void;
}

/** Pull to refresh (`UIRefreshControl`) for the scroll view it is rendered in. Draws nothing itself. */
@iOS({ language: 'swift', implementation: { className: 'HybridHanzioRefreshControlView' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridHanzioRefreshControlView' } })
export declare class HanzioRefreshControlView extends View {
  public constructor();
  refreshing: boolean;
  tintColor: string;
  setOnRefresh(listener?: () => void): void;
}

/** Native on/off switch (`UISwitch` on iOS, `Switch` on Android). */
@iOS({ language: 'swift', implementation: { className: 'HybridHanzioSwitchView' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridHanzioSwitchView' } })
export declare class HanzioSwitchView extends View {
  public constructor();
  value: boolean;
  disabled: boolean;
  tintColor: string;
  accessibilityTitle: string;
  setOnValueChange(listener?: (value: boolean) => void): void;
}

/** Native date picker (`UIDatePicker` on iOS, `DatePicker` and its dialog on Android). */
@iOS({ language: 'swift', implementation: { className: 'HybridHanzioDatePickerView' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridHanzioDatePickerView' } })
export declare class HanzioDatePickerView extends View {
  public constructor();
  /** Milliseconds since 1970, like `Date.getTime()`. */
  value: number;
  minimumValue: number | undefined;
  maximumValue: number | undefined;
  /** `compact` or `inline`. */
  display: string;
  tintColor: string;
  accessibilityTitle: string;
  setOnValueChange(listener?: (value: number) => void): void;
}

/** Native single-line text field with the keyboard and autofill options of the platform. */
@iOS({ language: 'swift', implementation: { className: 'HybridHanzioTextFieldView' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridHanzioTextFieldView' } })
export declare class HanzioTextFieldView extends View {
  public constructor();
  value: string;
  placeholder: string;
  placeholderColor: string;
  secure: boolean;
  keyboardType: string;
  contentType: string;
  autoCapitalize: string;
  autoCorrect: boolean;
  returnKey: string;
  disabled: boolean;
  fontSize: number;
  textColor: string;
  maxLength: number;
  clearButtonMode: string;
  accessibilityTitle: string;
  setOnChangeText(listener?: (text: string) => void): void;
  setOnSubmit(listener?: () => void): void;
  setOnFocus(listener?: () => void): void;
  setOnBlur(listener?: () => void): void;
  focus(): void;
  blur(): void;
}

/** Native multi-line text area (`UITextView` on iOS, multi-line `EditText` on Android). */
@iOS({ language: 'swift', implementation: { className: 'HybridHanzioTextAreaView' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridHanzioTextAreaView' } })
export declare class HanzioTextAreaView extends View {
  public constructor();
  value: string;
  placeholder: string;
  placeholderColor: string;
  autoCapitalize: string;
  autoCorrect: boolean;
  disabled: boolean;
  fontSize: number;
  textColor: string;
  maxLength: number;
  minLines: number;
  maxLines: number;
  accessibilityTitle: string;
  setOnChangeText(listener?: (text: string) => void): void;
  setOnFocus(listener?: () => void): void;
  setOnBlur(listener?: () => void): void;
  setOnContentHeightChange(listener?: (height: number) => void): void;
  focus(): void;
  blur(): void;
}

/** Native continuous or stepped slider (`UISlider` on iOS, `SeekBar` on Android). */
@iOS({ language: 'swift', implementation: { className: 'HybridHanzioSliderView' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridHanzioSliderView' } })
export declare class HanzioSliderView extends View {
  public constructor();
  value: number;
  minimumValue: number;
  maximumValue: number;
  step: number;
  disabled: boolean;
  minimumTrackTintColor: string;
  maximumTrackTintColor: string;
  thumbTintColor: string;
  accessibilityTitle: string;
  setOnValueChange(listener?: (value: number) => void): void;
  setOnSlidingComplete(listener?: (value: number) => void): void;
}

/**
 * Anchored native popover (`UIPopoverPresentationController` on iOS, `PopupWindow` on Android).
 * Its own layout box acts as the anchor rect; its children render inside the presented popover.
 */
@iOS({ language: 'swift', implementation: { className: 'HybridHanzioPopoverView' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridHanzioPopoverView' } })
export declare class HanzioPopoverView extends View {
  public constructor();
  readonly viewController: ViewController;
  open: boolean;
  preferredEdge: string;
  popoverBackgroundColor: string;
  contentWidth: number;
  contentHeight: number;
  setOnDismiss(listener?: () => void): void;
  dismiss(): void;
}

/** Hardware-tinted cached SF Symbol rendered in a single native view. */
@iOS({ language: 'swift', implementation: { className: 'HybridHanzioSymbolIconView' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridHanzioSymbolIconView' } })
export declare class HanzioSymbolIconView extends View {
  public constructor();
  name: string;
  size: number;
  color: string;
}

/** Native `UISegmentedControl` on iOS (drag-to-scrub + Liquid Glass) and segmented bar on Android. */
@iOS({ language: 'swift', implementation: { className: 'HybridHanzioSegmentedControlView' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridHanzioSegmentedControlView' } })
export declare class HanzioSegmentedControlView extends View {
  public constructor();
  labels: string[];
  selectedIndex: number;
  apportionsSegmentWidthsByContent: boolean;
  fontSize: number;
  trackColor: string;
  selectedColor: string;
  textColor: string;
  mutedColor: string;
  appearance: string;
  setOnSelectionChange(listener?: (index: number) => void): void;
}

/** Native indeterminate activity spinner, animating only while attached to a window. */
@iOS({ language: 'swift', implementation: { className: 'HybridHanzioActivityIndicatorView' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridHanzioActivityIndicatorView' } })
export declare class HanzioActivityIndicatorView extends View {
  public constructor();
  color: string;
}

/** Native trailing swipe-to-reveal row actions for list items. */
@iOS({ language: 'swift', implementation: { className: 'HybridHanzioSwipeActionsView' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridHanzioSwipeActionsView' } })
export declare class HanzioSwipeActionsView extends View {
  public constructor();
  actions: SwipeAction[];
  actionsBackground: string;
  labelColor: string;
  resetKey: string;
  close(): void;
  setOnAction(listener?: (id: string) => void): void;
}

/** Native interactive bar / stacked-bar chart (`SwiftUI Charts` on iOS, zero-allocation `Canvas` on Android). */
@iOS({ language: 'swift', implementation: { className: 'HybridHanzioBarChartView' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridHanzioBarChartView' } })
export declare class HanzioBarChartView extends View {
  public constructor();
  dataJson: string;
  selectedIndex: number;
  gridColor: string;
  ruleColor: string;
  setOnSelectIndex(listener?: (index: number) => void): void;
}

/** Native UIKit/Android utilities: render warmup, SF Symbol preloading, native glass toast, keyboard dismissal, and image viewer. */
@iOS({ language: 'swift', implementation: { className: 'HybridHanzioUITools' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridHanzioUITools' } })
export declare class HanzioUITools extends HybridObject {
  public constructor();
  dismissKeyboard(): void;
  warmRenderResources(): void;
  preloadSymbols(symbols: SymbolPreload[]): void;
  isReduceMotionEnabled(): boolean;
  showToast(
    title: string,
    description: string,
    variant: string,
    durationMs: number,
    actionTitle: string,
    id: string,
    placement: string,
    onAction?: () => void,
    onDismiss?: () => void,
  ): void;
  hideToast(): void;
  presentImageViewer(
    urls: string[],
    selectedIndex: number,
    title: string,
    onDismiss?: () => void,
  ): void;
}

export * from '#nitro/HanzioBlurDrawer';

/** Apply the target state and its gesture acknowledgement in the same native update. */
export interface BlurDrawerOptions {
  readonly isOpen: boolean;
  readonly eventCount: number;
  readonly fromRight: boolean;
  readonly gestureEnabled: boolean;
  readonly edgeWidth: number;
  readonly slideDistance: number;
  readonly blurRadius: number;
  readonly blurFalloff: number;
  readonly tintNear: string;
  readonly tintFar: string;
  readonly bottomFade: number;
  readonly overKeyboard: boolean;
  readonly closeOnPressOutside: boolean;
}

@iOS({ language: 'swift', implementation: { className: 'HybridHanzioBlurDrawer' } })
@Android({ language: 'kotlin', implementation: { className: 'HybridHanzioBlurDrawer' } })
export declare class HanzioBlurDrawer extends View {
  public constructor();
  configure(options: BlurDrawerOptions): void;
  setOnStateChange(listener?: (isOpen: boolean, eventCount: number) => void): void;
  setOnTransitionEnd(listener?: (isOpen: boolean) => void): void;
  setOnProgress(listener?: (progress: number) => void): void;
}
