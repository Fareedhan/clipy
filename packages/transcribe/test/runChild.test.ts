import { EventEmitter } from "node:events";
import type { ChildProcess } from "node:child_process";
import { describe, expect, it } from "vitest";
import type { ChunkPlan } from "../src/chunking.js";
import { runChild, type Job, type PieceAnswer } from "../src/local.js";

/** A stand-in for the forked worker: records what it was sent and whether it was killed. */
class FakeChild extends EventEmitter {
  sent: unknown[] = [];
  killed: NodeJS.Signals | number | undefined;
  send(message: unknown): boolean {
    this.sent.push(message);
    return true;
  }
  kill(signal?: NodeJS.Signals | number): boolean {
    this.killed = signal;
    return true;
  }
  asChild(): ChildProcess {
    return this as unknown as ChildProcess;
  }
}

const job: Job = { config: {}, engine: null, wav: { path: "/tmp/x.wav", dataOffset: 44, dataBytes: 0, sampleRate: 16000 } };

function piece(index: number): ChunkPlan {
  return { index, extractStartSec: index * 10, extractDurSec: 10, keepStartSec: index * 10, keepEndSec: index * 10 + 10, hardCut: false };
}

const result = (index: number) => ({ type: "result", index, text: `p${index}`, tokens: [], timestamps: [] });

function listenerCounts(child: FakeChild) {
  return {
    message: child.listenerCount("message"),
    exit: child.listenerCount("exit"),
  };
}

describe("runChild", () => {
  it("removes its child listeners when the run is cancelled", async () => {
    const child = new FakeChild();
    const controller = new AbortController();
    const run = runChild(job, [piece(0), piece(1)], controller.signal, () => {}, () => child.asChild());
    expect(listenerCounts(child)).toEqual({ message: 1, exit: 1 });

    controller.abort();
    await expect(run).rejects.toMatchObject({ name: "AbortError" });
    expect(child.killed).toBe("SIGKILL");
    expect(listenerCounts(child)).toEqual({ message: 0, exit: 0 });
  });

  it("does not report answers the child sends after the run was cancelled", async () => {
    const child = new FakeChild();
    const controller = new AbortController();
    const answers: Array<[number, PieceAnswer | null]> = [];
    const run = runChild(job, [piece(0), piece(1)], controller.signal, (i, a) => answers.push([i, a]), () => child.asChild());
    child.emit("message", result(0));
    controller.abort();
    await expect(run).rejects.toMatchObject({ name: "AbortError" });

    // Already queued on the IPC channel when the child was killed.
    child.emit("message", result(1));
    child.emit("exit", null, "SIGKILL");
    expect(answers.map(([i]) => i)).toEqual([0]);
  });

  it("keeps a listener for a late error, so it is not thrown as uncaught", async () => {
    const child = new FakeChild();
    const controller = new AbortController();
    const run = runChild(job, [piece(0)], controller.signal, () => {}, () => child.asChild());
    controller.abort();
    await expect(run).rejects.toMatchObject({ name: "AbortError" });
    expect(() => child.emit("error", new Error("kill EPERM"))).not.toThrow();
    expect(() => child.emit("error", new Error("channel closed"))).not.toThrow();
  });

  it("removes its listeners after a normal finish, signal included", async () => {
    const child = new FakeChild();
    const controller = new AbortController();
    const run = runChild(job, [piece(0), piece(1)], controller.signal, () => {}, () => child.asChild());
    child.emit("message", { type: "started", index: 0 });
    child.emit("message", result(0));
    child.emit("message", { type: "started", index: 1 });
    child.emit("exit", 1, null);
    await expect(run).resolves.toEqual({ remaining: [] });
    expect(listenerCounts(child)).toEqual({ message: 0, exit: 0 });

    // Aborting afterwards no longer touches this child.
    controller.abort();
    expect(child.killed).toBeUndefined();
  });

  it("returns the pieces the child did not reach when it dies mid-way", async () => {
    const child = new FakeChild();
    const answers: Array<[number, PieceAnswer | null]> = [];
    const run = runChild(job, [piece(0), piece(1), piece(2)], undefined, (i, a) => answers.push([i, a]), () => child.asChild());
    child.emit("message", { type: "started", index: 0 });
    child.emit("message", result(0));
    child.emit("message", { type: "started", index: 1 });
    child.emit("exit", null, "SIGSEGV");
    const { remaining } = await run;
    expect(remaining.map((p) => p.index)).toEqual([2]);
    expect(answers).toEqual([
      [0, { text: "p0", tokens: [], timestamps: [], lang: undefined }],
      [1, null],
    ]);
  });

  it("rejects without starting a child when the signal is already aborted", async () => {
    // The signal can fire between two runs (after one child exits, before the
    // retry starts); "abort" never fires again, so the retry must check first.
    const controller = new AbortController();
    controller.abort();
    let spawned = 0;
    await expect(
      runChild(job, [piece(0)], controller.signal, () => {}, () => {
        spawned++;
        return new FakeChild().asChild();
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(spawned).toBe(0);
  });
});
