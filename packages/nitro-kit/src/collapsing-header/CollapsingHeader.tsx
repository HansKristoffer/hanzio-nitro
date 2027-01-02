import type { ScrollEvent, ViewProps } from '@nucss/nitro-ui';
import type { ViewRef } from 'nitro-ui-renderer';
import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';

import { cn, isNitroRuntimeAvailable } from '../runtime';
import { collapsingHeaderLayout } from './layout';

/** How far below its place the small title starts, in points. */
const TITLE_RISE = 20;

export interface CollapsingHeaderController {
  /** Give this to the `onScroll` of the `ScrollView` or `Sheet` around the header. */
  readonly onScroll: (event: ScrollEvent) => void;
  /** @internal */
  readonly listener: { current: ((scrollY: number) => void) | null };
}

/** Connects a `<CollapsingHeader>` to the scroll view it is in, without React renders per frame. */
export function useCollapsingHeader(): CollapsingHeaderController {
  const [controller] = useState(() => {
    const listener: CollapsingHeaderController['listener'] = { current: null };
    return {
      listener,
      onScroll: (event: ScrollEvent) => listener.current?.(event.contentOffset.y),
    };
  });
  return controller;
}

const HeadingContext = createContext<RefObject<ViewRef | null> | null>(null);

export interface CollapsingHeaderProps {
  controller: CollapsingHeaderController;
  /** Height at the top of the page, in points. */
  height: number;
  /** Fills the header, usually a photo. */
  media: ReactNode;
  /**
   * What stands on the picture once the heading of the page has scrolled under it, usually a small
   * title. The header shrinks to the height of this, so it can grow with the text size.
   */
  collapsedContent: ReactNode;
  /** Fills the space behind `collapsedContent`, usually a gradient. Fades in from the first scroll. */
  collapsedBackground?: ReactNode;
  /** Buttons that stay at the top of the header. */
  actions?: ReactNode;
  /** Let the collapsed content rise as it fades in (default `true`; set `false` for Reduce Motion). */
  animated?: boolean;
  /** Class applied to the header, such as its color while the picture loads. */
  className?: string;
  /** The page below the header. */
  children: ReactNode;
}

/**
 * A large picture that shrinks while the page scrolls and then stays on top, with a small title.
 * Use it as the only child of a `ScrollView` or `Sheet`, and wrap the title of the page in
 * `<CollapsingHeaderHeading>`. Scrolling only moves native views, so nothing renders or lays out.
 */
export function CollapsingHeader(props: CollapsingHeaderProps) {
  return isNitroRuntimeAvailable() ? <NativeCollapsingHeader {...props} /> : <>{props.children}</>;
}

/** The title in the page. The collapsed content takes over while this scrolls out of view. */
export function CollapsingHeaderHeading(props: ViewProps) {
  const heading = useContext(HeadingContext);
  if (!isNitroRuntimeAvailable()) return <>{props.children}</>;
  const { View } = require('@nucss/nitro-ui') as typeof import('@nucss/nitro-ui');
  return <View {...props} ref={heading} />;
}

function NativeCollapsingHeader({
  controller,
  height,
  media,
  collapsedContent,
  collapsedBackground,
  actions,
  animated = true,
  className,
  children,
}: CollapsingHeaderProps) {
  const { View } = require('@nucss/nitro-ui') as typeof import('@nucss/nitro-ui');
  const headerRef = useRef<ViewRef | null>(null);
  const mediaRef = useRef<ViewRef | null>(null);
  const collapsedRef = useRef<ViewRef | null>(null);
  const shadeRef = useRef<ViewRef | null>(null);
  const actionsRef = useRef<ViewRef | null>(null);
  const headingRef = useRef<ViewRef | null>(null);
  const pageRef = useRef<ViewRef | null>(null);

  // Set here and not as a prop, or a render would hide the title while it is showing.
  useLayoutEffect(() => {
    if (collapsedRef.current) collapsedRef.current.opacity = 0;
    if (shadeRef.current) shadeRef.current.opacity = 0;
  }, []);

  useLayoutEffect(() => {
    const { listener } = controller;
    let scale = 1;
    listener.current = (scrollY) => {
      const header = headerRef.current;
      const collapsed = collapsedRef.current;
      const shade = shadeRef.current;
      if (!header || !collapsed || !shade) return;
      const collapsedHeight = collapsed.getFrame().height;
      const to = collapsingHeaderLayout({
        scrollY,
        height,
        collapsedHeight,
        headingEnd: headingEnd(headingRef.current, pageRef.current, collapsedHeight),
      });
      header.setTranslation(0, to.header, 0);
      if (to.scale !== scale) {
        scale = to.scale;
        header.setScale(scale, scale, 1);
      }
      mediaRef.current?.setTranslation(0, to.media, 0);
      actionsRef.current?.setTranslation(0, to.actions, 0);
      shade.opacity = to.shade;
      collapsed.opacity = to.title;
      if (animated) collapsed.setTranslation(0, (1 - to.title) * TITLE_RISE, 0);
    };
    return () => {
      listener.current = null;
    };
  }, [controller, height, animated]);

  const fill = { position: 'absolute', top: 0, left: 0, right: 0 } as const;
  return (
    <View ref={pageRef} className="relative flex flex-col">
      <View className="shrink-0" layout={{ height }} />
      <HeadingContext.Provider value={headingRef}>{children}</HeadingContext.Provider>
      {/* Last, so that the page scrolls behind it. */}
      <View ref={headerRef} className={cn('overflow-hidden', className)} layout={{ ...fill, height }}>
        <View ref={mediaRef} layout={{ ...fill, height }}>
          {media}
        </View>
        <View
          aria-hidden
          isUserInteractionEnabled={false}
          layout={{ position: 'absolute', left: 0, right: 0, bottom: 0 }}
        >
          <View ref={shadeRef} layout={{ ...fill, bottom: 0 }}>
            {collapsedBackground}
          </View>
          {/* As in CSS, the absolutely positioned background would otherwise cover this. */}
          <View ref={collapsedRef} className="relative">
            {collapsedContent}
          </View>
        </View>
        {actions ? (
          <View ref={actionsRef} layout={fill}>
            {actions}
          </View>
        ) : null}
      </View>
    </View>
  );
}

/** The scroll offset at which the bottom of the heading reaches the bottom of the small header. */
function headingEnd(heading: ViewRef | null, page: ViewRef | null, collapsedHeight: number) {
  if (!heading || !page) return undefined;
  const { y, height } = heading.getFrameInWindow();
  return y + height - page.getFrameInWindow().y - collapsedHeight;
}
