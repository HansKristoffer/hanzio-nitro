import type { SharedViewProps } from 'nitro-ui-renderer';
import type { ViewController } from 'nitro-ui-renderer/hybrids';
import {
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  type ComponentType,
  type ReactNode,
  type RefAttributes,
} from 'react';
import type {
  HanzioActivityIndicatorView,
  HanzioBarChartView,
  HanzioContextMenuView,
  HanzioDatePickerView,
  HanzioHeaderBar,
  HanzioHeaderButtons,
  HanzioMenuButton,
  HanzioModalScreen,
  HanzioPopoverView,
  HanzioRefreshControlView,
  HanzioSegmentedControlView,
  HanzioSliderView,
  HanzioSwipeActionsView,
  HanzioSwitchView,
  HanzioSymbolIconView,
  HanzioTextAreaView,
  HanzioTextFieldView,
  HanzioUITools,
  HeaderButton,
  MenuItem,
  SwipeAction,
  SymbolPreload,
} from './HanzioUI.nitro';

export type {
  HanzioActivityIndicatorView,
  HanzioBarChartView,
  HanzioContextMenuView,
  HanzioDatePickerView,
  HanzioHeaderBar,
  HanzioHeaderButtons,
  HanzioMenuButton,
  HanzioModalScreen,
  HanzioPopoverView,
  HanzioRefreshControlView,
  HanzioSegmentedControlView,
  HanzioSliderView,
  HanzioSwipeActionsView,
  HanzioSwitchView,
  HanzioSymbolIconView,
  HanzioTextAreaView,
  HanzioTextFieldView,
  HanzioUITools,
  HeaderButton,
  MenuItem,
  SwipeAction,
  SymbolPreload,
};

export interface MenuItemInput {
  id: string;
  title: string;
  subtitle?: string;
  systemImage?: string;
  parent?: string;
  /** Titled section heading on iOS; divider group on Android. */
  group?: string;
  /** Untitled divider section on both iOS and Android (no heading shown). */
  section?: string;
  destructive?: boolean;
  disabled?: boolean;
  on?: boolean;
}

export interface SwipeActionInput {
  id: string;
  title: string;
  accessibilityLabel?: string;
  systemImage?: string;
  fill?: string;
  iconColor?: string;
}

export interface HeaderButtonInput {
  /**
   * Unique in this header. Give buttons on two screens the same id when they are the same button,
   * so iOS 26 keeps it in place during the transition.
   */
  id: string;
  /** Read by screen readers, and shown when there is no icon. */
  title: string;
  /** SF Symbol for iOS. */
  systemImage?: string;
  /** SVG path data on a 24×24 grid for Android, such as a Material icon's `d` attribute. */
  androidIcon?: string;
  /** `'left'` puts it beside the back button on iOS. Android keeps every button on the right. */
  placement?: 'left' | 'right';
  /** iOS 26+: gives the button its own piece of glass. Neighbours share one by default. */
  separate?: boolean;
  /** iOS: emphasizes the main action, but not while it is disabled. */
  prominent?: boolean;
  disabled?: boolean;
  /** CSS color of this button's icon. Defaults to the `tintColor` of `<HeaderButtons>`. */
  tintColor?: string;
  onPress?: () => void;
  /** Opens a native menu when tapped, in place of `onPress`. */
  menu?: MenuItemInput[];
  /** Called with the id of the chosen `menu` item. */
  onSelect?: (itemId: string) => void;
}

export function normalizeMenuItems(items: MenuItemInput[]): MenuItem[] {
  return items.map((item) => ({
    id: item.id,
    title: item.title,
    subtitle: item.subtitle ?? '',
    systemImage: item.systemImage ?? '',
    parent: item.parent ?? '',
    group: item.group ?? '',
    section: item.section ?? '',
    destructive: Boolean(item.destructive),
    disabled: Boolean(item.disabled),
    on: Boolean(item.on),
  }));
}

export function normalizeHeaderButtons(buttons: HeaderButtonInput[]): HeaderButton[] {
  const seen = new Set<string>();
  const result: HeaderButton[] = [];
  for (const button of buttons) {
    if (seen.has(button.id)) {
      console.warn(`HeaderButtons: skipped a second button with the id "${button.id}"`);
      continue;
    }
    seen.add(button.id);
    result.push({
      id: button.id,
      title: button.title,
      systemImage: button.systemImage ?? '',
      androidIcon: button.androidIcon ?? '',
      leading: button.placement === 'left',
      separate: Boolean(button.separate),
      prominent: Boolean(button.prominent),
      disabled: Boolean(button.disabled),
      tintColor: button.tintColor ?? '',
      menu: normalizeMenuItems(button.menu ?? []),
    });
  }
  return result;
}

export function normalizeSwipeActions(actions: SwipeActionInput[]): SwipeAction[] {
  return actions.map((a) => ({
    id: a.id,
    title: a.title,
    accessibilityLabel: a.accessibilityLabel ?? a.title,
    systemImage: a.systemImage ?? '',
    fill: a.fill ?? '#007aff',
    iconColor: a.iconColor ?? '#ffffff',
  }));
}

function isNitroRuntime(): boolean {
  return typeof globalThis !== 'undefined' && 'NitroModulesProxy' in globalThis;
}

// MARK: - Native Host Registrations

export interface ModalScreenProps extends SharedViewProps, RefAttributes<HanzioModalScreen> {
  presentation?: 'formSheet' | 'pageSheet' | 'fullScreenModal';
  detents?: number[];
  showGrabber?: boolean;
  /** Optional CSS background color. Leave unset on iOS 26+ sheets to preserve native Liquid Glass. */
  backgroundColor?: string;
  onDismiss?: () => void;
  children?: ReactNode;
}

export interface ContextMenuViewProps extends SharedViewProps {
  items: MenuItemInput[];
  menuTitle?: string;
  onSelect?: (id: string) => void;
  children?: ReactNode;
}

export interface MenuButtonProps extends SharedViewProps {
  items: MenuItemInput[];
  accessibilityTitle?: string;
  opensOnLongPress?: boolean;
  onSelect?: (id: string) => void;
  onPress?: () => void;
}

