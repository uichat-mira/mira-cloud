import { Busy } from "../host/queue.js";

// Catalog probes and interactive work must not crowd out every other owner.
export function inferenceSlots() {
  const running = new Set<string>();
  return async function exclusive<T>(owner: string, run: () => Promise<T>) {
    if (running.size >= 2 || running.has(owner)) throw new Busy();
    running.add(owner);
    try {
      return await run();
    } finally {
      running.delete(owner);
    }
  };
}
