/**
 * Where the parts of a header go at one scroll offset. The header lies at the top of the scrolling
 * content, so it has to move down with the offset to stay in place.
 */
export function collapsingHeaderOffsets(scrollY: number, height: number, collapsedHeight: number) {
  const offset = Math.max(0, scrollY);
  /** How far the page is pulled past its top. */
  const pulled = Math.max(0, -scrollY);
  const room = Math.max(0, height - collapsedHeight);
  /** How much shorter the header is now. */
  const hidden = Math.min(offset, room);
  return {
    // Scaling grows it from its middle, so half of the pull brings its top back to the edge.
    header: offset - hidden - pulled / 2,
    /** Stretches into the gap above a page that is pulled down. */
    scale: 1 + pulled / height,
    /** Keeps the middle of the picture in view. */
    media: hidden / 2,
    actions: hidden,
    collapsed: offset >= room,
  };
}