export interface HeaderButtonsProps {
  /** From left to right. */
  buttons: HeaderButtonInput[];
  /** CSS color of the icons, except those with their own. Defaults to the header's color. */
  tintColor?: string;
}

export interface HeaderBarProps {
  /**
   * On iOS, expand the title until the content scrolls. Accessibility text sizes keep
   * the title inline to avoid truncation. Defaults to `false`.
   */
  largeTitle?: boolean;
  /** A line under the title. Shown on iOS 26+ and Android. */
  subtitle?: string;
  /** Adds the platform's search field to the header, with this placeholder. */
  searchPlaceholder?: string;
  /** Called with the text on every change, and with `''` when the search is cancelled. */
  onSearchChange?: (text: string) => void;
}

export interface RefreshControlViewProps {
  /** Keep this `true` until the refresh is done. */
  refreshing: boolean;
  onRefresh: () => void;
  /** CSS color of the spinner. Defaults to the system's. */
  tintColor?: string;
}

export interface SwitchViewProps extends SharedViewProps {
  value: boolean;
  onValueChange?: (value: boolean) => void;
  disabled?: boolean;
  /** CSS color of the track while on. Defaults to the system's. */
  tintColor?: string;
  accessibilityLabel?: string;
}

export interface DatePickerViewProps extends SharedViewProps {
  value: Date;
  onValueChange?: (value: Date) => void;
  minimumDate?: Date;
  maximumDate?: Date;
  /** `compact` is a button that opens a calendar, `inline` is the calendar itself. Defaults to `compact`. */
  display?: 'compact' | 'inline';
  /** CSS color of the selected day. Defaults to the system's. */
  tintColor?: string;
  accessibilityLabel?: string;
}

export interface TextFieldViewProps extends SharedViewProps, RefAttributes<HanzioTextFieldView> {
  value: string;
  onChangeText?: (text: string) => void;
  /** The return key was pressed. Without it, return closes the keyboard. */
  onSubmit?: () => void;
  onFocus?: () => void;
  onBlur?: () => void;
  placeholder?: string;
  /** CSS color for the placeholder text. Defaults to the system placeholder color. */
  placeholderColor?: string;
  /** Hides the text, like a password. */
  secure?: boolean;
  keyboardType?: 'default' | 'email' | 'number' | 'decimal' | 'phone' | 'url';
  /** What the field asks for, so the system can fill it in, for example from a password manager. */
  contentType?:
    | 'username'
    | 'email'
    | 'password'
    | 'newPassword'
    | 'oneTimeCode'
    | 'name'
    | 'organization'
    | 'phone';
  /** Defaults to `sentences`. */
  autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
  autoCorrect?: boolean;
  returnKey?: 'default' | 'next' | 'go' | 'done' | 'send' | 'search';
  disabled?: boolean;
  /** Defaults to `17`. */
  fontSize?: number;
  /** CSS color. Defaults to the system's text color. */
  textColor?: string;
  /** Maximum number of characters allowed (`0` or omitted = unlimited). */
  maxLength?: number;
  /** iOS: controls when the native clear (`×`) button appears inside the field. */
  clearButtonMode?: 'never' | 'whileEditing' | 'unlessEditing' | 'always';
  accessibilityLabel?: string;
}

export interface TextAreaViewProps extends SharedViewProps, RefAttributes<HanzioTextAreaView> {
  value: string;
  onChangeText?: (text: string) => void;
  onFocus?: () => void;
  onBlur?: () => void;
  /** Fired with the measured content height in points (clamped to `minLines`..`maxLines`). */
  onContentHeightChange?: (height: number) => void;
  placeholder?: string;
  placeholderColor?: string;
  autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
  autoCorrect?: boolean;
  disabled?: boolean;
  /** Defaults to `17`. */
  fontSize?: number;
  /** CSS color. Defaults to the system's text color. */
  textColor?: string;
  /** Maximum number of characters allowed (`0` or omitted = unlimited). */
  maxLength?: number;
  /** Minimum visible lines (defaults to `3`). */
  minLines?: number;
  /** Maximum visible lines before scrolling (`0` or omitted = unlimited). */
  maxLines?: number;
  accessibilityLabel?: string;
}

export interface SliderViewProps extends SharedViewProps {
  value: number;
  minimumValue?: number;
  maximumValue?: number;
  /** Discrete step increment (`0` or omitted = continuous). */
  step?: number;
  disabled?: boolean;
  minimumTrackTintColor?: string;
  maximumTrackTintColor?: string;
  thumbTintColor?: string;
  accessibilityLabel?: string;
  onValueChange?: (value: number) => void;
  onSlidingComplete?: (value: number) => void;
}

export interface PopoverViewProps extends SharedViewProps {
  open: boolean;
  /** Preferred side of the anchor box where the popover appears (default `'any'`). */
  preferredEdge?: 'any' | 'top' | 'bottom' | 'left' | 'right';
  /** Optional CSS background color. Leave unset on iOS 26+ to preserve native Liquid Glass. */
  backgroundColor?: string;
  /** Preferred width in points (default `260`). */
  contentWidth?: number;
  /** Preferred height in points (default `180` on iOS, wrap-content on Android). */
  contentHeight?: number;
  onDismiss?: () => void;
  children?: ReactNode;
}

export interface SymbolIconViewProps extends SharedViewProps {
  name: string;
  size?: number;
  color?: string;
}

export interface SegmentedControlViewProps extends SharedViewProps {
  labels: string[];
  selectedIndex: number;
  apportionsSegmentWidthsByContent?: boolean;
  fontSize?: number;
  trackColor?: string;
  selectedColor?: string;
  textColor?: string;
  mutedColor?: string;
  appearance?: 'light' | 'dark';
  onSelectionChange?: (index: number) => void;
}

export interface ActivityIndicatorViewProps extends SharedViewProps {
  color?: string;
}

