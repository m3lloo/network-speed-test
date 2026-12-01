import { useState } from "react";
import type { Phase, Result } from "../speedtest";
import { mean, toUnit, unitLabel, type Unit } from "../lib/analysis";

export type ChartView = "speed" | "latency" | "hourly";
export type Sample = { p: Phase; v: number };

const W = 600, H = 160, P = 10;

export function HistoryChart({ data, view, unit }: { data: Result[]; view: ChartView; unit: Unit }) {
  const [hover, setHover] = useState<number | null>(null);
  const pts = [...data].reverse(); // oldest first

  if (view === "hourly") return <Hourly data={pts} unit={unit} />;
  if (pts.length < 2) return <p className="empty">Run at least two tests to see the trend.</p>;

  const series =
    view === "speed"
      ? [
          { name: "Download", cls: "l-down", v: pts.map((r) => (r.download == null ? undefined : toUnit(r.download, unit))) },
          { name: "Upload", cls: "l-up", v: pts.map((r) => (r.upload == null ? undefined : toUnit(r.upload, unit))) },
        ]
      : [
          { name: "Ping", cls: "l-down", v: pts.map((r) => r.ping) },
          { name: "Jitter", cls: "l-up", v: pts.map((r) => r.jitter) },
        ];
  const suffix = view === "speed" ? unitLabel(unit) : "ms";
  const max = Math.max(...series.flatMap((s) => s.v.filter((x): x is number => x != null)), 1);
  const x = (i: number) => P + (i * (W - 2 * P)) / (pts.length - 1);
  const y = (v: number) => H - P - (v / max) * (H - 2 * P);
  const line = (v: (number | undefined)[]) =>
    v.flatMap((n, i) => (n == null ? [] : [`${x(i)},${y(n)}`])).join(" ");

  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const f = (e.clientX - box.left) / box.width;
    setHover(Math.max(0, Math.min(pts.length - 1, Math.round(((f * W - P) / (W - 2 * P)) * (pts.length - 1)))));
  };

  return (
    <>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="chart"
        role="img"
        aria-label={view === "speed" ? "Download and upload speed over time" : "Ping and jitter over time"}
        onMouseMove={onMove}
        onMouseLeave={() => setHover(null)}
      >
        {series.map((s) => (
          <polyline key={s.name} points={line(s.v)} className={s.cls} />
        ))}
        <text x={P} y={14} className="axis">{view === "speed" ? toUnit(max, unit).toFixed(0) : max.toFixed(0)} {suffix}</text>
        {hover != null && (
          <>
            <line x1={x(hover)} x2={x(hover)} y1={0} y2={H} className="cursor" />
            {series.map((s) => s.v[hover] != null && <circle key={s.name} cx={x(hover)} cy={y(s.v[hover]!)} r={4} className={s.cls.replace("l-", "dot-")} />)}
          </>
        )}
      </svg>
      <p className="tip" aria-live="off">
        {hover != null
          ? `${pts[hover].at} — ${series.map((s) => `${s.name} ${s.v[hover] != null ? s.v[hover]!.toFixed(1) : "--"} ${suffix}`).join(" · ")}`
          : "Hover the chart to read a run."}
      </p>
      <div className="legend">
        {series.map((s) => (
          <span key={s.name} className={s.cls.replace("l-", "")}>{s.name}</span>
        ))}
      </div>
    </>
  );
}

/** Average download by hour of day: shows when the line is slow (evening congestion, for example). */
function Hourly({ data, unit }: { data: Result[]; unit: Unit }) {
  const [hover, setHover] = useState<number | null>(null);
  const rows = data.filter((r) => r.download != null);
  if (rows.length < 2) return <p className="empty">Run a few tests at different times to see the time-of-day pattern.</p>;
  const bins = Array.from({ length: 24 }, (_, h) => {
    const xs = rows.filter((r) => new Date(r.id).getHours() === h).map((r) => r.download!);
    return { h, n: xs.length, avg: xs.length ? toUnit(mean(xs), unit) : 0 };
  });
  const max = Math.max(...bins.map((b) => b.avg), 1);
  const bw = (W - 2 * P) / 24;
  const b = hover != null ? bins[hover] : null;
  return (
    <>
      <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img" aria-label="Average download speed by hour of day" onMouseLeave={() => setHover(null)}>
        {bins.map((bin) => (
          <rect
            key={bin.h}
            x={P + bin.h * bw + 1}
            width={bw - 2}
            y={H - P - (bin.avg / max) * (H - 2 * P)}
            height={(bin.avg / max) * (H - 2 * P)}
            className={`bar ${hover === bin.h ? "on" : ""}`}
            onMouseEnter={() => setHover(bin.h)}
          />
        ))}
        <text x={P} y={14} className="axis">{max.toFixed(0)} {unitLabel(unit)}</text>
      </svg>
      <p className="tip">
        {b ? `${String(b.h).padStart(2, "0")}:00 — ${b.n ? `${b.avg.toFixed(1)} ${unitLabel(unit)} average over ${b.n} run${b.n > 1 ? "s" : ""}` : "no runs"}` : "Average download by hour of day. Hover a bar."}
      </p>
    </>
  );
}

export function Trace({ data }: { data: Sample[] }) {
  const TW = 640, TH = 120, CAP = 80;
  const max = Math.max(...data.map((d) => d.v), 1);
  const n = Math.max(data.length, CAP);
  const pts = (p: Phase) =>
    data
      .map((d, i) => (d.p === p ? `${(i / n) * TW},${TH - 4 - (d.v / max) * (TH - 12)}` : ""))
      .filter(Boolean)
      .join(" ");
  return (
    <svg viewBox={`0 0 ${TW} ${TH}`} preserveAspectRatio="none" className="trace" role="img" aria-label="Live throughput during this run">
      {[0.25, 0.5, 0.75].map((f) => (
        <line key={f} x1="0" x2={TW} y1={TH * f} y2={TH * f} className="grid" />
      ))}
      <polyline points={pts("download")} className="l-down" vectorEffect="non-scaling-stroke" />
      <polyline points={pts("upload")} className="l-up" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
