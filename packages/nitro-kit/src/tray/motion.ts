import type { RefObject } from 'react';
import type { ViewRef } from 'nitro-ui-renderer';

type Frame = ReturnType<ViewRef['getFrame']>;
type Animator = ReturnType<ViewRef['animate']>;
export type TrayTransition = 'morph' | 'slide' | 'scale' | 'fade';
export type TrayAnimation =
  'default' | 'smooth' | 'snappy' | 'bouncy' | { response: number; dampingFraction: number };

type Spring = [duration: number, damping: number];

const presets = {
  default: [0.4, 0.9],
  smooth: [0.48, 1],
  snappy: [0.3, 0.88],
  bouncy: [0.5, 0.72],
} satisfies Record<string, Spring>;

export function spring(animation: TrayAnimation): Spring {
  if (typeof animation === 'string') return presets[animation];
  const { response, dampingFraction } = animation;
  return Number.isFinite(response) &&
    response > 0 &&
    Number.isFinite(dampingFraction) &&
    dampingFraction > 0
    ? [response, dampingFraction]
    : presets.default;
}

function valid(frame: Frame) {
  return (
    frame.width > 0 &&
    frame.height > 0 &&
    [frame.x, frame.y, frame.width, frame.height].every(Number.isFinite)
  );
}

export function transformTo(panel: Frame, target: Frame) {
  return {
    x: target.x - panel.x + (target.width - panel.width) / 2,
    y: target.y - panel.y + (target.height - panel.height) / 2,
    sx: target.width / panel.width,
    sy: target.height / panel.height,
  };
}

const identity = { x: 0, y: 0, sx: 1, sy: 1 };

function apply(panel: ViewRef, transform: typeof identity) {
  panel.setScale(transform.sx, transform.sy, 1);
  panel.setTranslation(transform.x, transform.y, 0);
}

interface Presentation {
  panel: ViewRef;
  backdrop: ViewRef;
  host: ViewRef;
  trigger: RefObject<ViewRef | null>;
  transition: TrayTransition;
  animation: TrayAnimation;
  animated: boolean;
  open: boolean;
  didClose: () => void;
}

/** One owner for native animations and the trigger handoff, including interrupted closes. */
export class TrayMotion {
  private hidden: ViewRef | null = null;
  private running: Animator[] = [];
  private timers: ReturnType<typeof setTimeout>[] = [];
  private last?: Frame;
  private latest?: Presentation;

  private hide(next: ViewRef | null) {
    if (this.hidden === next) return;
    this.hidden?.setHidden(false);
    this.hidden = next;
    next?.setHidden(true);
  }

  stop() {
    for (const timer of this.timers) clearTimeout(timer);
    for (const animator of this.running) animator.stopAnimation(true);
    this.timers = [];
    this.running = [];
  }

  dispose() {
    this.stop();
    this.hide(null);
    this.last = undefined;
    this.latest = undefined;
  }

  settle(panel: ViewRef, backdrop: ViewRef, animation: TrayAnimation, animated: boolean) {
    this.stop();
    const restore = () => {
      apply(panel, identity);
      panel.opacity = 1;
      backdrop.opacity = 1;
    };
    if (!animated) return restore();
    const [duration, damping] = spring(animation);
    const animator = panel.animateSpring(duration, damping, restore);
    this.running.push(animator);
    animator.startAnimation();
  }

  // NitroUI 0.7 has no layout listener. A descendant can resize without a Surface render.
  checkLayout() {
    const next = this.latest;
    if (!next?.open) return;
    const { panel, backdrop, trigger, transition, animation, animated } = next;
    this.hide(transition === 'morph' ? trigger.current : null);
    const previous = this.last;
    const local = panel.getFrame();
    if (
      !previous ||
      (previous.width === local.width &&
        previous.height === local.height &&
        previous.x === local.x &&
        previous.y === local.y)
    )
      return;
    this.last = local;
    if (!valid(previous) || !valid(local) || !animated) return;
    this.stop();
    apply(panel, transformTo(local, previous));
    this.settle(panel, backdrop, animation, true);
  }

  update(next: Presentation) {
    const { panel, backdrop, host, trigger, transition, animation, animated, open } = next;
    const prior = this.latest;
    this.latest = next;
    if (prior?.open === open) {
      if (open && prior.animated && !animated) this.settle(panel, backdrop, animation, false);
      return this.checkLayout();
    }
    const previous = this.last;
    const local = panel.getFrame();
    this.last = local;
    this.stop();
    const finish = () => {
      this.hide(null);
      this.latest?.didClose();
    };
    if (!animated || !valid(local)) {
      if (!open) return finish();
      this.hide(transition === 'morph' ? trigger.current : null);
      return this.settle(panel, backdrop, animation, false);
    }

    const run = () => {
      // Read after the closing commit. A selection can change both label and width.
      const parent = host.getFrameInWindow();
      const bounds = open ? local : panel.getFrame();
      const frame = { ...bounds, x: bounds.x + parent.x, y: bounds.y + parent.y };
      const source = transition === 'morph' ? trigger.current : null;
      const origin = source?.getFrameInWindow();
      const morph = origin && valid(origin) && valid(frame) ? origin : null;
      this.hide(morph ? source : null);
      const target = morph
        ? transformTo(frame, morph)
        : transition === 'fade'
          ? identity
          : transition === 'scale'
            ? { ...identity, sx: 0.88, sy: 0.88 }
            : { ...identity, y: parent.height - bounds.y };
      if (open) {
        if (!previous) {
          apply(panel, target);
          panel.opacity = morph ? 1 : 0;
          backdrop.opacity = 0;
        }
        this.settle(panel, backdrop, animation, true);
        return;
      }

      const { AnimationCurve } = require('nitro-ui-renderer') as typeof import('nitro-ui-renderer');
      const duration = spring(animation)[0] * 0.75;
      // A timed return gives a predictable handoff. Nitro springs have no completion callback.
      const delay = morph ? duration * 0.8 : 0;
      const fold = panel.animate(delay || duration, AnimationCurve.EaseInOut, () => {
        apply(panel, target);
        backdrop.opacity = 0;
      });
      const fade = panel.animate(duration - delay, AnimationCurve.EaseOut, () => {
        panel.opacity = 0;
      });
      this.running.push(fold, fade);
      fold.startAnimation();
      fade.startAnimation(delay);
      if (morph) this.timers.push(setTimeout(() => this.hide(null), delay * 1000));
      this.timers.push(setTimeout(finish, duration * 1000));
    };
    if (open) run();
    else this.timers.push(setTimeout(run, 0));
  }
}