export interface BarChartViewProps extends SharedViewProps {
  /** Compact JSON payload `{ maxValue?: number, sections?: number, buckets: [{ segments: [{ value: number, color: string }] }] }`. */
  dataJson: string;
  /** Currently selected column index, or `-1` for none. */
  selectedIndex?: number;
  /** CSS color for horizontal gridlines. */
  gridColor?: string;
  /** CSS color for the dashed vertical selection rule. */
  ruleColor?: string;
  /** Fired when the user taps or drags across bars (`-1` when deselected). */
  onSelectIndex?: (index: number) => void;
}

export interface ShowToastOptions {
  /** Optional identifier used to deduplicate: if a toast with the same `id` is already visible, `showToast` is a no-op. */
  id?: string;
  title: string;
  description?: string;
  variant?: 'default' | 'success' | 'danger';
  /** Auto-dismiss delay in milliseconds (default `3600`). Pass `'persistent'` or `Infinity` to keep visible until dismissed. */
  durationMs?: number | 'persistent';
  /** Screen edge where the toast appears (default `'top'`). */
  placement?: 'top' | 'bottom';
  actionTitle?: string;
  onAction?: () => void;
  onDismiss?: () => void;
}

export interface SwipeActionsViewProps extends SharedViewProps {
  actions: SwipeActionInput[];
  actionsBackground?: string;
  labelColor?: string;
  resetKey?: string;
  onAction?: (id: string) => void;
  children?: ReactNode;
}

interface InternalMenuHostProps extends SharedViewProps {
  items: MenuItem[];
  menuTitle?: string;
  onSelect?: (id: string) => void;
  children?: ReactNode;
}

interface InternalMenuButtonHostProps extends SharedViewProps {
  items: MenuItem[];
  accessibilityTitle?: string;
  opensOnLongPress?: boolean;
  onSelect?: (id: string) => void;
  onPress?: () => void;
}

interface InternalHeaderButtonsHostProps extends SharedViewProps {
  viewController: ViewController | undefined;
  buttons: HeaderButton[];
  tintColor: string;
  onPress: (id: string) => void;
  onSelect: (id: string, itemId: string) => void;
}

interface InternalHeaderBarHostProps extends SharedViewProps, HeaderBarProps {
  viewController: ViewController | undefined;
}

interface InternalDatePickerHostProps extends SharedViewProps {
  value: number;
  minimumValue: number | undefined;
  maximumValue: number | undefined;
  display?: string;
  tintColor?: string;
  accessibilityLabel?: string;
  onValueChange: (value: number) => void;
}

interface InternalSwipeHostProps extends SharedViewProps {
  actions: SwipeAction[];
  actionsBackground?: string;
  labelColor?: string;
  resetKey?: string;
  onAction?: (id: string) => void;
  children?: ReactNode;
}

declare module 'nitro-ui-renderer' {
  interface ViewDefinitionMap {
    HanzioModalScreen: { view: HanzioModalScreen; props: ModalScreenProps };
    HanzioContextMenuView: { view: HanzioContextMenuView; props: InternalMenuHostProps };
    HanzioMenuButton: { view: HanzioMenuButton; props: InternalMenuButtonHostProps };
    HanzioHeaderButtons: { view: HanzioHeaderButtons; props: InternalHeaderButtonsHostProps };
    HanzioSymbolIconView: { view: HanzioSymbolIconView; props: SymbolIconViewProps };
    HanzioSegmentedControlView: { view: HanzioSegmentedControlView; props: SegmentedControlViewProps };
    HanzioActivityIndicatorView: { view: HanzioActivityIndicatorView; props: ActivityIndicatorViewProps };
    HanzioSwipeActionsView: { view: HanzioSwipeActionsView; props: InternalSwipeHostProps };
    HanzioHeaderBar: { view: HanzioHeaderBar; props: InternalHeaderBarHostProps };
    HanzioRefreshControlView: {
      view: HanzioRefreshControlView;
      props: RefreshControlViewProps & SharedViewProps;
    };
    HanzioSwitchView: { view: HanzioSwitchView; props: SwitchViewProps };
    HanzioDatePickerView: { view: HanzioDatePickerView; props: InternalDatePickerHostProps };
    HanzioTextFieldView: { view: HanzioTextFieldView; props: TextFieldViewProps };
    HanzioTextAreaView: { view: HanzioTextAreaView; props: TextAreaViewProps };
    HanzioSliderView: { view: HanzioSliderView; props: SliderViewProps };
    HanzioPopoverView: { view: HanzioPopoverView; props: PopoverViewProps };
    HanzioBarChartView: { view: HanzioBarChartView; props: BarChartViewProps };
  }
}

let cachedRenderer: typeof import('nitro-ui-renderer') | undefined;
let ModalScreenHost: ComponentType<ModalScreenProps> | null = null;
let ContextMenuHost: ComponentType<InternalMenuHostProps> | null = null;
let MenuButtonHost: ComponentType<InternalMenuButtonHostProps> | null = null;
let HeaderButtonsHost: ComponentType<InternalHeaderButtonsHostProps> | null = null;
let SymbolIconHost: ComponentType<SymbolIconViewProps> | null = null;
let SegmentedControlHost: ComponentType<SegmentedControlViewProps> | null = null;
let ActivityIndicatorHost: ComponentType<ActivityIndicatorViewProps> | null = null;
let SwipeActionsHost: ComponentType<InternalSwipeHostProps> | null = null;
let HeaderBarHost: ComponentType<InternalHeaderBarHostProps> | null = null;
let RefreshControlHost: ComponentType<RefreshControlViewProps & SharedViewProps> | null = null;
let SwitchHost: ComponentType<SwitchViewProps> | null = null;
let DatePickerHost: ComponentType<InternalDatePickerHostProps> | null = null;
let TextFieldHost: ComponentType<TextFieldViewProps> | null = null;
let TextAreaHost: ComponentType<TextAreaViewProps> | null = null;
let SliderHost: ComponentType<SliderViewProps> | null = null;
let PopoverHost: ComponentType<PopoverViewProps> | null = null;
let BarChartHost: ComponentType<BarChartViewProps> | null = null;
let cachedTools: HanzioUITools | null | undefined;

