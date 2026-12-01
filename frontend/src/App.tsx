import { useEffect, useRef, useState } from "react";
import {
  fetchMeta, measureDownload, measurePing, measureUpload, sleep,
  type Meta, type Mode, type Phase, type Result, type Target,
} from "./speedtest";
import { HistoryChart, Trace, type ChartView, type Sample } from "./components/Charts";
import {
  bufferbloat, fmtMs, fmtPct, fmtSpeed, mean, median, toUnit, unitLabel, values, verdicts, type Unit,
} from "./lib/analysis";
import { download, readSharedResult, saveImage, shareLink, summaryText, toCSV } from "./lib/share";
import { useStored } from "./lib/storage";

const PHASE_LABEL: Record<Phase, string> = {
  idle: "Ready",
  ping: "Measuring latency",
  download: "Testing download",
  upload: "Testing upload",
};
const LEVEL_WORD = { good: "Good", fair: "Fair", poor: "Poor" } as const;

const isOneOf = (...opts: unknown[]) => (v: unknown) => opts.includes(v);
const isNum = (min: number, max: number) => (v: unknown) => typeof v === "number" && v >= min && v <= max;
const isHistory = (v: unknown) => Array.isArray(v) && v.every((r) => r && typeof r.id === "number");

const clock = (s: number) => (s >= 60 ? `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s` : `${s}s`);

function notify(body: string) {
  try {
    if ("Notification" in window && Notification.permission === "granted") new Notification("Test my Net", { body });
  } catch {
    /* some mobile browsers only allow notifications through a service worker */
  }
}

