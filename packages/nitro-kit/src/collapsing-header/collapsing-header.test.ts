import { expect, test } from 'bun:test';
import { collapsingHeaderOffsets } from './layout';

/** What is on screen of a 250 point header that shrinks to 110. */
const at = (scrollY: number) => {
  const { header, actions, media, collapsed } = collapsingHeaderOffsets(scrollY, 250, 110);
  const top = header - scrollY;
  return { bottom: top + 250, actions: top + actions, middle: top + media + 125, collapsed };
};

test('the header shrinks with the page, then stays with its buttons at the top', () => {
  expect(at(0)).toEqual({ bottom: 250, actions: 0, middle: 125, collapsed: false });
  expect(at(60)).toEqual({ bottom: 190, actions: 0, middle: 95, collapsed: false });
  expect(at(140)).toEqual({ bottom: 110, actions: 0, middle: 55, collapsed: true });
  expect(at(900)).toEqual({ bottom: 110, actions: 0, middle: 55, collapsed: true });
});

test('pulling the page down stretches the header from the top edge to the page', () => {
  const { header, scale } = collapsingHeaderOffsets(-50, 250, 110);
  const middle = 50 + header + 125;
  expect([middle - (250 * scale) / 2, middle + (250 * scale) / 2]).toEqual([0, 300]);
});

test('a header lower than its collapsed content just stays', () => {
  expect(collapsingHeaderOffsets(30, 100, 110)).toEqual({
    header: 30,
    scale: 1,
    media: 0,
    actions: 0,
    collapsed: true,
  });
});