function getRenderer(): typeof import('nitro-ui-renderer') {
  if (!cachedRenderer) {
    cachedRenderer = require('nitro-ui-renderer') as typeof import('nitro-ui-renderer');
  }
  return cachedRenderer;
}

function getModalScreenHost(): ComponentType<ModalScreenProps> | null {
  if (ModalScreenHost) return ModalScreenHost;
  if (!isNitroRuntime()) return null;
  const { registerView, viewPropsSetters } = getRenderer();
  const { HanzioModalScreen: NativeModal } = require('#nitro/HanzioModalScreen') as {
    HanzioModalScreen: new () => HanzioModalScreen;
  };
  ModalScreenHost = registerView('HanzioModalScreen', () => new NativeModal(), {
    ...viewPropsSetters,
    presentation: (view, v) => {
      view.presentation = v ?? 'formSheet';
    },
    detents: (view, v) => {
      view.detents = v ?? [];
    },
    showGrabber: (view, v) => {
      view.showGrabber = v ?? true;
    },
    backgroundColor: (view, v) => {
      view.sheetBackgroundColor = v ?? '';
    },
    onDismiss: (view, cb) => {
      view.setOnDismiss(cb);
    },
  }) as unknown as ComponentType<ModalScreenProps>;
  return ModalScreenHost;
}

function getContextMenuHost(): ComponentType<InternalMenuHostProps> | null {
  if (ContextMenuHost) return ContextMenuHost;
  if (!isNitroRuntime()) return null;
  const { registerView, viewPropsSetters } = getRenderer();
  const { HanzioContextMenuView: NativeContextMenu } = require('#nitro/HanzioContextMenuView') as {
    HanzioContextMenuView: new () => HanzioContextMenuView;
  };
  ContextMenuHost = registerView('HanzioContextMenuView', () => new NativeContextMenu(), {
    ...viewPropsSetters,
    items: (view, v) => {
      view.items = v ?? [];
    },
    menuTitle: (view, v) => {
      view.menuTitle = v ?? '';
    },
    onSelect: (view, cb) => {
      view.setOnSelect(cb);
    },
  }) as unknown as ComponentType<InternalMenuHostProps>;
  return ContextMenuHost;
}

function getMenuButtonHost(): ComponentType<InternalMenuButtonHostProps> | null {
  if (MenuButtonHost) return MenuButtonHost;
  if (!isNitroRuntime()) return null;
  const { registerView, viewPropsSetters } = getRenderer();
  const { HanzioMenuButton: NativeMenuButton } = require('#nitro/HanzioMenuButton') as {
    HanzioMenuButton: new () => HanzioMenuButton;
  };
  MenuButtonHost = registerView('HanzioMenuButton', () => new NativeMenuButton(), {
    ...viewPropsSetters,
    items: (view, v) => {
      view.items = v ?? [];
    },
    accessibilityTitle: (view, v) => {
      view.accessibilityTitle = v ?? '';
    },
    opensOnLongPress: (view, v) => {
      view.opensOnLongPress = Boolean(v);
    },
    onSelect: (view, cb) => {
      view.setOnSelect(cb);
    },
    onPress: (view, cb) => {
      view.setOnPress(cb);
    },
  }) as unknown as ComponentType<InternalMenuButtonHostProps>;
  return MenuButtonHost;
}

function getHeaderButtonsHost(): ComponentType<InternalHeaderButtonsHostProps> | null {
  if (HeaderButtonsHost) return HeaderButtonsHost;
  if (!isNitroRuntime()) return null;
  const { registerView, viewPropsSetters } = getRenderer();
  const { HanzioHeaderButtons: NativeHeaderButtons } = require('#nitro/HanzioHeaderButtons') as {
    HanzioHeaderButtons: new () => HanzioHeaderButtons;
  };
  HeaderButtonsHost = registerView('HanzioHeaderButtons', () => new NativeHeaderButtons(), {
    ...viewPropsSetters,
    viewController: (view, v) => {
      view.viewController = v;
    },
    buttons: (view, v) => {
      view.buttons = v ?? [];
    },
    tintColor: (view, v) => {
      view.tintColor = v ?? '';
    },
    onPress: (view, cb) => {
      view.setOnPress(cb);
    },
    onSelect: (view, cb) => {
      view.setOnSelect(cb);
    },
  }) as unknown as ComponentType<InternalHeaderButtonsHostProps>;
  return HeaderButtonsHost;
}

function getSymbolIconHost(): ComponentType<SymbolIconViewProps> | null {
  if (SymbolIconHost) return SymbolIconHost;
  if (!isNitroRuntime()) return null;
  const { registerView, viewPropsSetters } = getRenderer();
  const { HanzioSymbolIconView: NativeSymbol } = require('#nitro/HanzioSymbolIconView') as {
    HanzioSymbolIconView: new () => HanzioSymbolIconView;
  };
  SymbolIconHost = registerView('HanzioSymbolIconView', () => new NativeSymbol(), {
    ...viewPropsSetters,
    name: (view, v) => {
      view.name = v ?? '';
    },
    size: (view, v) => {
      view.size = v ?? 20;
    },
    color: (view, v) => {
      view.color = v ?? '';
    },
  }) as unknown as ComponentType<SymbolIconViewProps>;
  return SymbolIconHost;
}

