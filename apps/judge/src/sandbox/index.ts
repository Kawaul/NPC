import { DirectSandbox } from "./direct";
import { IsolateSandbox } from "./isolate";
import type { Sandbox } from "./types";

export type { ExecuteLimits, ExecuteOutcome, ExecuteResult, ExecuteSpec, Sandbox } from "./types";
export { makeResult } from "./types";
export { IsolateSandbox } from "./isolate";
export { DirectSandbox } from "./direct";
export { parseIsolateMeta } from "./meta";

export interface SandboxOptions {
  mode: "isolate" | "direct";
  isolateBin?: string;
  pythonBin?: string;
}

export function createSandbox(opts: SandboxOptions): Sandbox {
  if (opts.mode === "isolate") {
    return new IsolateSandbox({ bin: opts.isolateBin ?? "isolate" });
  }
  return new DirectSandbox({ pythonBin: opts.pythonBin });
}