export default function App() {
  const [phase, setPhase] = useState<Phase>("idle");
  const [live, setLive] = useState(0);
  const [current, setCurrent] = useState<Partial<Result>>({});
  const [history, setHistory] = useStored<Result[]>("tmn.history", [], isHistory);
  const [running, setRunning] = useState(false);
  const [runCount, setRunCount] = useState(0);
  const [wait, setWait] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [meta, setMeta] = useState<Meta | null>(null);
  const [trace, setTrace] = useState<Sample[]>([]);
  const [shared, setShared] = useState<Result | null>(() => readSharedResult());

  // Settings, remembered between visits
  const [target, setTarget] = useStored<Target>("tmn.target", "internet", isOneOf("internet", "server"));
  const [mode, setMode] = useStored<Mode>("tmn.mode", "full", isOneOf("full", "download", "upload", "ping"));
  const [seconds, setSeconds] = useStored("tmn.seconds", 10, isNum(3, 60));
  const [streams, setStreams] = useStored("tmn.streams", 0, isNum(0, 32));
  const [loop, setLoop] = useStored("tmn.loop", false, isOneOf(true, false));
  const [gapVal, setGapVal] = useStored("tmn.gapVal", 5, isNum(0, 1440));
  const [gapUnit, setGapUnit] = useStored<"s" | "min">("tmn.gapUnit", "s", isOneOf("s", "min"));
  const [maxRuns, setMaxRuns] = useStored("tmn.maxRuns", 0, isNum(0, 999));
  const [alertOn, setAlertOn] = useStored("tmn.alertOn", false, isOneOf(true, false));
  const [alertBelow, setAlertBelow] = useStored("tmn.alertBelow", 25, isNum(1, 100000));
  const [unit, setUnit] = useStored<Unit>("tmn.unit", "mbps", isOneOf("mbps", "mbs"));
  const [chartView, setChartView] = useStored<ChartView>("tmn.chart", "speed", isOneOf("speed", "latency", "hourly"));
  const [theme, setTheme] = useStored<"dark" | "light">(
    "tmn.theme",
    window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark",
    isOneOf("dark", "light")
  );

  const abortRef = useRef<AbortController | null>(null);
  const gapSec = gapVal * (gapUnit === "min" ? 60 : 1);
  // The async test loop reads settings through this ref so changes apply to the next run.
  const cfgRef = useRef({ target, mode, seconds, streams, loop, gapSec, maxRuns, alertOn, alertBelow, unit });
  cfgRef.current = { target, mode, seconds, streams, loop, gapSec, maxRuns, alertOn, alertBelow, unit };

  useEffect(() => void (document.documentElement.dataset.theme = theme), [theme]);
  useEffect(() => () => abortRef.current?.abort(), []);
  useEffect(() => {
    if (live > 0 && (phase === "download" || phase === "upload")) setTrace((t) => [...t, { p: phase, v: live }]);
  }, [live, phase]);
  useEffect(() => {
    let alive = true;
    setMeta(null);
    if (target === "internet") fetchMeta().then((m) => alive && setMeta(m));
    return () => {
      alive = false;
    };
  }, [target]);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(""), 4000);
    return () => clearTimeout(t);
  }, [notice]);

  async function runOnce(signal: AbortSignal): Promise<Result> {
    const { target: t, mode: m, seconds: secs, streams: n } = cfgRef.current;
    const opts = { seconds: secs, streams: n };
    const r: Result = {
      id: Date.now(),
      at: new Date().toLocaleTimeString([], { hour12: false, timeZoneName: "short" }),
      target: t,
      mode: m,
    };
    setCurrent({});
    setTrace([]);
    setLive(0);
    if (m === "full" || m === "ping") {
      setPhase("ping");
      Object.assign(r, await measurePing(signal, t));
      setCurrent({ ...r });
    }
    if (m === "full" || m === "download") {
      setPhase("download");
      const d = await measureDownload(signal, setLive, t, opts);
      r.download = d.speed;
      r.dlLatency = d.latency || undefined;
      setCurrent({ ...r });
    }
    if (m === "full" || m === "upload") {
      setPhase("upload");
      const u = await measureUpload(signal, setLive, t, opts);
      r.upload = u.speed;
      r.ulLatency = u.latency || undefined;
    }
    setCurrent(r);
    return r;
  }

  async function start() {
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setRunning(true);
    setError("");
    setShared(null);
    setRunCount(0);
    let n = 0;
    try {
      do {
        const result = await runOnce(ctrl.signal);
        n++;
        setRunCount(n);
        setHistory((h) => [result, ...h].slice(0, 200));
        const c = cfgRef.current;
        if (c.alertOn && result.download != null && result.download < c.alertBelow) {
          const msg = `Download dropped to ${fmtSpeed(result.download, c.unit)} (alert below ${fmtSpeed(c.alertBelow, c.unit)}).`;
          notify(msg);
          setNotice(msg);
        }
        if (!c.loop || (c.maxRuns > 0 && n >= c.maxRuns)) break;
        setPhase("idle");
        // Count down against a deadline, so a throttled background tab still wakes on time.
        const deadline = Date.now() + c.gapSec * 1000;
        for (let left = c.gapSec; left > 0; left = Math.ceil((deadline - Date.now()) / 1000)) {
          setWait(left);
          await sleep(Math.min(1000, Math.max(50, deadline - Date.now())), ctrl.signal);
        }
        setWait(0);
      } while (cfgRef.current.loop);
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError")) {
        setError(
          cfgRef.current.target === "internet"
            ? "The test could not reach the internet test server. Check your connection."
            : "The test could not reach the server. Check that the Flask backend is running."
        );
      }
    } finally {
      setRunning(false);
      setPhase("idle");
      setWait(0);
      setLive(0);
    }
  }

  const stop = () => abortRef.current?.abort();

  // Space starts or stops a test unless a form control has focus.
  const toggleRef = useRef(() => {});
  toggleRef.current = () => (running ? stop() : void start());
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.code !== "Space" || e.ctrlKey || e.metaKey || e.altKey) return;
      if (el.closest("input, select, textarea, button, a, [contenteditable]")) return;
      e.preventDefault();
      toggleRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  async function toggleAlert(on: boolean) {
    if (!on) return setAlertOn(false);
    if (!("Notification" in window)) {
      setNotice("This browser has no notifications. The alert will show on the page instead.");
      return setAlertOn(true);
    }
    const p = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
    if (p !== "granted") setNotice("Notifications are blocked, so alerts will only show on the page.");
    setAlertOn(true);
  }

  const copy = async (text: string, done: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setNotice(done);
    } catch {
      setNotice("Copy was blocked by the browser.");
    }
  };

  const isResult = (r: Partial<Result>): r is Result => r.id != null;
  const shown: Partial<Result> = shared ?? current;
  const hasResult = !running && Object.keys(shown).length > 0 && (shown.download != null || shown.upload != null || shown.ping != null);
  const grade = bufferbloat(shown);
  const verdict = running ? null : verdicts(shown);
  const lastFull = history.find((r) => r.download != null || r.upload != null);

  const readout = phase === "ping" ? "…" : toUnit(live, unit).toFixed(unit === "mbps" ? 1 : 2);
  const readUnit = phase === "ping" ? "" : unitLabel(unit);
  const waiting = running && phase === "idle";

  const stat = (key: "download" | "upload" | "ping") => {
    const xs = values(history, key);
    return xs.length ? [Math.min(...xs), median(xs), Math.max(...xs)] : null;
  };
  const fmtStat = (key: "download" | "upload" | "ping", v: number) =>
    key === "ping" ? fmtMs(v) : fmtSpeed(v, unit);

  return (
    <>
      <header className="bar">
        <div className="container bar-in">
          <h1>Test my Net</h1>
          <p>Measures your internet connection: ping, download and upload.</p>
          <div className="tools">
            <div className="seg" role="group" aria-label="Speed unit">
              <button aria-pressed={unit === "mbps"} onClick={() => setUnit("mbps")}>Mbps</button>
              <button aria-pressed={unit === "mbs"} onClick={() => setUnit("mbs")}>MB/s</button>
            </div>
            <button className="btn ghost" onClick={() => setTheme(theme === "dark" ? "light" : "dark")} aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}>
              {theme === "dark" ? "Light" : "Dark"}
            </button>
          </div>
        </div>
      </header>

      <main className="container deck">
        <section className="well meter" aria-live="polite" aria-label="Live measurement">
          <div className="status">
            <span className={`state ${phase}`}>{wait > 0 ? `Next test in ${clock(wait)}` : PHASE_LABEL[phase]}</span>
            {running && loop && runCount > 0 && (
              <span className="runno">
                Run {runCount + (phase === "idle" ? 0 : 1)}
                {maxRuns ? ` of ${maxRuns}` : ""}
              </span>
            )}
          </div>

          {shared && (
            <p className="banner">
              Shared result from {new Date(shared.id).toLocaleString()}.{" "}
              <button className="link" onClick={() => { setShared(null); window.history.replaceState(null, "", location.pathname); }}>Dismiss</button>
            </p>
          )}

          {!running ? (
            <div className="go-wrap">
              <button className="go-btn" onClick={start}>
                {history.length ? "Again" : "Go"}
              </button>
              <p className="last">
                {lastFull && !shared ? (
                  <>
                    Last result: <b className="down">{fmtSpeed(lastFull.download, unit)}</b> down, <b className="up">{fmtSpeed(lastFull.upload, unit)}</b> up
                    <br />
                  </>
                ) : null}
                <span className="hint">Press Space to start or stop</span>
              </p>
            </div>
          ) : (
            <div className={`readout ${phase}`}>
              <span className="num">{waiting ? "--" : readout}</span>
              <span className="unit">{readUnit}</span>
              <button className="btn stop" onClick={stop}>Stop test</button>
            </div>
          )}
          <div className="track"><div className={`bar-fill ${phase}`} /></div>
          <Trace data={trace} />

          <dl className="stats">
            <div><dt>Ping</dt><dd>{fmtMs(shown.ping)}</dd></div>
            <div><dt>Jitter</dt><dd>{fmtMs(shown.jitter, 1)}</dd></div>
            <div className="down"><dt>Download</dt><dd>{fmtSpeed(shown.download, unit)}</dd></div>
            <div className="up"><dt>Upload</dt><dd>{fmtSpeed(shown.upload, unit)}</dd></div>
          </dl>
          <dl className="stats sub">
            <div><dt>Latency while downloading</dt><dd>{fmtMs(shown.dlLatency)}</dd></div>
            <div><dt>Latency while uploading</dt><dd>{fmtMs(shown.ulLatency)}</dd></div>
            <div><dt>Packet loss</dt><dd>{fmtPct(shown.loss)}</dd></div>
            <div title={grade ? `${grade.added.toFixed(0)} ms of extra latency under load` : undefined}>
              <dt>Bufferbloat</dt>
              <dd className={grade ? `grade g-${grade.grade}` : ""}>{grade?.grade ?? "--"}</dd>
            </div>
          </dl>

          {verdict && (
            <ul className="verdicts" aria-label="What this connection is good for">
              {verdict.map((v) => (
                <li key={v.label} className={v.level} title={v.note}>
                  <span>{v.label}</span>
                  <b>{LEVEL_WORD[v.level]}</b>
                </li>
              ))}
            </ul>
          )}

          {hasResult && (
            <div className="actions">
              <button className="link" onClick={() => copy(summaryText(shown, unit, meta), "Result copied.")}>Copy result</button>
              {isResult(shown) && (
                <>
                  <button className="link" onClick={() => copy(shareLink(shown), "Link copied. It holds this result in the address.")}>Copy link</button>
                  <button className="link" onClick={() => saveImage(shown, unit, meta)}>Save image</button>
                </>
              )}
            </div>
          )}

          <dl className="conn">
            <div><dt>Provider</dt><dd>{target === "server" ? "This app’s server" : meta?.isp || "--"}</dd></div>
            <div><dt>Your IP</dt><dd>{target === "server" ? "--" : meta?.ip || "--"}</dd></div>
            <div><dt>Server</dt><dd>{target === "server" ? "Flask backend" : meta?.server ? `Cloudflare, ${meta.server}` : "--"}</dd></div>
          </dl>
          {error && <p className="error" role="alert">{error}</p>}
          <p className="notice" role="status">{notice}</p>
        </section>

        <section className="well controls" aria-label="Test settings">
          <h2>Settings</h2>
          <label className="field">
            <span>Measure</span>
            <select value={target} disabled={running} onChange={(e) => setTarget(e.target.value as Target)}>
              <option value="internet">My internet (Cloudflare)</option>
              <option value="server">This app’s server</option>
            </select>
          </label>
          <label className="field">
            <span>Test</span>
            <select value={mode} disabled={running} onChange={(e) => setMode(e.target.value as Mode)}>
              <option value="full">Full (ping, download, upload)</option>
              <option value="download">Download only</option>
              <option value="upload">Upload only</option>
              <option value="ping">Ping only</option>
            </select>
          </label>
          <div className="pair">
            <label className={`field ${mode === "ping" ? "off" : ""}`}>
              <span>Duration</span>
              <select value={seconds} disabled={running || mode === "ping"} onChange={(e) => setSeconds(Number(e.target.value))}>
                {[5, 10, 15, 20, 30].map((s) => <option key={s} value={s}>{s} s</option>)}
              </select>
            </label>
            <label className={`field ${mode === "ping" ? "off" : ""}`}>
              <span>Streams</span>
              <select value={streams} disabled={running || mode === "ping"} onChange={(e) => setStreams(Number(e.target.value))}>
                <option value={0}>Auto</option>
                {[1, 2, 4, 8, 16].map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </label>
          </div>

          <label className="switch">
            <input type="checkbox" checked={loop} onChange={(e) => setLoop(e.target.checked)} />
            Loop test
          </label>
          <label className={`field ${loop ? "" : "off"}`}>
            <span>Pause between runs</span>
            <span className="inp">
              <input type="number" min={0} max={1440} value={gapVal} disabled={!loop}
                onChange={(e) => setGapVal(Math.max(0, Math.min(1440, Number(e.target.value))))} />
              <select value={gapUnit} disabled={!loop} onChange={(e) => setGapUnit(e.target.value as "s" | "min")} aria-label="Pause unit">
                <option value="s">seconds</option>
                <option value="min">minutes</option>
              </select>
            </span>
          </label>
          <label className={`field ${loop ? "" : "off"}`}>
            <span>Stop after</span>
            <span className="inp">
              <input type="number" min={0} max={999} value={maxRuns} disabled={!loop}
                onChange={(e) => setMaxRuns(Math.max(0, Number(e.target.value)))} /> runs
            </span>
            <small>0 = keep going. Keep this tab open while monitoring.</small>
          </label>

          <label className="switch">
            <input type="checkbox" checked={alertOn} onChange={(e) => toggleAlert(e.target.checked)} />
            Alert when download is slow
          </label>
          <label className={`field ${alertOn ? "" : "off"}`}>
            <span>Alert below</span>
            <span className="inp">
              <input type="number" min={1} value={alertBelow} disabled={!alertOn}
                onChange={(e) => setAlertBelow(Math.max(1, Number(e.target.value)))} /> Mbps
            </span>
          </label>
        </section>

        <section className="history" aria-label="History">
          <div className="head">
            <h2>History</h2>
            {history.length > 0 && (
              <div className="avgs">
                <span>Average</span>
                <b className="down">{toUnit(mean(values(history, "download")), unit).toFixed(1)}</b>
                <span>down</span>
                <b className="up">{toUnit(mean(values(history, "upload")), unit).toFixed(1)}</b>
                <span>up ({unitLabel(unit)})</span>
                <button className="link" onClick={() => download("test-my-net.csv", toCSV(history), "text/csv")}>CSV</button>
                <button className="link" onClick={() => download("test-my-net.json", JSON.stringify(history, null, 2), "application/json")}>JSON</button>
                <button className="link" onClick={() => setHistory([])}>Clear</button>
              </div>
            )}
          </div>
          <div className="hist-grid">
            <div className="well">
              <div className="tabs" role="group" aria-label="Chart view">
                {([["speed", "Speed"], ["latency", "Latency"], ["hourly", "By hour"]] as const).map(([k, label]) => (
                  <button key={k} aria-pressed={chartView === k} onClick={() => setChartView(k)}>{label}</button>
                ))}
              </div>
              <HistoryChart data={history} view={chartView} unit={unit} />
            </div>
            {history.length === 0 ? (
              <p className="empty">No results yet. Press Go to record one.</p>
            ) : (
              <div>
                <table className="summary">
                  <thead><tr><th></th><th>Min</th><th>Median</th><th>Max</th></tr></thead>
                  <tbody>
                    {(["download", "upload", "ping"] as const).map((k) => {
                      const s = stat(k);
                      return s && (
                        <tr key={k}>
                          <th scope="row">{k === "ping" ? "Ping" : k === "download" ? "Download" : "Upload"}</th>
                          {s.map((v, i) => <td key={i}>{fmtStat(k, v)}</td>)}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <div className="scroll">
                  <table>
                    <thead><tr><th>Time</th><th>Ping</th><th>Jitter</th><th>Loss</th><th>Download</th><th>Upload</th><th>Bloat</th></tr></thead>
                    <tbody>
                      {history.map((r) => (
                        <tr key={r.id}>
                          <td>{r.at}</td><td>{fmtMs(r.ping)}</td><td>{fmtMs(r.jitter, 1)}</td><td>{fmtPct(r.loss)}</td>
                          <td>{fmtSpeed(r.download, unit)}</td><td>{fmtSpeed(r.upload, unit)}</td><td>{bufferbloat(r)?.grade ?? "--"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </section>
      </main>
    </>
  );
}
