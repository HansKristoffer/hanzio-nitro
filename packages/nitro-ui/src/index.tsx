import type { SharedViewProps } from 'nitro-ui-renderer';
import type { ComponentType, ReactNode } from 'react';
import type {
  HanzioActivityIndicatorView,
  HanzioContextMenuView,
  HanzioMenuButton,
  HanzioModalScreen,
  HanzioSegmentedControlView,
  HanzioSwipeActionsView,
  HanzioSymbolIconView,
  HanzioUITools,
  MenuItem,
  SwipeAction,
  SymbolPreload,
} from './HanzioUI.nitro';

export type {
  HanzioActivityIndicatorView,
  HanzioContextMenuView,
  HanzioMenuButton,
  HanzioModalScreen,
  HanzioSegmentedControlView,
  HanzioSwipeActionsView,
  HanzioSymbolIconView,
  HanzioUITools,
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
