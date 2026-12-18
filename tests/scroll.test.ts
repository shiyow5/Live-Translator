import { describe, it, expect, vi } from 'vitest';
import { isNearBottom, createAutoScroller } from '../src/scroll';

function fakePane(scrollHeight: number, clientHeight: number, scrollTop: number) {
  const el = document.createElement('div');
  Object.defineProperty(el, 'scrollHeight', { get: () => scrollHeight, configurable: true });
  Object.defineProperty(el, 'clientHeight', { get: () => clientHeight, configurable: true });
  el.scrollTop = scrollTop;
  return el;
}

describe('isNearBottom', () => {
  it('末尾付近なら true、離れていれば false', () => {
    expect(isNearBottom(fakePane(1000, 300, 690))).toBe(true);
    expect(isNearBottom(fakePane(1000, 300, 100))).toBe(false);
  });
});

describe('createAutoScroller', () => {
  it('末尾にいるときは追従し、上に戻すと止まって通知する', () => {
    const el = fakePane(1000, 300, 700);
    const onFollow = vi.fn();
    const s = createAutoScroller(el, onFollow);
    s.update();
    expect(el.scrollTop).toBe(1000);
    el.scrollTop = 0;
    el.dispatchEvent(new Event('scroll'));
    expect(onFollow).toHaveBeenLastCalledWith(false);
    s.update();
    expect(el.scrollTop).toBe(0);
    s.jump();
    expect(el.scrollTop).toBe(1000);
    expect(onFollow).toHaveBeenLastCalledWith(true);
  });
});
