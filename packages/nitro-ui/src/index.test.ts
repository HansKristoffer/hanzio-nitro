import { describe, expect, spyOn, test } from 'bun:test';
import {
  ActivityIndicatorView,
  BarChartView,
  ContextMenuView,
  DatePickerView,
  dismissKeyboard,
  HeaderBar,
  HeaderButtons,
  hideToast,
  isReduceMotionEnabled,
  MenuButton,
  ModalScreen,
  normalizeHeaderButtons,
  normalizeMenuItems,
  normalizeSwipeActions,
  normalizeToastDuration,
  PopoverView,
  preloadSymbols,
  presentImageViewer,
  RefreshControlView,
  SegmentedControlView,
  showToast,
  SliderView,
  SwipeActionsView,
  SwitchView,
  SymbolIconView,
  TextAreaView,
  TextFieldView,
  warmRenderResources,
} from './index';

describe('@hanskristoffer/nitro-ui', () => {
  test('imports all native UI components cleanly outside Nitro runtime', () => {
    expect(typeof ModalScreen).toBe('function');
    expect(typeof ContextMenuView).toBe('function');
    expect(typeof MenuButton).toBe('function');
    expect(HeaderButtons({ buttons: [] })).toBeNull();
    expect(typeof SymbolIconView).toBe('function');
    expect(typeof SegmentedControlView).toBe('function');
    expect(typeof ActivityIndicatorView).toBe('function');
    expect(typeof SwipeActionsView).toBe('function');
    expect(HeaderBar({ largeTitle: true })).toBeNull();
    expect(RefreshControlView({ refreshing: false, onRefresh: () => {} })).toBeNull();
    expect(SwitchView({ value: true })).toBeNull();
    expect(DatePickerView({ value: new Date(0) })).toBeNull();
    expect(TextFieldView({ value: '' })).toBeNull();
    expect(TextAreaView({ value: '' })).toBeNull();
    expect(SliderView({ value: 0.5 })).toBeNull();
    expect(PopoverView({ open: false })).toBeNull();
    expect(BarChartView({ dataJson: '{}' })).toBeNull();
  });

  test('normalizes menu items and swipe actions with safe defaults', () => {
    expect(
      normalizeMenuItems([
        { id: 'del', title: 'Delete', destructive: true },
        { id: 'today', title: 'Go to current period', section: 'current' },
      ]),
    ).toEqual([
      {
        id: 'del',
        title: 'Delete',
        subtitle: '',
        systemImage: '',
        parent: '',
        group: '',
        section: '',
        destructive: true,
        disabled: false,
        on: false,
      },
      {
        id: 'today',
        title: 'Go to current period',
        subtitle: '',
        systemImage: '',
        parent: '',
        group: '',
        section: 'current',
        destructive: false,
        disabled: false,
        on: false,
      },
    ]);

    expect(normalizeSwipeActions([{ id: 'archive', title: 'Archive' }])).toEqual([
      {
        id: 'archive',
        title: 'Archive',
        accessibilityLabel: 'Archive',
        systemImage: '',
        fill: '#007aff',
        iconColor: '#ffffff',
      },
    ]);
  });

  test('header buttons keep their order and drop a repeated id', () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    const buttons = normalizeHeaderButtons([
      { id: 'back-home', title: 'Home', placement: 'left' },
      { id: 'more', title: 'More', separate: true, menu: [{ id: 'del', title: 'Delete' }] },
      { id: 'more', title: 'Again' },
    ]);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();

    expect(buttons.map((b) => [b.id, b.title, b.leading, b.separate])).toEqual([
      ['back-home', 'Home', true, false],
      ['more', 'More', false, true],
    ]);
    expect(buttons[1]?.menu.map((item) => item.id)).toEqual(['del']);
    expect(buttons[0]?.tintColor).toBe('');
    const [close] = normalizeHeaderButtons([{ id: 'x', title: 'Close', tintColor: '#111' }]);
    expect(close?.tintColor).toBe('#111');
  });

  test('utility helpers no-op cleanly outside native host', () => {
    let dismissed = false;
    dismissKeyboard();
    warmRenderResources();
    preloadSymbols([{ name: 'flame.fill', size: 20, color: '#ff6600' }]);
    showToast({ title: 'Saved', variant: 'success', id: 'save-1', placement: 'bottom', durationMs: 'persistent' });
    hideToast();
    expect(isReduceMotionEnabled()).toBe(false);
    expect(normalizeToastDuration(undefined)).toBe(3600);
    expect(normalizeToastDuration('persistent')).toBe(0);
    expect(normalizeToastDuration(Infinity)).toBe(0);
    expect(normalizeToastDuration(0)).toBe(0);
    expect(normalizeToastDuration(200)).toBe(800);
    expect(normalizeToastDuration(5000)).toBe(5000);
    presentImageViewer({
      urls: ['https://example.com/a.jpg'],
      onDismiss: () => {
        dismissed = true;
      },
    });
    expect(dismissed).toBe(true);
  });
});
