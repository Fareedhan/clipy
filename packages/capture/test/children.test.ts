import { EventEmitter } from "node:events";
import type { ChildProcess } from "node:child_process";
import { afterEach, describe, expect, it, vi } from "vitest";
import { atExit, runningChildren, stopAllChildren, trackChild } from "../src/children.js";

type FakeChild = EventEmitter & {
  exitCode: number | null;
  signalCode: NodeJS.Signals | null;
  kill: ReturnType<typeof vi.fn>;
};

function makeChild(overrides: Partial<Pick<FakeChild, "exitCode" | "signalCode">> = {}): FakeChild {
  const child = new EventEmitter() as FakeChild;
  child.exitCode = overrides.exitCode ?? null;
  child.signalCode = overrides.signalCode ?? null;
  child.kill = vi.fn(() => true);
  return child;
}

describe("children", () => {
  const cancels: Array<() => void> = [];

  afterEach(() => {
    stopAllChildren();
    while (cancels.length > 0) cancels.pop()?.();
  });

  it("tracks running children and returns the child", () => {
    const child = makeChild();
    const tracked = trackChild(child as unknown as ChildProcess);

    expect(tracked).toBe(child);
    expect(runningChildren()).toBe(1);
  });

  it("ignores children that have already exited by exitCode or signalCode", () => {
    trackChild(makeChild({ exitCode: 0 }) as unknown as ChildProcess);
    trackChild(makeChild({ signalCode: "SIGTERM" }) as unknown as ChildProcess);

    expect(runningChildren()).toBe(0);
  });

  it("stops tracking a child when it emits exit or error", () => {
    const exited = makeChild();
    const errored = makeChild();
    trackChild(exited as unknown as ChildProcess);
    trackChild(errored as unknown as ChildProcess);
    expect(runningChildren()).toBe(2);

    exited.emit("exit", 0, null);
    expect(runningChildren()).toBe(1);

    errored.emit("error", new Error("spawn failed"));
    expect(runningChildren()).toBe(0);
  });

  it("counts only children that are still running", () => {
    const child = makeChild();
    trackChild(child as unknown as ChildProcess);
    expect(runningChildren()).toBe(1);

    child.exitCode = 1;
    expect(runningChildren()).toBe(0);
  });

  it("signals each live child with its configured signal and clears the list", () => {
    const first = makeChild();
    const second = makeChild();
    const alreadyGone = makeChild();

    trackChild(first as unknown as ChildProcess);
    trackChild(second as unknown as ChildProcess, "SIGKILL");
    trackChild(alreadyGone as unknown as ChildProcess);
    alreadyGone.exitCode = 0;

    stopAllChildren();

    expect(first.kill).toHaveBeenCalledTimes(1);
    expect(first.kill).toHaveBeenCalledWith("SIGTERM");
    expect(second.kill).toHaveBeenCalledTimes(1);
    expect(second.kill).toHaveBeenCalledWith("SIGKILL");
    expect(alreadyGone.kill).not.toHaveBeenCalled();
    expect(runningChildren()).toBe(0);
  });

  it("continues stopping other children if kill throws", () => {
    const failing = makeChild();
    failing.kill.mockImplementation(() => {
      throw new Error("ESRCH");
    });
    const healthy = makeChild();

    trackChild(failing as unknown as ChildProcess);
    trackChild(healthy as unknown as ChildProcess);

    expect(() => stopAllChildren()).not.toThrow();
    expect(healthy.kill).toHaveBeenCalledWith("SIGTERM");
    expect(runningChildren()).toBe(0);
  });

  it("runs registered atExit callbacks on process exit, skips cancelled ones, and isolates errors", async () => {
    vi.resetModules();
    const fresh = await import("../src/children.js");
    const before = new Set(process.listeners("exit"));
    const cancelled = vi.fn();
    const throwing = vi.fn(() => {
      throw new Error("cleanup boom");
    });
    const ran = vi.fn();
    const child = makeChild();

    const cancel = fresh.atExit(cancelled);
    cancels.push(fresh.atExit(throwing));
    cancels.push(fresh.atExit(ran));
    fresh.trackChild(child as unknown as ChildProcess);
    cancel();

    const added = process.listeners("exit").filter((fn) => !before.has(fn));
    expect(added).toHaveLength(1);

    try {
      expect(() => added[0]?.(0)).not.toThrow();
      expect(child.kill).toHaveBeenCalledWith("SIGTERM");
      expect(cancelled).not.toHaveBeenCalled();
      expect(throwing).toHaveBeenCalledTimes(1);
      expect(ran).toHaveBeenCalledTimes(1);
      expect(fresh.runningChildren()).toBe(0);
    } finally {
      process.off("exit", added[0]);
    }
  });
});