function getSegmentedControlHost(): ComponentType<SegmentedControlViewProps> | null {
  if (SegmentedControlHost) return SegmentedControlHost;
  if (!isNitroRuntime()) return null;
  const { registerView, viewPropsSetters } = getRenderer();
  const { HanzioSegmentedControlView: NativeSegmented } =
    require('#nitro/HanzioSegmentedControlView') as {
      HanzioSegmentedControlView: new () => HanzioSegmentedControlView;
    };
  SegmentedControlHost = registerView('HanzioSegmentedControlView', () => new NativeSegmented(), {
    ...viewPropsSetters,
    labels: (view, v) => {
      view.labels = v ?? [];
    },
    selectedIndex: (view, v) => {
      view.selectedIndex = v ?? -1;
    },
    apportionsSegmentWidthsByContent: (view, v) => {
      view.apportionsSegmentWidthsByContent = Boolean(v);
    },
    fontSize: (view, v) => {
      view.fontSize = v ?? 0;
    },
    trackColor: (view, v) => {
      view.trackColor = v ?? '';
    },
    selectedColor: (view, v) => {
      view.selectedColor = v ?? '';
    },
    textColor: (view, v) => {
      view.textColor = v ?? '';
    },
    mutedColor: (view, v) => {
      view.mutedColor = v ?? '';
    },
    appearance: (view, v) => {
      view.appearance = v ?? 'light';
    },
    onSelectionChange: (view, cb) => {
      view.setOnSelectionChange(cb);
    },
  }) as unknown as ComponentType<SegmentedControlViewProps>;
  return SegmentedControlHost;
}

function getActivityIndicatorHost(): ComponentType<ActivityIndicatorViewProps> | null {
  if (ActivityIndicatorHost) return ActivityIndicatorHost;
  if (!isNitroRuntime()) return null;
  const { registerView, viewPropsSetters } = getRenderer();
  const { HanzioActivityIndicatorView: NativeSpinner } =
    require('#nitro/HanzioActivityIndicatorView') as {
      HanzioActivityIndicatorView: new () => HanzioActivityIndicatorView;
    };
  ActivityIndicatorHost = registerView('HanzioActivityIndicatorView', () => new NativeSpinner(), {
    ...viewPropsSetters,
    color: (view, v) => {
      view.color = v ?? '';
    },
  }) as unknown as ComponentType<ActivityIndicatorViewProps>;
  return ActivityIndicatorHost;
}

function getSwipeActionsHost(): ComponentType<InternalSwipeHostProps> | null {
  if (SwipeActionsHost) return SwipeActionsHost;
  if (!isNitroRuntime()) return null;
  const { registerView, viewPropsSetters } = getRenderer();
  const { HanzioSwipeActionsView: NativeSwipe } = require('#nitro/HanzioSwipeActionsView') as {
    HanzioSwipeActionsView: new () => HanzioSwipeActionsView;
  };
  SwipeActionsHost = registerView('HanzioSwipeActionsView', () => new NativeSwipe(), {
    ...viewPropsSetters,
    actions: (view, v) => {
      view.actions = v ?? [];
    },
    actionsBackground: (view, v) => {
      view.actionsBackground = v ?? '';
    },
    labelColor: (view, v) => {
      view.labelColor = v ?? '';
    },
    resetKey: (view, v) => {
      view.resetKey = v ?? '';
    },
    onAction: (view, cb) => {
      view.setOnAction(cb);
    },
  }) as unknown as ComponentType<InternalSwipeHostProps>;
  return SwipeActionsHost;
}

function getHeaderBarHost(): ComponentType<InternalHeaderBarHostProps> | null {
  if (HeaderBarHost) return HeaderBarHost;
  if (!isNitroRuntime()) return null;
  const { registerView, viewPropsSetters } = getRenderer();
  const { HanzioHeaderBar: NativeHeaderBar } = require('#nitro/HanzioHeaderBar') as {
    HanzioHeaderBar: new () => HanzioHeaderBar;
  };
  HeaderBarHost = registerView('HanzioHeaderBar', () => new NativeHeaderBar(), {
    ...viewPropsSetters,
    viewController: (view, v) => {
      view.viewController = v;
    },
    largeTitle: (view, v) => {
      view.largeTitle = Boolean(v);
    },
    subtitle: (view, v) => {
      view.subtitle = v ?? '';
    },
    searchPlaceholder: (view, v) => {
      view.searchPlaceholder = v ?? '';
    },
    onSearchChange: (view, cb) => {
      view.setOnSearchChange(cb);
    },
  }) as unknown as ComponentType<InternalHeaderBarHostProps>;
  return HeaderBarHost;
}

function getRefreshControlHost(): ComponentType<RefreshControlViewProps & SharedViewProps> | null {
  if (RefreshControlHost) return RefreshControlHost;
  if (!isNitroRuntime()) return null;
  const { registerView, viewPropsSetters } = getRenderer();
  const { HanzioRefreshControlView: NativeRefreshControl } =
    require('#nitro/HanzioRefreshControlView') as {
      HanzioRefreshControlView: new () => HanzioRefreshControlView;
    };
  RefreshControlHost = registerView('HanzioRefreshControlView', () => new NativeRefreshControl(), {
    ...viewPropsSetters,
    refreshing: (view, v) => {
      view.refreshing = Boolean(v);
    },
    tintColor: (view, v) => {
      view.tintColor = v ?? '';
    },
    onRefresh: (view, cb) => {
      view.setOnRefresh(cb);
    },
  }) as unknown as ComponentType<RefreshControlViewProps & SharedViewProps>;
  return RefreshControlHost;
}

function getSwitchHost(): ComponentType<SwitchViewProps> | null {
  if (SwitchHost) return SwitchHost;
  if (!isNitroRuntime()) return null;
  const { registerView, viewPropsSetters } = getRenderer();
  const { HanzioSwitchView: NativeSwitch } = require('#nitro/HanzioSwitchView') as {
    HanzioSwitchView: new () => HanzioSwitchView;
  };
  SwitchHost = registerView('HanzioSwitchView', () => new NativeSwitch(), {
    ...viewPropsSetters,
    value: (view, v) => {
      view.value = Boolean(v);
    },
    disabled: (view, v) => {
      view.disabled = Boolean(v);
    },
    tintColor: (view, v) => {
      view.tintColor = v ?? '';
    },
    accessibilityLabel: (view, v) => {
      view.accessibilityTitle = v ?? '';
    },
    onValueChange: (view, cb) => {
      view.setOnValueChange(cb);
    },
  }) as unknown as ComponentType<SwitchViewProps>;
  return SwitchHost;
}

