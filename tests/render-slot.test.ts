import { describe, expect, it } from "vitest";
import { createRenderSlot, runBounded, waitForSlotIdle, type Closable } from "../src/server/pdf/render-slot";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((nextResolve, nextReject) => {
    resolve = nextResolve;
    reject = nextReject;
  });
  return { promise, resolve, reject };
}

describe("PDF render slot", () => {
  it("closes the browser after success, failure, and timeout, and bounds concurrency", async () => {
    const slot = createRenderSlot(1);
    let active = 0;
    let max = 0;
    const closed: string[] = [];

    async function work(name: string, fail: "none" | "error" | "timeout") {
      return runBounded({
        slot,
        timeoutMs: 40,
        cleanupMs: 20,
        start: async () => {
          active += 1;
          max = Math.max(max, active);
          return {
            async close() {
              active -= 1;
              closed.push(name);
            },
          };
        },
        run: async () => {
          if (fail === "timeout") await new Promise((resolve) => setTimeout(resolve, 80));
          if (fail === "error") throw new Error("renderer failed");
          return name;
        },
      });
    }

    const [ok, failed] = await Promise.allSettled([work("ok", "none"), work("error", "error")]);
    expect(ok.status).toBe("fulfilled");
    expect(failed.status).toBe("rejected");
    await expect(work("timeout", "timeout")).rejects.toThrow(/timed out/);
    await waitForSlotIdle(slot, 200);
    expect(max).toBe(1);
    expect(active).toBe(0);
    expect(closed.sort()).toEqual(["error", "ok", "timeout"]);
  });

  it("times out when startup never resolves and when close hangs", async () => {
    const slot = createRenderSlot(1);
    const neverStarts = deferred<Closable>();
    const beganStartup = Date.now();
    await expect(
      runBounded({
        slot,
        timeoutMs: 15,
        cleanupMs: 10,
        start: async () => neverStarts.promise,
        run: async () => "unused",
      }),
    ).rejects.toThrow(/timed out/);
    expect(Date.now() - beganStartup).toBeLessThan(60);
    // Capacity stays retained while startup is still unresolved.
    expect(slot.snapshot().active).toBe(1);
    neverStarts.reject(new Error("cancelled"));
    await waitForSlotIdle(slot, 200);

    const hangClose = deferred<void>();
    const hangStopped = deferred<void>();
    let forced = 0;
    const beganClose = Date.now();
    await expect(
      runBounded({
        slot,
        timeoutMs: 20,
        cleanupMs: 15,
        start: async () => ({
          async close() {
            return hangClose.promise;
          },
          forceClose() {
            forced += 1;
            hangClose.resolve();
          },
          waitStopped() {
            return hangStopped.promise;
          },
        }),
        run: async () => {
          await new Promise((resolve) => setTimeout(resolve, 50));
          return "late";
        },
      }),
    ).rejects.toThrow(/timed out/);
    expect(Date.now() - beganClose).toBeLessThan(150);
    for (let attempt = 0; attempt < 40 && forced === 0; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    // kill/forceClose alone is not proof of exit; capacity stays until waitStopped.
    expect(forced).toBeGreaterThanOrEqual(1);
    expect(slot.snapshot().active).toBe(1);
    hangStopped.resolve();
    await waitForSlotIdle(slot, 200);
  });

  it("times out while waiting for capacity and never launches afterward", async () => {
    const slot = createRenderSlot(1, 2);
    const hold = deferred<string>();
    const holder = runBounded({
      slot,
      timeoutMs: 100,
      cleanupMs: 10,
      start: async () => ({ async close() {} }),
      run: async () => hold.promise,
    });
    await new Promise((resolve) => setTimeout(resolve, 5));

    let launched = false;
    const waiting = runBounded({
      slot,
      timeoutMs: 20,
      cleanupMs: 10,
      start: async () => {
        launched = true;
        return { async close() {} };
      },
      run: async () => "queued",
    });
    await expect(waiting).rejects.toThrow(/timed out/);
    expect(launched).toBe(false);

    hold.resolve("done");
    await expect(holder).resolves.toBe("done");
    expect(slot.snapshot()).toEqual({ active: 0, waiting: 0 });
  });

  it("retains capacity until a late browser is confirmed stopped", async () => {
    const slot = createRenderSlot(1, 2);
    const startA = deferred<Closable>();
    const closeA = deferred<void>();
    const stoppedA = deferred<void>();
    let aStarted = false;
    let bStarted = false;
    let forced = 0;

    const pendingA = runBounded({
      slot,
      timeoutMs: 25,
      cleanupMs: 200,
      start: async () => startA.promise,
      run: async () => "a",
    });
    await expect(pendingA).rejects.toThrow(/timed out/);
    expect(slot.snapshot().active).toBe(1);

    let resolveB!: (value: string) => void;
    const pendingB = runBounded({
      slot,
      timeoutMs: 500,
      cleanupMs: 20,
      start: async () => {
        bStarted = true;
        return { async close() {} };
      },
      run: async () =>
        new Promise<string>((resolve) => {
          resolveB = resolve;
        }),
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(bStarted).toBe(false);

    startA.resolve({
      async close() {
        aStarted = true;
        return closeA.promise;
      },
      forceClose() {
        forced += 1;
      },
      waitStopped() {
        return stoppedA.promise;
      },
    });

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(aStarted).toBe(true);
    expect(bStarted).toBe(false);
    expect(slot.snapshot().active).toBe(1);

    closeA.resolve();
    await new Promise((resolve) => setTimeout(resolve, 20));
    // close/forceClose is not enough; wait until the process is confirmed stopped.
    expect(bStarted).toBe(false);
    expect(forced).toBe(0);

    stoppedA.resolve();
    for (let attempt = 0; attempt < 40 && !bStarted; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(bStarted).toBe(true);
    resolveB("b");
    await expect(pendingB).resolves.toBe("b");
    expect(slot.snapshot()).toEqual({ active: 0, waiting: 0 });
  });

  it("returns a successful render promptly while cleanup still holds the slot", async () => {
    const slot = createRenderSlot(1, 2);
    const hangClose = deferred<void>();
    const hangStopped = deferred<void>();
    let forced = 0;
    const began = Date.now();

    const pdf = await runBounded({
      slot,
      timeoutMs: 100,
      cleanupMs: 20,
      start: async () => ({
        async close() {
          return hangClose.promise;
        },
        forceClose() {
          forced += 1;
        },
        waitStopped() {
          return hangStopped.promise;
        },
      }),
      run: async () => "%PDF-success",
    });
    expect(pdf).toBe("%PDF-success");
    expect(Date.now() - began).toBeLessThan(80);
    expect(slot.snapshot().active).toBe(1);

    let launched = false;
    const blocked = runBounded({
      slot,
      timeoutMs: 40,
      cleanupMs: 10,
      start: async () => {
        launched = true;
        return { async close() {} };
      },
      run: async () => "second",
    });
    await expect(blocked).rejects.toThrow(/timed out/);
    expect(launched).toBe(false);
    expect(slot.snapshot().active).toBe(1);
    expect(forced).toBeGreaterThanOrEqual(1);

    hangClose.resolve();
    hangStopped.resolve();
    await waitForSlotIdle(slot, 200);
  });

  it("retains the slot and reports when exit confirmation rejects", async () => {
    const slot = createRenderSlot(1, 2);
    const hangClose = deferred<void>();
    const stop = deferred<void>();
    const cleanupErrors: Error[] = [];
    const began = Date.now();

    const pdf = await runBounded({
      slot,
      timeoutMs: 100,
      cleanupMs: 20,
      onCleanupError: (error) => {
        cleanupErrors.push(error);
      },
      start: async () => ({
        async close() {
          return hangClose.promise;
        },
        forceClose() {},
        waitStopped() {
          return stop.promise;
        },
      }),
      run: async () => "%PDF-ok",
    });
    expect(pdf).toBe("%PDF-ok");
    expect(Date.now() - began).toBeLessThan(80);

    // Let cleanup pass close() and attach waitStopped before rejecting.
    hangClose.resolve();
    await new Promise((resolve) => setTimeout(resolve, 5));
    stop.reject(new Error("process monitor failed"));
    for (let attempt = 0; attempt < 40 && cleanupErrors.length === 0; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(cleanupErrors).toHaveLength(1);
    expect(cleanupErrors[0]?.message).toMatch(/exit was not confirmed/);
    expect(slot.snapshot().active).toBe(1);

    let launched = false;
    const blocked = runBounded({
      slot,
      timeoutMs: 40,
      cleanupMs: 10,
      start: async () => {
        launched = true;
        return { async close() {} };
      },
      run: async () => "second",
    });
    await expect(blocked).rejects.toThrow(/timed out/);
    expect(launched).toBe(false);
    expect(slot.snapshot().active).toBe(1);
  });

  it("keeps the slot when exit is never confirmed after cleanup deadlines", async () => {
    const slot = createRenderSlot(1, 2);
    const hangClose = deferred<void>();
    const hangStopped = deferred<void>();
    let forced = 0;

    const pending = runBounded({
      slot,
      timeoutMs: 20,
      cleanupMs: 15,
      start: async () => ({
        async close() {
          return hangClose.promise;
        },
        forceClose() {
          forced += 1;
          // Deliberately does not resolve close or waitStopped.
        },
        waitStopped() {
          return hangStopped.promise;
        },
      }),
      run: async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
        return "zombie";
      },
    });
    await expect(pending).rejects.toThrow(/timed out/);
    expect(slot.snapshot().active).toBe(1);

    // Wait past every cleanup deadline (close + repeated forceClose nudges).
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(forced).toBeGreaterThanOrEqual(1);
    expect(slot.snapshot().active).toBe(1);

    let launched = false;
    const blocked = runBounded({
      slot,
      timeoutMs: 40,
      cleanupMs: 10,
      start: async () => {
        launched = true;
        return { async close() {} };
      },
      run: async () => "second",
    });
    await expect(blocked).rejects.toThrow(/timed out/);
    expect(launched).toBe(false);
    expect(slot.snapshot().active).toBe(1);

    hangClose.resolve();
    hangStopped.resolve();
    await waitForSlotIdle(slot, 200);
  });

  it("force-closes a browser that starts after cancellation", async () => {
    const slot = createRenderSlot(1, 1);
    const start = deferred<Closable>();
    let closed = false;

    const pending = runBounded({
      slot,
      timeoutMs: 20,
      cleanupMs: 10,
      start: async () => start.promise,
      run: async () => "unused",
    });
    await expect(pending).rejects.toThrow(/timed out/);
    expect(slot.snapshot().active).toBe(1);

    start.resolve({
      async close() {
        closed = true;
      },
      forceClose() {
        closed = true;
      },
    });
    await waitForSlotIdle(slot, 200);
    expect(closed).toBe(true);
    expect(slot.snapshot()).toEqual({ active: 0, waiting: 0 });
  });

  it("rejects when the render queue is full", async () => {
    const slot = createRenderSlot(1, 1);
    const hold = deferred<string>();
    const first = runBounded({
      slot,
      timeoutMs: 100,
      cleanupMs: 10,
      start: async () => ({ async close() {} }),
      run: async () => hold.promise,
    });
    await new Promise((resolve) => setTimeout(resolve, 5));
    const secondHold = deferred<string>();
    const second = runBounded({
      slot,
      timeoutMs: 100,
      cleanupMs: 10,
      start: async () => ({ async close() {} }),
      run: async () => secondHold.promise,
    });
    await new Promise((resolve) => setTimeout(resolve, 5));
    await expect(
      runBounded({
        slot,
        timeoutMs: 50,
        cleanupMs: 10,
        start: async () => ({ async close() {} }),
        run: async () => "third",
      }),
    ).rejects.toThrow(/queue is full/);

    hold.resolve("first");
    secondHold.resolve("second");
    await Promise.allSettled([first, second]);
  });

  it("awaits browser exit and releases the slot before returning", async () => {
    const slot = createRenderSlot(1, 1);
    let stopped = false;
    const result = await runBounded({
      slot,
      timeoutMs: 100,
      cleanupMs: 80,
      start: async () => ({
        async close() {
          await new Promise((resolve) => setTimeout(resolve, 20));
        },
        async waitStopped() {
          await new Promise((resolve) => setTimeout(resolve, 20));
          stopped = true;
        },
      }),
      run: async () => "%PDF-clean",
    });

    expect(result).toBe("%PDF-clean");
    expect(stopped).toBe(true);
    expect(slot.snapshot()).toEqual({ active: 0, waiting: 0 });
  });
});
