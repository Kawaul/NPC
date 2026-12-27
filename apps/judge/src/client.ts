import {
  judgeClaimResponseSchema,
  type JudgeJob,
  type JudgeResult,
  type JudgeRunJob,
  type JudgeRunResult,
} from "@npc/shared";

export interface ClaimedWork {
  job: JudgeJob | null;
  run: JudgeRunJob | null;
}

export class JudgeClient {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
  ) {}

  private async post<T>(
    pathname: string,
    body: unknown,
    opts: { parse?: (v: unknown) => T; timeoutMs?: number } = {},
  ): Promise<T> {
    const res = await fetch(`${this.baseUrl}${pathname}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${this.token}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 30_000),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`${pathname} -> HTTP ${res.status}: ${text.slice(0, 300)}`);
    }
    const data: unknown = await res.json();
    return opts.parse ? opts.parse(data) : (data as T);
  }

  async claim(workerId: string, leaseSeconds: number): Promise<ClaimedWork> {
    const data = await this.post("/api/judge/claim", { workerId, leaseSeconds }, {
      parse: (v) => judgeClaimResponseSchema.parse(v),
      // The server long-polls for up to 10s before answering "no job".
      timeoutMs: 40_000,
    });
    return { job: data.job, run: data.run };
  }

  async heartbeat(workerId: string, submissionId: number, leaseSeconds: number): Promise<void> {
    await this.post(
      "/api/judge/heartbeat",
      { workerId, submissionId, leaseSeconds },
      { timeoutMs: 10_000 },
    );
  }

  async heartbeatRun(workerId: string, runId: number, leaseSeconds: number): Promise<void> {
    await this.post(
      "/api/judge/heartbeat",
      { workerId, runId, leaseSeconds },
      { timeoutMs: 10_000 },
    );
  }

  async report(workerId: string, submissionId: number, result: JudgeResult): Promise<void> {
    await this.post(
      "/api/judge/report",
      { workerId, submissionId, result },
      { timeoutMs: 15_000 },
    );
  }

  async reportRun(workerId: string, runId: number, result: JudgeRunResult): Promise<void> {
    await this.post(
      "/api/judge/run/report",
      { workerId, runId, result },
      { timeoutMs: 15_000 },
    );
  }
}
