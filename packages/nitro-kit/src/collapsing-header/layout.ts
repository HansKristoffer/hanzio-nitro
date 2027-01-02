export interface CollapsingHeaderLayout {
  /** How far the page has scrolled. Negative while it is pulled past its top. */
  scrollY: number;
  height: number;
  collapsedHeight: number;
  /** The scroll offset at which the heading of the page is gone. Without one, when the header is small. */
  headingEnd?: number;
}

/** The small title takes over while the last of the heading leaves, over at most this many points. */
const HANDOVER = 64;

/** Starts and ends without a jolt. */
function ease(progress: number) {
  const t = Math.max(0, Math.min(1, progress));
  return t * t * (3 - 2 * t);
}

/**
 * Where the parts of a header go at one scroll offset. The header lies at the top of the scrolling
 * content, so it has to move down with the offset to stay in place. Everything follows the scroll
 * position and nothing the clock, so it moves with the finger in both directions.
 */
export function collapsingHeaderLayout({
  scrollY,
  height,
  collapsedHeight,
  headingEnd = 0,
}: CollapsingHeaderLayout) {
  const offset = Math.max(0, scrollY);
  /** How far the page is pulled past its top. */
  const pulled = Math.max(0, -scrollY);
  const room = Math.max(0, height - collapsedHeight);
  /** How much shorter the header is now. */
  const hidden = Math.min(offset, room);
  const end = Math.max(1, room, headingEnd);
  const handover = Math.min(HANDOVER, end);
  return {
    // Scaling grows it from its middle, so half of the pull brings its top back to the edge.
    header: offset - hidden - pulled / 2,
    /** Stretches into the gap above a page that is pulled down. */
    scale: 1 + pulled / height,
    /** Ends with the middle of the picture in view. */
    media: hidden - (room / 2) * ease(room ? hidden / room : 0),
    actions: hidden,
    /** Opacity of the background behind the small title. Deepens all the way. */
    shade: ease(offset / end),
    /** How far the small title has come in. */
    title: ease((offset - end + handover) / handover),
  };
}
