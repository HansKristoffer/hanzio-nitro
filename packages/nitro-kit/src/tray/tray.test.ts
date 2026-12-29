import { expect, mock, test } from 'bun:test';
import type { ViewRef } from 'nitro-ui-renderer';
import { Tray, useTray } from '../index';
import { navigate } from './Tray';
import { TrayMotion } from './motion';

mock.module('nitro-ui-renderer', () => ({ AnimationCurve: { EaseInOut: 1, EaseOut: 2 } }));

function fixture() {
  const panelFrame = { x: 10, y: 400, width: 300, height: 200 };
  const origin = { x: 30, y: 100, width: 60, height: 40 };
  const stopAnimation = mock((_withoutFinishing: boolean) => {});
  const animations = mock((_duration: number, _curve: number, apply: () => void) => ({
    startAnimation: apply,
    stopAnimation,
  }));
  const setScale = mock((_x: number, _y: number, _z: number) => {});
  const setTranslation = mock((_x: number, _y: number, _z: number) => {});
  const setHidden = mock((_hidden: boolean) => {});
  const motion = new TrayMotion();
  const didClose = mock(() => {});
  const props = {
    host: { getFrameInWindow: () => ({ x: 20, y: 50, width: 320, height: 620 }) } as ViewRef,
    panel: {
      getFrame: () => ({ ...panelFrame }),
      setScale,
      setTranslation,
      animate: animations,
      animateSpring: animations,
    } as unknown as ViewRef,
    trigger: { current: { getFrameInWindow: () => origin, setHidden } as unknown as ViewRef },
    backdrop: { opacity: 1 } as ViewRef,
    transition: 'morph' as const,
    animation: { response: 0.04, dampingFraction: 1 },
    animated: true,
    open: true,
    didClose,
  };
  return {
    props,
    motion,
    panelFrame,
    origin,
    setHidden,
    animations,
    stopAnimation,
    setTranslation,
    setScale,
    didClose,
  };
}

test('compound API imports without a native runtime', () => {
  expect(Tray.Content).toBeFunction();
  expect(useTray).toBeFunction();
});

test('returning to a previous view pops the stack', () => {
  const stack = navigate(['options'], 'details');
  expect(navigate(stack, 'details')).toBe(stack);
  expect(navigate(stack, 'options')).toEqual(['options']);
});

test('fold uses current window bounds after the closing render and restores the trigger', async () => {
  const { motion, props, setHidden, setTranslation, setScale, origin, didClose } = fixture();
  motion.update(props);
  expect(setScale.mock.calls[0]).toEqual([0.2, 0.2, 1]);
  expect(setTranslation.mock.calls[0]).toEqual([-120, -430, 0]);
  origin.width = 120;
  motion.update(props);
  expect(setHidden.mock.calls).toEqual([[true]]);
  motion.update({ ...props, open: false });
  origin.x = 50;
  const latestClose = mock(() => {});
  motion.update({ ...props, open: false, didClose: latestClose });
  await Bun.sleep(65);
  expect(setScale).toHaveBeenLastCalledWith(0.4, 0.2, 1);
  expect(setTranslation).toHaveBeenLastCalledWith(-70, -430, 0);
  expect(setHidden.mock.calls).toEqual([[true], [false]]);
  expect(didClose).not.toHaveBeenCalled();
  expect(latestClose).toHaveBeenCalledTimes(1);
});

test('stable layout leaves the spring running and a taller view grows from the bottom', () => {
  const { motion, props, panelFrame, animations, setTranslation, setScale } = fixture();
  motion.update(props);
  motion.update(props);
  expect(animations).toHaveBeenCalledTimes(1);
  panelFrame.height = 400;
  panelFrame.y = 200;
  motion.checkLayout();
  expect(setScale.mock.calls[2]).toEqual([1, 0.5, 1]);
  expect(setTranslation.mock.calls[2]).toEqual([0, 100, 0]);
  expect(animations).toHaveBeenCalledTimes(2);
});

test('reopening cancels deferred dismissal and unmount restores the trigger', async () => {
  const { motion, props, setHidden, didClose } = fixture();
  motion.update(props);
  motion.update({ ...props, open: false });
  motion.update(props);
  await Bun.sleep(50);
  expect(didClose).not.toHaveBeenCalled();
  expect(setHidden.mock.calls).toEqual([[true]]);
  motion.dispose();
  expect(setHidden).toHaveBeenLastCalledWith(false);
});

test('reduced motion closes synchronously and a fade never hides the trigger', () => {
  const { motion, props, setHidden, didClose, animations } = fixture();
  const fade = { ...props, transition: 'fade' as const, animated: false };
  motion.update(fade);
  motion.update({ ...fade, open: false });
  expect(animations).not.toHaveBeenCalled();
  expect(setHidden).not.toHaveBeenCalled();
  expect(didClose).toHaveBeenCalledTimes(1);
});

test('a replaced trigger is resolved on the next tick and a running fold can reverse', async () => {
  const { motion, props, setHidden, stopAnimation, didClose } = fixture();
  motion.update(props);
  motion.update({ ...props, open: false });
  const replacement = mock((_hidden: boolean) => {});
  props.trigger.current = { ...props.trigger.current, setHidden: replacement } as unknown as ViewRef;
  await Bun.sleep(1);
  expect(setHidden).toHaveBeenLastCalledWith(false);
  expect(replacement).toHaveBeenCalledWith(true);
  motion.update(props);
  expect(stopAnimation).toHaveBeenCalledTimes(3);
  await Bun.sleep(50);
  expect(didClose).not.toHaveBeenCalled();
  expect(replacement).toHaveBeenLastCalledWith(true);
  motion.dispose();
  expect(replacement).toHaveBeenLastCalledWith(false);
});