function getDatePickerHost(): ComponentType<InternalDatePickerHostProps> | null {
  if (DatePickerHost) return DatePickerHost;
  if (!isNitroRuntime()) return null;
  const { registerView, viewPropsSetters } = getRenderer();
  const { HanzioDatePickerView: NativeDatePicker } = require('#nitro/HanzioDatePickerView') as {
    HanzioDatePickerView: new () => HanzioDatePickerView;
  };
  DatePickerHost = registerView('HanzioDatePickerView', () => new NativeDatePicker(), {
    ...viewPropsSetters,
    minimumValue: (view, v) => {
      view.minimumValue = v;
    },
    maximumValue: (view, v) => {
      view.maximumValue = v;
    },
    value: (view, v) => {
      view.value = v ?? 0;
    },
    display: (view, v) => {
      view.display = v ?? 'compact';
    },
    tintColor: (view, v) => {
      view.tintColor = v ?? '';
    },
    accessibilityLabel: (view, v) => {
      view.accessibilityTitle = v ?? '';
    },
    onValueChange: (view, cb) => {
      view.setOnValueChange(cb);
    },
  }) as unknown as ComponentType<InternalDatePickerHostProps>;
  return DatePickerHost;
}

function getTextFieldHost(): ComponentType<TextFieldViewProps> | null {
  if (TextFieldHost) return TextFieldHost;
  if (!isNitroRuntime()) return null;
  const { registerView, viewPropsSetters } = getRenderer();
  const { HanzioTextFieldView: NativeTextField } = require('#nitro/HanzioTextFieldView') as {
    HanzioTextFieldView: new () => HanzioTextFieldView;
  };
  TextFieldHost = registerView('HanzioTextFieldView', () => new NativeTextField(), {
    ...viewPropsSetters,
    value: (view, v) => {
      view.value = v ?? '';
    },
    placeholder: (view, v) => {
      view.placeholder = v ?? '';
    },
    placeholderColor: (view, v) => {
      view.placeholderColor = v ?? '';
    },
    secure: (view, v) => {
      view.secure = Boolean(v);
    },
    keyboardType: (view, v) => {
      view.keyboardType = v ?? '';
    },
    contentType: (view, v) => {
      view.contentType = v ?? '';
    },
    autoCapitalize: (view, v) => {
      view.autoCapitalize = v ?? '';
    },
    autoCorrect: (view, v) => {
      view.autoCorrect = v ?? true;
    },
    returnKey: (view, v) => {
      view.returnKey = v ?? '';
    },
    disabled: (view, v) => {
      view.disabled = Boolean(v);
    },
    fontSize: (view, v) => {
      view.fontSize = v ?? 17;
    },
    textColor: (view, v) => {
      view.textColor = v ?? '';
    },
    maxLength: (view, v) => {
      view.maxLength = v !== undefined && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;
    },
    clearButtonMode: (view, v) => {
      view.clearButtonMode = v ?? '';
    },
    accessibilityLabel: (view, v) => {
      view.accessibilityTitle = v ?? '';
    },
    onChangeText: (view, cb) => {
      view.setOnChangeText(cb);
    },
    onSubmit: (view, cb) => {
      view.setOnSubmit(cb);
    },
    onFocus: (view, cb) => {
      view.setOnFocus(cb);
    },
    onBlur: (view, cb) => {
      view.setOnBlur(cb);
    },
  }) as unknown as ComponentType<TextFieldViewProps>;
  return TextFieldHost;
}

function getTextAreaHost(): ComponentType<TextAreaViewProps> | null {
  if (TextAreaHost) return TextAreaHost;
  if (!isNitroRuntime()) return null;
  const { registerView, viewPropsSetters } = getRenderer();
  const { HanzioTextAreaView: NativeTextArea } = require('#nitro/HanzioTextAreaView') as {
    HanzioTextAreaView: new () => HanzioTextAreaView;
  };
  TextAreaHost = registerView('HanzioTextAreaView', () => new NativeTextArea(), {
    ...viewPropsSetters,
    value: (view, v) => {
      view.value = v ?? '';
    },
    placeholder: (view, v) => {
      view.placeholder = v ?? '';
    },
    placeholderColor: (view, v) => {
      view.placeholderColor = v ?? '';
    },
    autoCapitalize: (view, v) => {
      view.autoCapitalize = v ?? '';
    },
    autoCorrect: (view, v) => {
      view.autoCorrect = v ?? true;
    },
    disabled: (view, v) => {
      view.disabled = Boolean(v);
    },
    fontSize: (view, v) => {
      view.fontSize = v ?? 17;
    },
    textColor: (view, v) => {
      view.textColor = v ?? '';
    },
    maxLength: (view, v) => {
      view.maxLength = v !== undefined && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;
    },
    minLines: (view, v) => {
      view.minLines = v !== undefined && Number.isFinite(v) && v >= 1 ? Math.floor(v) : 3;
    },
    maxLines: (view, v) => {
      view.maxLines = v !== undefined && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;
    },
    accessibilityLabel: (view, v) => {
      view.accessibilityTitle = v ?? '';
    },
    onChangeText: (view, cb) => {
      view.setOnChangeText(cb);
    },
    onFocus: (view, cb) => {
      view.setOnFocus(cb);
    },
    onBlur: (view, cb) => {
      view.setOnBlur(cb);
    },
    onContentHeightChange: (view, cb) => {
      view.setOnContentHeightChange(cb);
    },
  }) as unknown as ComponentType<TextAreaViewProps>;
  return TextAreaHost;
}

