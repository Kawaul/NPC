export interface IsolateMeta {
  status?: string;
  exitcode?: number;
  exitsig?: number;
  killed?: boolean;
  timeSec?: number;
  wallTimeSec?: number;
  cgMemKb?: number;
  maxRssKb?: number;
  cgOomKilled?: boolean;
  message?: string;
}

/** Parse the meta-file written by `isolate --run --meta=...`. */
export function parseIsolateMeta(text: string): IsolateMeta {
  const meta: IsolateMeta = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const idx = line.indexOf(":");
    const key = idx === -1 ? line : line.slice(0, idx);
    const value = idx === -1 ? "" : line.slice(idx + 1);
    switch (key) {
      case "status":
        meta.status = value;
        break;
      case "exitcode":
        meta.exitcode = Number(value);
        break;
      case "exitsig":
        meta.exitsig = Number(value);
        break;
      case "killed":
        meta.killed = true;
        break;
      case "time":
        meta.timeSec = Number(value);
        break;
      case "time-wall":
        meta.wallTimeSec = Number(value);
        break;
      case "cg-mem":
        meta.cgMemKb = Number(value);
        break;
      case "max-rss":
        meta.maxRssKb = Number(value);
        break;
      case "cg-oom-killed":
        meta.cgOomKilled = true;
        break;
      case "message":
        meta.message = value;
        break;
      default:
        break;
    }
  }
  return meta;
}
