import { describe, expect, spyOn, test } from 'bun:test';
import {
  ActivityIndicatorView,
  ContextMenuView,
  dismissKeyboard,
  HeaderButtons,
  MenuButton,
  ModalScreen,
  normalizeHeaderButtons,
  normalizeMenuItems,
  normalizeSwipeActions,
  preloadSymbols,
  presentImageViewer,
  SegmentedControlView,
  SwipeActionsView,
  SymbolIconView,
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
  });

  test('normalizes menu items and swipe actions with safe defaults', () => {
    expect(normalizeMenuItems([{ id: 'del', title: 'Delete', destructive: true }])).toEqual([
      {
        id: 'del',
        title: 'Delete',
        subtitle: '',
        systemImage: '',
        parent: '',
        group: '',
        destructive: true,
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
  });

  test('utility helpers no-op cleanly outside native host', () => {
    let dismissed = false;
    dismissKeyboard();
    preloadSymbols([{ name: 'flame.fill', size: 20, color: '#ff6600' }]);
    presentImageViewer({
      urls: ['https://example.com/a.jpg'],
      onDismiss: () => {
        dismissed = true;
      },
    });
    expect(dismissed).toBe(true);
  });
});
