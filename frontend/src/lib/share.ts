import type { Meta, Result } from "../speedtest";
import { bufferbloat, fmtMs, fmtPct, fmtSpeed, type Unit } from "./analysis";

export function download(name: string, text: string | Blob, type = "text/plain") {
  const blob = text instanceof Blob ? text : new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const num = (v: number | undefined, d = 2) => (v == null ? "" : v.toFixed(d));

export function toCSV(rows: Result[]) {
  const head = "time,mode,target,ping_ms,jitter_ms,loss_pct,download_mbps,upload_mbps,download_latency_ms,upload_latency_ms,bufferbloat";
  const lines = [...rows].reverse().map((r) =>
    [
      new Date(r.id).toISOString(), r.mode, r.target, num(r.ping), num(r.jitter), num(r.loss, 1),
      num(r.download), num(r.upload), num(r.dlLatency), num(r.ulLatency), bufferbloat(r)?.grade ?? "",
    ].join(",")
  );
  return [head, ...lines].join("\n");
}

export function summaryText(r: Partial<Result>, unit: Unit, meta?: Meta | null) {
  const parts = [
    r.download != null && `Download ${fmtSpeed(r.download, unit)}`,
    r.upload != null && `Upload ${fmtSpeed(r.upload, unit)}`,
    r.ping != null && `Ping ${fmtMs(r.ping)}`,
    r.jitter != null && `Jitter ${fmtMs(r.jitter, 1)}`,
    r.loss != null && `Loss ${fmtPct(r.loss)}`,
  ].filter(Boolean);
  const bb = bufferbloat(r);
  if (bb) parts.push(`Bufferbloat ${bb.grade}`);
  return `Test my Net: ${parts.join(" · ")}${meta?.isp ? ` (${meta.isp})` : ""}`;
}

/* A result travels in the URL hash, so nothing is stored on a server. */
type Packed = Partial<Pick<Result, "ping" | "jitter" | "loss" | "download" | "upload" | "dlLatency" | "ulLatency">> & { id: number };
const KEYS = ["ping", "jitter", "loss", "download", "upload", "dlLatency", "ulLatency"] as const;

export function shareLink(r: Result) {
  const p: Packed = { id: r.id };
  for (const k of KEYS) if (r[k] != null) p[k] = Math.round(r[k]! * 100) / 100;
  return `${location.origin}${location.pathname}#r=${btoa(JSON.stringify(p))}`;
}

export function readSharedResult(): Result | null {
  try {
    const m = location.hash.match(/^#r=(.+)$/);
    if (!m) return null;
    const p = JSON.parse(atob(m[1]));
    if (typeof p.id !== "number" || !isFinite(p.id)) return null;
    const r: Result = { id: p.id, at: new Date(p.id).toLocaleString(), target: "internet", mode: "full" };
    for (const k of KEYS) if (typeof p[k] === "number" && isFinite(p[k])) r[k] = p[k];
    return r;
  } catch {
    return null;
  }
}

/** Draws the result as a 1200x630 PNG card and saves it. */
export function saveImage(r: Result, unit: Unit, meta?: Meta | null) {
  const c = document.createElement("canvas");
  c.width = 1200;
  c.height = 630;
  const g = c.getContext("2d")!;
  const mono = '"Geist Mono", ui-monospace, monospace';
  const sans = 'Switzer, ui-sans-serif, system-ui, sans-serif';
  g.fillStyle = "#17130f";
  g.fillRect(0, 0, 1200, 630);
  g.fillStyle = "#e9e4dd";
  g.font = `500 44px ${sans}`;
  g.fillText("Test my Net", 64, 96);
  g.fillStyle = "#9a9288";
  g.font = `24px ${sans}`;
  g.fillText([new Date(r.id).toLocaleString(), meta?.isp].filter(Boolean).join("  ·  "), 64, 140);

  const big = (label: string, v: string, x: number, color: string) => {
    g.fillStyle = "#9a9288";
    g.font = `26px ${sans}`;
    g.fillText(label, x, 250);
    g.fillStyle = color;
    g.font = `84px ${mono}`;
    g.fillText(v, x, 340);
  };
  const speed = (v?: number) => (v == null ? "--" : unit === "mbps" ? v.toFixed(1) : (v / 8).toFixed(2));
  const u = unit === "mbps" ? "Mbps" : "MB/s";
  big(`Download (${u})`, speed(r.download), 64, "#f08a4b");
  big(`Upload (${u})`, speed(r.upload), 640, "#7fb0f2");

  const small: [string, string][] = [
    ["Ping", fmtMs(r.ping)],
    ["Jitter", fmtMs(r.jitter, 1)],
    ["Packet loss", fmtPct(r.loss)],
    ["Bufferbloat", bufferbloat(r)?.grade ?? "--"],
  ];
  small.forEach(([k, v], i) => {
    const x = 64 + i * 285;
    g.fillStyle = "#9a9288";
    g.font = `24px ${sans}`;
    g.fillText(k, x, 470);
    g.fillStyle = "#e9e4dd";
    g.font = `44px ${mono}`;
    g.fillText(v, x, 530);
  });
  c.toBlob((b) => b && download(`test-my-net-${r.id}.png`, b), "image/png");
}
