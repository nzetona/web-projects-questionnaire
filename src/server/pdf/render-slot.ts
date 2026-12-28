export type Closable = {
  close(): Promise<void>;
  forceClose?(): void;
  /** Resolves only after the process is confirmed exited. kill() alone is not enough. */
  waitStopped?(): Promise<void>;
};

type Waiter = {
  resolve: () => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

export function createRenderSlot(limit: number, maxWaiting = 8) {
  let active = 0;
  const waiting: Waiter[] = [];

  function wake() {
    while (active < limit && waiting.length > 0) {
      const next = waiting.shift();
      if (!next) return;
      clearTimeout(next.timer);
      active += 1;
      next.resolve();
    }
  }

  return {
    async acquire(deadlineMs: number) {
      if (active < limit) {
        active += 1;
        return;
      }
      if (waiting.length >= maxWaiting) throw new Error("PDF render queue is full.");
      const remaining = deadlineMs - Date.now();
      if (remaining <= 0) throw new Error("PDF rendering timed out.");
      await new Promise<void>((resolve, reject) => {
        const waiter: Waiter = {
          resolve,
          reject,
          timer: setTimeout(() => {
            const index = waiting.indexOf(waiter);
            if (index >= 0) waiting.splice(index, 1);
            reject(new Error("PDF rendering timed out."));
          }, remaining),
        };
        waiting.push(waiter);
      });
    },
    release() {
      active = Math.max(0, active - 1);
      wake();
    },
    snapshot() {
      return { active, waiting: waiting.length };
    },
  };
}

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

async function raceDeadline<T>(promise: Promise<T>, remainingMs: number): Promise<T> {
  if (remainingMs <= 0) throw new Error("PDF rendering timed out.");
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("PDF rendering timed out.")), remainingMs);
  });
  // Swallow late timeout rejections after the other side wins the race.
  void timeout.catch(() => undefined);
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function cleanupFailure(cause: unknown) {
  const detail = cause instanceof Error ? cause.message : "unknown error";
  return new Error(`PDF browser exit was not confirmed: ${detail}`, { cause });
}

async function confirmStopped(resource: Closable, cleanupMs: number) {
  try {
    await raceDeadline(resource.close(), cleanupMs);
  } catch {
    try {
      resource.forceClose?.();
    } catch {
      // Cleanup errors must not become unhandled rejections.
    }
  }
  if (!resource.waitStopped) return;

  // forceClose / kill is not proof of exit. Keep capacity held until waitStopped
  // resolves. A rejection is a cleanup failure: do not treat it as stopped.
  const stopped = resource.waitStopped();
  const nudge = setInterval(() => {
    try {
      resource.forceClose?.();
    } catch {
      // Ignore repeated kill failures.
    }
  }, Math.max(1, cleanupMs));
  nudge.unref?.();
  try {
    await stopped;
  } catch (error) {
    throw cleanupFailure(error);
  } finally {
    clearInterval(nudge);
  }
}

/**
 * Stops a started browser, or waits out a failed startup with no process left.
 * Resolves only when it is safe to release the slot. Rejects if exit confirmation fails.
 */
async function stopAfterStart<Resource extends Closable>(
  startPromise: Promise<Resource>,
  getResource: () => Resource | undefined,
  cleanupMs: number,
) {
  const current = getResource();
  if (current) {
    await confirmStopped(current, cleanupMs);
    return;
  }
  let started: Resource;
  try {
    started = await startPromise;
  } catch {
    const late = getResource();
    if (!late) {
      // Startup failed before a browser existed; nothing remains to stop.
      return;
    }
    // Start produced a browser after cancellation; stop it before releasing.
    await confirmStopped(late, cleanupMs);
    return;
  }
  await confirmStopped(started, cleanupMs);
}

export async function runBounded<T, Resource extends Closable>(options: {
  slot: ReturnType<typeof createRenderSlot>;
  timeoutMs: number;
  cleanupMs?: number;
  start: () => Promise<Resource>;
  run: (resource: Resource) => Promise<T>;
  /** Called when cleanup cannot confirm exit; the slot stays reserved. */
  onCleanupError?: (error: Error) => void;
}): Promise<T> {
  const deadline = Date.now() + options.timeoutMs;
  const cleanupMs = options.cleanupMs ?? 2_000;
  await options.slot.acquire(deadline);

  let cancelled = false;
  let resource: Resource | undefined;
  const startPromise = options.start().then((started) => {
    resource = started;
    if (cancelled) throw new Error("PDF rendering timed out.");
    return started;
  });
  void startPromise.catch(() => undefined);

  let result: T | undefined;
  let failure: unknown;
  let succeeded = false;
  try {
    const owned = await raceDeadline(startPromise, deadline - Date.now());
    result = await raceDeadline(options.run(owned), deadline - Date.now());
    succeeded = true;
  } catch (error) {
    failure = error;
  }
  cancelled = true;

  // Await confirmed exit within a short deadline so browsers shut down and slots
  // release before returning in the normal case. If cleanup stalls, return after
  // the deadline while keeping capacity held until stopAfterStart settles.
  const cleanup = stopAfterStart(startPromise, () => resource, cleanupMs).then(
    () => {
      options.slot.release();
    },
    (error: unknown) => {
      const reported = error instanceof Error ? error : cleanupFailure(error);
      if (options.onCleanupError) options.onCleanupError(reported);
      else console.error(reported);
    },
  );
  try {
    await raceDeadline(cleanup, cleanupMs * 2);
  } catch {
    // Keep capacity held in the background until stopAfterStart settles.
  }

  if (succeeded) return result as T;
  throw failure;
}

/** Test helper: wait until a slot has no retained capacity. */
export async function waitForSlotIdle(slot: ReturnType<typeof createRenderSlot>, timeoutMs = 1_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (slot.snapshot().active === 0 && slot.snapshot().waiting === 0) return;
    await sleep(5);
  }
  throw new Error("Render slot stayed busy.");
}