function getSliderHost(): ComponentType<SliderViewProps> | null {
  if (SliderHost) return SliderHost;
  if (!isNitroRuntime()) return null;
  const { registerView, viewPropsSetters } = getRenderer();
  const { HanzioSliderView: NativeSlider } = require('#nitro/HanzioSliderView') as {
    HanzioSliderView: new () => HanzioSliderView;
  };
  SliderHost = registerView('HanzioSliderView', () => new NativeSlider(), {
    ...viewPropsSetters,
    minimumValue: (view, v) => {
      view.minimumValue = v ?? 0;
    },
    maximumValue: (view, v) => {
      view.maximumValue = v ?? 1;
    },
    step: (view, v) => {
      view.step = v !== undefined && Number.isFinite(v) && v > 0 ? v : 0;
    },
    value: (view, v) => {
      view.value = v ?? 0;
    },
    disabled: (view, v) => {
      view.disabled = Boolean(v);
    },
    minimumTrackTintColor: (view, v) => {
      view.minimumTrackTintColor = v ?? '';
    },
    maximumTrackTintColor: (view, v) => {
      view.maximumTrackTintColor = v ?? '';
    },
    thumbTintColor: (view, v) => {
      view.thumbTintColor = v ?? '';
    },
    accessibilityLabel: (view, v) => {
      view.accessibilityTitle = v ?? '';
    },
    onValueChange: (view, cb) => {
      view.setOnValueChange(cb);
    },
    onSlidingComplete: (view, cb) => {
      view.setOnSlidingComplete(cb);
    },
  }) as unknown as ComponentType<SliderViewProps>;
  return SliderHost;
}

function getPopoverHost(): ComponentType<PopoverViewProps> | null {
  if (PopoverHost) return PopoverHost;
  if (!isNitroRuntime()) return null;
  const { registerView, viewPropsSetters } = getRenderer();
  const { HanzioPopoverView: NativePopover } = require('#nitro/HanzioPopoverView') as {
    HanzioPopoverView: new () => HanzioPopoverView;
  };
  PopoverHost = registerView('HanzioPopoverView', () => new NativePopover(), {
    ...viewPropsSetters,
    open: (view, v) => {
      view.open = Boolean(v);
    },
    preferredEdge: (view, v) => {
      view.preferredEdge = v ?? 'any';
    },
    backgroundColor: (view, v) => {
      view.popoverBackgroundColor = v ?? '';
    },
    contentWidth: (view, v) => {
      view.contentWidth = v !== undefined && Number.isFinite(v) && v > 0 ? v : 260;
    },
    contentHeight: (view, v) => {
      view.contentHeight = v !== undefined && Number.isFinite(v) && v > 0 ? v : 0;
    },
    onDismiss: (view, cb) => {
      view.setOnDismiss(cb);
    },
  }) as unknown as ComponentType<PopoverViewProps>;
  return PopoverHost;
}

function getBarChartHost(): ComponentType<BarChartViewProps> | null {
  if (BarChartHost) return BarChartHost;
  if (!isNitroRuntime()) return null;
  const { registerView, viewPropsSetters } = getRenderer();
  const { HanzioBarChartView: NativeBarChart } = require('#nitro/HanzioBarChartView') as {
    HanzioBarChartView: new () => HanzioBarChartView;
  };
  BarChartHost = registerView('HanzioBarChartView', () => new NativeBarChart(), {
    ...viewPropsSetters,
    dataJson: (view, v) => {
      view.dataJson = v ?? '';
    },
    selectedIndex: (view, v) => {
      view.selectedIndex = v ?? -1;
    },
    gridColor: (view, v) => {
      view.gridColor = v ?? '';
    },
    ruleColor: (view, v) => {
      view.ruleColor = v ?? '';
    },
    onSelectIndex: (view, cb) => {
      view.setOnSelectIndex(cb);
    },
  }) as unknown as ComponentType<BarChartViewProps>;
  return BarChartHost;
}

function getTools(): HanzioUITools | null {
  if (cachedTools !== undefined) return cachedTools;
  if (!isNitroRuntime()) {
    cachedTools = null;
    return null;
  }
  try {
    const mod = require('#nitro/HanzioUITools') as { HanzioUITools: new () => HanzioUITools };
    cachedTools = new mod.HanzioUITools();
    return cachedTools;
  } catch {
    cachedTools = null;
    return null;
  }
}

// MARK: - React Components & Utilities

export function ModalScreen(props: ModalScreenProps) {
  const Host = getModalScreenHost();
  if (!Host) return null;
  return <Host {...props} />;
}

export function ContextMenuView({ items, ...rest }: ContextMenuViewProps) {
  const Host = getContextMenuHost();
  if (!Host) return null;
  return <Host items={normalizeMenuItems(items)} {...rest} />;
}

export function MenuButton({ items, ...rest }: MenuButtonProps) {
  const Host = getMenuButtonHost();
  if (!Host) return null;
  return <Host items={normalizeMenuItems(items)} {...rest} />;
}

/**
 * Buttons in the native header of the screen this is rendered in, so it needs a stack from
 * `nitro-ui-navigation` with its header shown. Render it once per screen, anywhere inside it.
 *
 * On iOS 26+ the system draws the glass, and morphs it into the next screen's buttons.
 */
export function HeaderButtons({ buttons, tintColor = '' }: HeaderButtonsProps) {
  const Host = getHeaderButtonsHost();
  if (!Host) return null;

  const viewController = useContext(getRenderer().ViewControllerContext) ?? undefined;

  const latest = useRef(buttons);
  useLayoutEffect(() => {
    latest.current = buttons;
  });
  const callbacks = useMemo(() => {
    const find = (id: string) => latest.current.find((button) => button.id === id);
    return {
      onPress: (id: string) => find(id)?.onPress?.(),
      onSelect: (id: string, itemId: string) => find(id)?.onSelect?.(itemId),
    };
  }, []);

  // Callers build the array inline, so only touch the native header when its content changed.
  const normalized = normalizeHeaderButtons(buttons);
  const key = JSON.stringify(normalized);
  const stable = useMemo(() => normalized, [key]);

  return (
    <Host
      viewController={viewController}
      buttons={stable}
      tintColor={tintColor}
      onPress={callbacks.onPress}
      onSelect={callbacks.onSelect}
      layout={{ position: 'absolute', width: 0, height: 0 }}
    />
  );
}

/**
 * A large title, a subtitle and a search field in the native header of the screen this is rendered
 * in, so it needs a stack from `nitro-ui-navigation` with its header shown. Render it once per
 * screen, after the scroll view: UIKit only shrinks a large title for a scroll view that comes first.
 */
