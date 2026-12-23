import { describe, expect, it } from "vitest";
import { parseIsolateMeta } from "./meta";

describe("parseIsolateMeta", () => {
  it("parses a successful run", () => {
    const meta = parseIsolateMeta("time:0.123\ntime-wall:0.150\ncg-mem:12345\nexitcode:0\n");
    expect(meta.timeSec).toBe(0.123);
    expect(meta.wallTimeSec).toBe(0.15);
    expect(meta.cgMemKb).toBe(12345);
    expect(meta.exitcode).toBe(0);
    expect(meta.status).toBeUndefined();
    expect(meta.message).toBeUndefined();
  });

  it("parses a timeout with a message containing colons", () => {
    const meta = parseIsolateMeta(
      "status:TO\nmessage:Time limit exceeded: 2.000 s\nkilled:1\ntime:2.001\n",
    );
    expect(meta.status).toBe("TO");
    expect(meta.message).toBe("Time limit exceeded: 2.000 s");
    expect(meta.killed).toBe(true);
  });

  it("parses signal and oom markers", () => {
    const meta = parseIsolateMeta("status:SG\nexitsig:9\ncg-oom-killed:\ncg-mem:262144\n");
    expect(meta.status).toBe("SG");
    expect(meta.exitsig).toBe(9);
    expect(meta.cgOomKilled).toBe(true);
    expect(meta.cgMemKb).toBe(262144);
  });

  it("handles empty and CRLF input", () => {
    expect(parseIsolateMeta("")).toEqual({});
    expect(parseIsolateMeta("status:RE\r\nexitcode:1\r\n").status).toBe("RE");
  });
});
