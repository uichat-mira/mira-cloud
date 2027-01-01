// A single private API process owns both windows. Forwarded addresses are not
// authenticated here and must not partition the budget or grow its memory.
export function loginLimiter(now: () => number) {
  function window(limit: number) {
    const accepted: number[] = [];
    return () => {
      const time = now();
      while (accepted[0] !== undefined && accepted[0] <= time - 60_000) accepted.shift();
      const oldest = accepted[0];
      if (oldest !== undefined && accepted.length >= limit)
        return Math.ceil((oldest + 60_000 - time) / 1000);
      accepted.push(time);
      return 0;
    };
  }
  // Leave capacity for existing login and offline consent flows to finish.
  return { login: window(60), callback: window(120) };
}
