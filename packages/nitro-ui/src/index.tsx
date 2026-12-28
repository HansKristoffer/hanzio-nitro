import type { SharedViewProps } from 'nitro-ui-renderer';
import type { ViewController } from 'nitro-ui-renderer/hybrids';
import { useContext, useLayoutEffect, useMemo, useRef, type ComponentType, type ReactNode } from 'react';
import type {
  HanzioActivityIndicatorView,
  HanzioContextMenuView,
  HanzioHeaderButtons,
  HanzioMenuButton,
  HanzioModalScreen,
  HanzioSegmentedControlView,
  HanzioSwipeActionsView,
  HanzioSymbolIconView,
  HanzioUITools,
  HeaderButton,
  MenuItem,
  SwipeAction,
  SymbolPreload,
} from './HanzioUI.nitro';

export type {
  HanzioActivityIndicatorView,
  HanzioContextMenuView,
  HanzioHeaderButtons,
  HanzioMenuButton,
  HanzioModalScreen,
  HanzioSegmentedControlView,
  HanzioSwipeActionsView,
  HanzioSymbolIconView,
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
  group?: string;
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
  /** iOS: emphasizes the main action. */
  prominent?: boolean;
  disabled?: boolean;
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

export interface ModalScreenProps extends SharedViewProps {
  presentation?: 'formSheet' | 'pageSheet' | 'fullScreenModal';
  detents?: number[];
  showGrabber?: boolean;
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
  /** CSS color of the icons. Defaults to the header's own color. */
  tintColor?: string;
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
  }
}

let hostsInitialized = false;
let ModalScreenHost: ComponentType<ModalScreenProps> | null = null;
let ContextMenuHost: ComponentType<InternalMenuHostProps> | null = null;
let MenuButtonHost: ComponentType<InternalMenuButtonHostProps> | null = null;
let HeaderButtonsHost: ComponentType<InternalHeaderButtonsHostProps> | null = null;
let SymbolIconHost: ComponentType<SymbolIconViewProps> | null = null;
let SegmentedControlHost: ComponentType<SegmentedControlViewProps> | null = null;
let ActivityIndicatorHost: ComponentType<ActivityIndicatorViewProps> | null = null;
let SwipeActionsHost: ComponentType<InternalSwipeHostProps> | null = null;
let cachedTools: HanzioUITools | null | undefined;

function ensureHosts(): boolean {
  if (hostsInitialized) return ModalScreenHost !== null;
  hostsInitialized = true;
  if (!isNitroRuntime()) return false;

  const { registerView, viewPropsSetters } =
    require('nitro-ui-renderer') as typeof import('nitro-ui-renderer');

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
    onDismiss: (view, cb) => {
      view.setOnDismiss(cb);
    },
  }) as unknown as ComponentType<ModalScreenProps>;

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

  return true;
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
  if (!ensureHosts() || !ModalScreenHost) return null;
  return <ModalScreenHost {...props} />;
}

export function ContextMenuView({ items, ...rest }: ContextMenuViewProps) {
  if (!ensureHosts() || !ContextMenuHost) return null;
  return <ContextMenuHost items={normalizeMenuItems(items)} {...rest} />;
}

export function MenuButton({ items, ...rest }: MenuButtonProps) {
  if (!ensureHosts() || !MenuButtonHost) return null;
  return <MenuButtonHost items={normalizeMenuItems(items)} {...rest} />;
}

/**
 * Buttons in the native header of the screen this is rendered in, so it needs a stack from
 * `nitro-ui-navigation` with its header shown. Render it once per screen, anywhere inside it.
 *
 * On iOS 26+ the system draws the glass, and morphs it into the next screen's buttons.
 */
export function HeaderButtons({ buttons, tintColor = '' }: HeaderButtonsProps) {
  if (!ensureHosts() || !HeaderButtonsHost) return null;

  const { ViewControllerContext } =
    require('nitro-ui-renderer') as typeof import('nitro-ui-renderer');
  const viewController = useContext(ViewControllerContext) ?? undefined;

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
    <HeaderButtonsHost
      viewController={viewController}
      buttons={stable}
      tintColor={tintColor}
      onPress={callbacks.onPress}
      onSelect={callbacks.onSelect}
      layout={{ position: 'absolute', width: 0, height: 0 }}
    />
  );
}

export function SymbolIconView(props: SymbolIconViewProps) {
  if (!ensureHosts() || !SymbolIconHost) return null;
  return <SymbolIconHost {...props} />;
}

export function SegmentedControlView(props: SegmentedControlViewProps) {
  if (!ensureHosts() || !SegmentedControlHost) return null;
  return <SegmentedControlHost {...props} />;
}

export function ActivityIndicatorView(props: ActivityIndicatorViewProps) {
  if (!ensureHosts() || !ActivityIndicatorHost) return null;
  return <ActivityIndicatorHost {...props} />;
}

export function SwipeActionsView({ actions, ...rest }: SwipeActionsViewProps) {
  if (!ensureHosts() || !SwipeActionsHost) return null;
  return <SwipeActionsHost actions={normalizeSwipeActions(actions)} {...rest} />;
}

export function dismissKeyboard(): void {
  getTools()?.dismissKeyboard();
}

export function preloadSymbols(symbols: SymbolPreload[]): void {
  getTools()?.preloadSymbols(symbols);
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
