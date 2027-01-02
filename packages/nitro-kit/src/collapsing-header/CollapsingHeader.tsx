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
import { collapsingHeaderOffsets } from './layout';

type NativeAnimator = ReturnType<ViewRef['animate']>;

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
   * title on a gradient. The header shrinks to the height of this, so it can grow with the text size.
   */
  collapsedContent: ReactNode;
  /** Buttons that stay at the top of the header. */
  actions?: ReactNode;
  /** Slide and fade the collapsed content (default `true`; set `false` for Reduce Motion). */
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

/** The title in the page. The collapsed content takes over when this has scrolled out of view. */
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
  actions,
  animated = true,
  className,
  children,
}: CollapsingHeaderProps) {
  const { View } = require('@nucss/nitro-ui') as typeof import('@nucss/nitro-ui');
  const { AnimationCurve } = require('nitro-ui-renderer') as typeof import('nitro-ui-renderer');
  const headerRef = useRef<ViewRef | null>(null);
  const mediaRef = useRef<ViewRef | null>(null);
  const collapsedRef = useRef<ViewRef | null>(null);
  const actionsRef = useRef<ViewRef | null>(null);
  const headingRef = useRef<ViewRef | null>(null);
  const shown = useRef(false);
  const animator = useRef<NativeAnimator | null>(null);

  // Set here and not as a prop, or a render would hide the title while it is showing.
  useLayoutEffect(() => {
    if (collapsedRef.current) collapsedRef.current.opacity = 0;
    return () => animator.current?.stopAnimation(true);
  }, []);

  useLayoutEffect(() => {
    const { listener } = controller;
    let scale = 1;
    const show = (next: boolean) => {
      const view = collapsedRef.current;
      if (!view || next === shown.current) return;
      shown.current = next;
      animator.current?.stopAnimation(true);
      animator.current = null;
      const settle = () => {
        view.opacity = next ? 1 : 0;
      };
      if (!animated) return settle();
      animator.current = view.animate(next ? 0.2 : 0.14, AnimationCurve.EaseOut, settle);
      animator.current.startAnimation();
    };
    listener.current = (scrollY) => {
      const header = headerRef.current;
      const collapsedView = collapsedRef.current;
      if (!header || !collapsedView) return;
      const to = collapsingHeaderOffsets(scrollY, height, collapsedView.getFrame().height);
      header.setTranslation(0, to.header, 0);
      if (to.scale !== scale) {
        scale = to.scale;
        header.setScale(scale, scale, 1);
      }
      mediaRef.current?.setTranslation(0, to.media, 0);
      actionsRef.current?.setTranslation(0, to.actions, 0);
      show(to.collapsed && isUnder(headingRef.current, header));
    };
    return () => {
      listener.current = null;
    };
  }, [controller, height, animated, AnimationCurve]);

  const fill = { position: 'absolute', top: 0, left: 0, right: 0 } as const;
  return (
    <View className="relative flex flex-col">
      <View className="shrink-0" layout={{ height }} />
      <HeadingContext.Provider value={headingRef}>{children}</HeadingContext.Provider>
      {/* Last, so that the page scrolls behind it. */}
      <View ref={headerRef} className={cn('overflow-hidden', className)} layout={{ ...fill, height }}>
        <View ref={mediaRef} layout={{ ...fill, height }}>
          {media}
        </View>
        <View
          ref={collapsedRef}
          aria-hidden
          isUserInteractionEnabled={false}
          layout={{ position: 'absolute', left: 0, right: 0, bottom: 0 }}
        >
          {collapsedContent}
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

/** Without a heading, the picture being small is enough. */
function isUnder(heading: ViewRef | null, header: ViewRef) {
  if (!heading) return true;
  const { y, height } = heading.getFrameInWindow();
  const bar = header.getFrameInWindow();
  return y + height <= bar.y + bar.height;
}
