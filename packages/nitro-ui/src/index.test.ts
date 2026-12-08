import { describe, expect, test } from 'bun:test';
import {
  ActivityIndicatorView,
  ContextMenuView,
  dismissKeyboard,
  MenuButton,
  ModalScreen,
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
