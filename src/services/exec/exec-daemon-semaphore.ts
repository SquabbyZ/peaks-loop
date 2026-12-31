// src/services/exec/exec-daemon-semaphore.ts
//
// Weighted FIFO admission for the exec daemon. Concurrent `peaks exec` calls
// from subagents share one daemon, so the daemon enforces a global cap on
// concurrently running tasks: a run asks for as many slots as its effective
// `jobs`, waits in FIFO order until that many are free, and releases them when
// the run settles. Every request asks for at most the capacity, so the queue
// always drains (no deadlock).

type Waiter = {
  readonly slots: number;
  readonly resolve: (release: () => void) => void;
};

export type ExecDaemonSemaphore = {
  readonly acquire: (slots: number) => Promise<() => void>;
  readonly used: () => number;
  readonly waiting: () => number;
};

export function createExecDaemonSemaphore(capacity: number): ExecDaemonSemaphore {
  const limit = Math.max(1, capacity);
  const queue: Waiter[] = [];
  let inUse = 0;

  const releaseSlots = (slots: number): void => {
    inUse -= slots;
    grantNext();
  };

  const grantNext = (): void => {
    while (queue.length > 0) {
      const head = queue[0];
      if (head === undefined || inUse + head.slots > limit) return;
      queue.shift();
      inUse += head.slots;
      let released = false;
      head.resolve(() => {
        if (released) return;
        released = true;
        releaseSlots(head.slots);
      });
    }
  };

  return {
    acquire: (slots: number) =>
      new Promise<() => void>((resolve) => {
        const wanted = Math.max(1, Math.min(limit, slots));
        queue.push({ slots: wanted, resolve });
        grantNext();
      }),
    used: () => inUse,
    waiting: () => queue.length
  };
}
