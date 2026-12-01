import type { Result } from "../speedtest";

export type Unit = "mbps" | "mbs";
export type Level = "good" | "fair" | "poor";
export type Grade = "A" | "B" | "C" | "D" | "F";

export const fmtSpeed = (v: number | undefined, unit: Unit = "mbps") =>
  v == null ? "--" : unit === "mbps" ? `${v.toFixed(1)} Mbps` : `${(v / 8).toFixed(2)} MB/s`;
export const unitLabel = (unit: Unit) => (unit === "mbps" ? "Mbps" : "MB/s");
export const toUnit = (v: number, unit: Unit) => (unit === "mbps" ? v : v / 8);
export const fmtMs = (v: number | undefined, d = 0) => (v != null ? `${v.toFixed(d)} ms` : "--");
export const fmtPct = (v: number | undefined) => (v != null ? `${v.toFixed(v > 0 && v < 10 ? 1 : 0)}%` : "--");

/** Bufferbloat: how much extra latency appears once the line is busy. */
export function bufferbloat(r: Partial<Result>): { grade: Grade; added: number } | null {
  const loaded = Math.max(r.dlLatency ?? 0, r.ulLatency ?? 0);
  if (!loaded || r.ping == null) return null;
  const added = Math.max(0, loaded - r.ping);
  const grade: Grade = added < 30 ? "A" : added < 60 ? "B" : added < 200 ? "C" : added < 400 ? "D" : "F";
  return { grade, added };
}

export interface Verdict {
  label: string;
  level: Level;
  note: string;
}

const rank = (g?: Grade) => (g ? "ABCDF".indexOf(g) : 0);

/** What the connection is good for, judged from the measured numbers. Needs a full run. */
export function verdicts(r: Partial<Result>): Verdict[] | null {
  if (r.download == null || r.upload == null || r.ping == null) return null;
  const d = r.download, u = r.upload, p = r.ping, j = r.jitter ?? 0, l = r.loss ?? 0;
  const bb = bufferbloat(r)?.grade;
  const pick = (good: boolean, fair: boolean): Level => (good ? "good" : fair ? "fair" : "poor");
  return [
    { label: "4K streaming", level: pick(d >= 40, d >= 25), note: "needs about 25 Mbps down" },
    { label: "HD streaming", level: pick(d >= 15, d >= 8), note: "needs about 8 Mbps down" },
    {
      label: "Video calls",
      level: pick(d >= 8 && u >= 5 && p < 100 && j < 30 && l < 2, d >= 3 && u >= 2 && p < 200 && l < 5),
      note: "needs steady upload and low jitter",
    },
    {
      label: "Online gaming",
      level: pick(p < 50 && j < 15 && l < 1 && rank(bb) <= 1, p < 100 && j < 30 && l < 3),
      note: "needs low ping, jitter and loss",
    },
    { label: "Large uploads", level: pick(u >= 25, u >= 8), note: "backups and cloud sync" },
  ];
}

export const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

export const values = (rows: Result[], key: "download" | "upload" | "ping" | "jitter" | "loss") =>
  rows.map((r) => r[key]).filter((v): v is number => v != null);

export const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
