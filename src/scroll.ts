export const isNearBottom = (el: HTMLElement, threshold = 40) =>
  el.scrollHeight - el.scrollTop - el.clientHeight <= threshold;

/** 末尾を見ているときだけ新しい文に追従する。上へ戻したら追従をやめて onFollowChange(false) を呼ぶ */
export function createAutoScroller(el: HTMLElement, onFollowChange: (following: boolean) => void) {
  let following = true;
  el.addEventListener(
    'scroll',
    () => {
      const now = isNearBottom(el);
      if (now !== following) {
        following = now;
        onFollowChange(now);
      }
    },
    { passive: true },
  );
  return {
    update() {
      if (following) el.scrollTop = el.scrollHeight;
    },
    jump() {
      following = true;
      el.scrollTop = el.scrollHeight;
      onFollowChange(true);
    },
  };
}