export function HeaderBar(props: HeaderBarProps) {
  const Host = getHeaderBarHost();
  if (!Host) return null;

  const viewController = useContext(getRenderer().ViewControllerContext) ?? undefined;

  return (
    <Host
      {...props}
      viewController={viewController}
      layout={{ position: 'absolute', width: 0, height: 0 }}
    />
  );
}

/**
 * iOS: pull to refresh for a `ScrollView`. Render it inside one. `List` has its own `refreshControl`,
 * and Android needs another way to refresh for now.
 */
export function RefreshControlView(props: RefreshControlViewProps) {
  const Host = getRefreshControlHost();
  if (!Host) return null;
  return (
    <Host {...props} layout={{ position: 'absolute', width: 0, height: 0 }} />
  );
}

/** The platform's on/off switch, at the trailing edge of its box. */
export function SwitchView({ layout, ...rest }: SwitchViewProps) {
  const Host = getSwitchHost();
  if (!Host) return null;
  return <Host {...rest} layout={{ width: 64, height: 32, ...layout }} />;
}

/** The platform's date picker. It picks a day and keeps the time of day of `value`. */
export function DatePickerView({
  value,
  minimumDate,
  maximumDate,
  onValueChange,
  layout,
  ...rest
}: DatePickerViewProps) {
  const Host = getDatePickerHost();
  if (!Host) return null;
  const size = rest.display === 'inline' ? { height: 340 } : { width: 160, height: 44 };
  return (
    <Host
      {...rest}
      value={value.getTime()}
      minimumValue={minimumDate?.getTime()}
      maximumValue={maximumDate?.getTime()}
      onValueChange={(next) => onValueChange?.(new Date(next))}
      layout={{ ...size, ...layout }}
    />
  );
}

/**
 * The platform's single-line text field, with its secure entry, keyboards and autofill. Draws no
 * border or background. Call `focus()` on its ref to move to it.
 */
export function TextFieldView({ layout, ...rest }: TextFieldViewProps) {
  const Host = getTextFieldHost();
  if (!Host) return null;
  return <Host {...rest} layout={{ height: 44, ...layout }} />;
}

/** Native multi-line text area. Draws no border or background. */
export function TextAreaView({ layout, ...rest }: TextAreaViewProps) {
  const Host = getTextAreaHost();
  if (!Host) return null;
  return <Host {...rest} layout={{ minHeight: 88, ...layout }} />;
}

/** Native continuous or stepped slider (`UISlider` on iOS, `SeekBar` on Android). */
export function SliderView({ layout, ...rest }: SliderViewProps) {
  const Host = getSliderHost();
  if (!Host) return null;
  return <Host {...rest} layout={{ height: 36, ...layout }} />;
}

/**
 * Anchored native popover (`UIPopoverPresentationController` on iOS, `PopupWindow` on Android).
 * Place it over or sized to the trigger view; its children render inside the floating popover.
 */
export function PopoverView(props: PopoverViewProps) {
  const Host = getPopoverHost();
  if (!Host) return null;
  return <Host {...props} />;
}

export function SymbolIconView(props: SymbolIconViewProps) {
  const Host = getSymbolIconHost();
  if (!Host) return null;
  return <Host {...props} />;
}

export function SegmentedControlView(props: SegmentedControlViewProps) {
  const Host = getSegmentedControlHost();
  if (!Host) return null;
  return <Host {...props} />;
}

export function ActivityIndicatorView(props: ActivityIndicatorViewProps) {
  const Host = getActivityIndicatorHost();
  if (!Host) return null;
  return <Host {...props} />;
}

export function SwipeActionsView({ actions, ...rest }: SwipeActionsViewProps) {
  const Host = getSwipeActionsHost();
  if (!Host) return null;
  return <Host actions={normalizeSwipeActions(actions)} {...rest} />;
}

export function BarChartView({ onSelectIndex, ...rest }: BarChartViewProps) {
  const Host = getBarChartHost();
  if (!Host) return null;
  const latest = useRef(onSelectIndex);
  useLayoutEffect(() => {
    latest.current = onSelectIndex;
  });
  const stableSelect = useMemo(() => (index: number) => latest.current?.(index), []);
  return <Host {...rest} onSelectIndex={stableSelect} />;
}

export function dismissKeyboard(): void {
  getTools()?.dismissKeyboard();
}

export function warmRenderResources(): void {
  getTools()?.warmRenderResources();
}

export function preloadSymbols(symbols: SymbolPreload[]): void {
  getTools()?.preloadSymbols(symbols);
}

export function isReduceMotionEnabled(): boolean {
  return getTools()?.isReduceMotionEnabled() ?? false;
}

/** Normalizes toast duration for native: `0` means persistent (no auto-dismiss). */
export function normalizeToastDuration(durationMs: ShowToastOptions['durationMs']): number {
  if (durationMs === 'persistent' || durationMs === Infinity) return 0;
  if (durationMs === undefined || !Number.isFinite(durationMs)) return 3600;
  if (durationMs <= 0) return 0;
  return Math.max(800, durationMs);
}

export function showToast(options: ShowToastOptions): void {
  getTools()?.showToast(
    options.title,
    options.description ?? '',
    options.variant ?? 'default',
    normalizeToastDuration(options.durationMs),
    options.actionTitle ?? '',
    options.id ?? '',
    options.placement ?? 'top',
    options.onAction,
    options.onDismiss,
  );
}

export function hideToast(): void {
  getTools()?.hideToast();
}

export interface PresentImageViewerOptions {
  urls: string[];
  selectedIndex?: number;
  title?: string;
  onDismiss?: () => void;
}

export function presentImageViewer(options: PresentImageViewerOptions): void {
  const tools = getTools();
  if (!tools) {
    options.onDismiss?.();
    return;
  }
  tools.presentImageViewer(
    options.urls,
    options.selectedIndex ?? 0,
    options.title ?? '',
    options.onDismiss,
  );
}

export {
  BlurDrawer,
  useBlurDrawer,
  type BlurDrawerProps,
  type BlurDrawerRef,
  type BlurDrawerSide,
  type BlurDrawerTint,
} from './BlurDrawer';
export type { HanzioBlurDrawer } from './HanzioUI.nitro';
