import { expect, test } from 'bun:test';
import { collapsingHeaderLayout } from './layout';

/** A 250 point header that shrinks to 110, on a page whose heading is gone after 300 points. */
const at = (scrollY: number) =>
  collapsingHeaderLayout({ scrollY, height: 250, collapsedHeight: 110, headingEnd: 300 });

/** What is on screen. */
const shown = (scrollY: number) => {
  const { header, actions, media } = at(scrollY);
  const top = header - scrollY;
  return { bottom: top + 250, actions: top + actions, middle: top + media + 125 };
};

const every = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i);

test('the header shrinks with the page, then stays with its buttons at the top', () => {
  expect(shown(0)).toEqual({ bottom: 250, actions: 0, middle: 125 });
  expect(shown(70)).toEqual({ bottom: 180, actions: 0, middle: 90 });
  expect(shown(140)).toEqual({ bottom: 110, actions: 0, middle: 55 });
  expect(shown(900)).toEqual({ bottom: 110, actions: 0, middle: 55 });
});

test('the picture always fills the header', () => {
  for (const y of every(0, 400)) expect(shown(y).middle + 125).toBeGreaterThanOrEqual(shown(y).bottom);
});

test('the shade deepens from the start, and the title comes in as the heading leaves', () => {
  expect([at(0).shade, at(0).title]).toEqual([0, 0]);
  expect(at(60).shade).toBeGreaterThan(0);
  expect(at(236).title).toBe(0);
  expect(at(268).title).toBe(0.5);
  expect([at(300).shade, at(300).title]).toEqual([1, 1]);
});

test('no point of scrolling makes anything jump', () => {
  for (const y of every(0, 400)) {
    const [now, next] = [at(y), at(y + 1)];
    expect(Math.abs(next.shade - now.shade)).toBeLessThan(0.01);
    expect(Math.abs(next.title - now.title)).toBeLessThan(0.03);
    expect(Math.abs(shown(y + 1).middle - shown(y).middle)).toBeLessThan(1);
  }
});

test('pulling the page down stretches the header from the top edge to the page', () => {
  const { header, scale, shade } = at(-50);
  const middle = 50 + header + 125;
  expect([middle - (250 * scale) / 2, middle + (250 * scale) / 2, shade]).toEqual([0, 300, 0]);
});

test('without a heading the title is there once the header is small', () => {
  const still = { height: 250, collapsedHeight: 110 };
  expect(collapsingHeaderLayout({ ...still, scrollY: 140 }).title).toBe(1);
  expect(collapsingHeaderLayout({ ...still, height: 100, scrollY: 30 })).toMatchObject({
    header: 30,
    media: 0,
  });
});
