import { useEffect, useRef, useState } from "react";
import { measureDownload, measurePing, measureUpload, sleep, Phase, Result, Target } from "./speedtest";

const PHASE_LABEL: Record<Phase, string> = {
  idle: "Ready",
  ping: "Measuring latency",
  download: "Testing download",
  upload: "Testing upload",
};

type Sample = { p: Phase; v: number };

function Chart({ data }: { data: Result[] }) {
  const pts = [...data].reverse();
  if (pts.length < 2) return <p className="empty">Run at least two tests to see the trend.</p>;
  const W = 600, H = 160, P = 8;
  const max = Math.max(...pts.flatMap((r) => [r.download, r.upload]), 1);
  const line = (key: "download" | "upload") =>
    pts.map((r, i) => `${P + (i * (W - 2 * P)) / (pts.length - 1)},${H - P - (r[key] / max) * (H - 2 * P)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img" aria-label="Download and upload speed over time">
      <polyline points={line("download")} className="l-down" />
      <polyline points={line("upload")} className="l-up" />
      <text x={P} y={14} className="axis">{max.toFixed(0)} Mbps</text>
    </svg>
  );
}

function Trace({ data }: { data: Sample[] }) {
  const W = 640, H = 120, CAP = 80;
  const max = Math.max(...data.map((d) => d.v), 1);
  const n = Math.max(data.length, CAP);
  const pts = (p: Phase) =>
    data
      .map((d, i) => (d.p === p ? `${(i / n) * W},${H - 4 - (d.v / max) * (H - 12)}` : ""))
      .filter(Boolean)
      .join(" ");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="trace" role="img" aria-label="Live throughput during this run">
      {[0.25, 0.5, 0.75].map((f) => (
        <line key={f} x1="0" x2={W} y1={H * f} y2={H * f} className="grid" />
      ))}
      <polyline points={pts("download")} className="l-down" vectorEffect="non-scaling-stroke" />
      <polyline points={pts("upload")} className="l-up" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export default function App() {
  const [phase, setPhase] = useState<Phase>("idle");
  const [live, setLive] = useState(0);
  const [current, setCurrent] = useState<Partial<Result>>({});
  const [history, setHistory] = useState<Result[]>([]);
  const [running, setRunning] = useState(false);
  const [loop, setLoop] = useState(true);
  const [gap, setGap] = useState(5);
  const [maxRuns, setMaxRuns] = useState(0);
  const [runCount, setRunCount] = useState(0);
  const [wait, setWait] = useState(0);
  const [error, setError] = useState("");
  const [target, setTarget] = useState<Target>("internet");
  const [trace, setTrace] = useState<Sample[]>([]);

  const abortRef = useRef<AbortController | null>(null);
  const loopRef = useRef(loop);
  const gapRef = useRef(gap);
  const maxRef = useRef(maxRuns);
  const targetRef = useRef(target);
  useEffect(() => void (targetRef.current = target), [target]);
  useEffect(() => void (loopRef.current = loop), [loop]);
  useEffect(() => void (gapRef.current = gap), [gap]);
  useEffect(() => void (maxRef.current = maxRuns), [maxRuns]);
  useEffect(() => () => abortRef.current?.abort(), []);
  useEffect(() => {
    if (live > 0 && (phase === "download" || phase === "upload")) setTrace((t) => [...t, { p: phase, v: live }]);
  }, [live, phase]);

  async function runOnce(signal: AbortSignal): Promise<Result> {
    setCurrent({});
    setTrace([]);
    setPhase("ping");
    setLive(0);
    const { ping, jitter } = await measurePing(signal, targetRef.current);
    setCurrent({ ping, jitter });
    setPhase("download");
    const download = await measureDownload(signal, setLive, targetRef.current);
    setCurrent({ ping, jitter, download });
    setPhase("upload");
    const upload = await measureUpload(signal, setLive, targetRef.current);
    setCurrent({ ping, jitter, download, upload });
    return {
      id: Date.now(),
      at: new Date().toLocaleTimeString([], { hour12: false, timeZoneName: "short" }),
      ping,
      jitter,
      download,
      upload,
    };
  }

  async function start() {
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setRunning(true);
    setError("");
    setRunCount(0);
    let n = 0;
    try {
      do {
        const result = await runOnce(ctrl.signal);
        n++;
        setRunCount(n);
        setHistory((h) => [result, ...h].slice(0, 50));
        if (!loopRef.current || (maxRef.current > 0 && n >= maxRef.current)) break;
        setPhase("idle");
        for (let s = gapRef.current; s > 0; s--) {
          setWait(s);
          await sleep(1000, ctrl.signal);
        }
        setWait(0);
      } while (loopRef.current);
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError")) {
        setError(targetRef.current === "internet"
          ? "The test could not reach the internet test server. Check your connection."
          : "The test could not reach the server. Check that the Flask backend is running.");
      }
    } finally {
      setRunning(false);
      setPhase("idle");
      setWait(0);
      setLive(0);
    }
  }

  const stop = () => abortRef.current?.abort();
  const avg = (k: "download" | "upload") =>
    history.length ? history.reduce((s, r) => s + r[k], 0) / history.length : 0;

  const readout = phase === "ping" ? "…" : live.toFixed(1);
  const unit = phase === "ping" ? "" : "Mbps";

  return (
    <>
      <header className="bar">
        <div className="container bar-in">
          <h1>Test my Net</h1>
          <p>Measures the connection between this device and the server running this app.</p>
        </div>
      </header>

      <main className="container deck">
        <section className="well meter" aria-live="polite" aria-label="Live measurement">
          <div className="status">
            <span className={`state ${phase}`}>{wait > 0 ? `Next test in ${wait}s` : PHASE_LABEL[phase]}</span>
            {running && loop && runCount > 0 && (
              <span className="runno">
                Run {runCount + (phase === "idle" ? 0 : 1)}
                {maxRuns ? ` of ${maxRuns}` : ""}
              </span>
            )}
          </div>
          <div className={`readout ${phase}`}>
            <span className="num">{phase === "idle" ? "--" : readout}</span>
            <span className="unit">{unit}</span>
          </div>
          <div className="track"><div className={`bar-fill ${phase}`} /></div>
          <Trace data={trace} />

          <dl className="stats">
            <div><dt>Ping</dt><dd>{current.ping != null ? `${current.ping.toFixed(0)} ms` : "--"}</dd></div>
            <div><dt>Jitter</dt><dd>{current.jitter != null ? `${current.jitter.toFixed(1)} ms` : "--"}</dd></div>
            <div className="down"><dt>Download</dt><dd>{current.download != null ? `${current.download.toFixed(1)} Mbps` : "--"}</dd></div>
            <div className="up"><dt>Upload</dt><dd>{current.upload != null ? `${current.upload.toFixed(1)} Mbps` : "--"}</dd></div>
          </dl>
        </section>

        <section className="well controls" aria-label="Test controls">
          {error && <p className="error" role="alert">{error}</p>}
          {running ? (
            <button className="btn stop" onClick={stop}>Stop test</button>
          ) : (
            <button className="btn go" onClick={start}>{loop ? "Start loop test" : "Start test"}</button>
          )}
          <label className="field">
            <span>Measure</span>
            <select value={target} disabled={running} onChange={(e) => setTarget(e.target.value as Target)}>
              <option value="internet">My internet (Cloudflare)</option>
              <option value="server">This app’s server</option>
            </select>
          </label>
          <label className="switch">
            <input type="checkbox" checked={loop} onChange={(e) => setLoop(e.target.checked)} />
            Loop test
          </label>
          <label className={`field ${loop ? "" : "off"}`}>
            <span>Pause between runs</span>
            <span className="inp">
              <input type="number" min={0} max={3600} value={gap} disabled={!loop}
                onChange={(e) => setGap(Math.max(0, Number(e.target.value)))} /> s
            </span>
          </label>
          <label className={`field ${loop ? "" : "off"}`}>
            <span>Stop after</span>
            <span className="inp">
              <input type="number" min={0} max={999} value={maxRuns} disabled={!loop}
                onChange={(e) => setMaxRuns(Math.max(0, Number(e.target.value)))} /> runs
            </span>
            <small>0 = keep going</small>
          </label>
        </section>

        <section className="history" aria-label="History">
          <div className="head">
            <h2>History</h2>
            {history.length > 0 && (
              <div className="avgs">
                <span>Average</span>
                <b className="down">{avg("download").toFixed(1)}</b>
                <span>down</span>
                <b className="up">{avg("upload").toFixed(1)}</b>
                <span>up (Mbps)</span>
                <button className="link" onClick={() => setHistory([])}>Clear</button>
              </div>
            )}
          </div>
          <div className="hist-grid">
            <div className="well">
              <Chart data={history} />
              <div className="legend"><span className="down">Download</span><span className="up">Upload</span></div>
            </div>
            {history.length === 0 ? (
              <p className="empty">No results yet. Start a test to record one.</p>
            ) : (
              <div className="scroll">
                <table>
                  <thead><tr><th>Time</th><th>Ping</th><th>Jitter</th><th>Download</th><th>Upload</th></tr></thead>
                  <tbody>
                    {history.map((r) => (
                      <tr key={r.id}>
                        <td>{r.at}</td><td>{r.ping.toFixed(0)} ms</td><td>{r.jitter.toFixed(1)} ms</td>
                        <td>{r.download.toFixed(1)} Mbps</td><td>{r.upload.toFixed(1)} Mbps</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      </main>
    </>
  );
}
