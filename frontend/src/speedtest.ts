export type Phase = "idle" | "ping" | "download" | "upload";
export type Target = "internet" | "server";

export interface Result {
  id: number;
  at: string;
  ping: number;
  jitter: number;
  download: number;
  upload: number;
  dlLatency: number;
  ulLatency: number;
}

export interface Meta {
  ip: string;
  isp: string;
  place: string;
  server: string;
}

/** "internet" measures against Cloudflare's public speed endpoints; "server" measures against the Flask backend. */
const CF = "https://speed.cloudflare.com";
const urls = (t: Target) =>
  t === "internet"
    ? {
        ping: () => `${CF}/__down?bytes=0&r=${Math.random()}`,
        down: () => `${CF}/__down?bytes=50000000&r=${Math.random()}`,
        up: `${CF}/__up`,
      }
    : {
        ping: () => `/api/ping?r=${Math.random()}`,
        down: () => `/api/download?mb=50&r=${Math.random()}`,
        up: "/api/upload",
      };

const now = () => performance.now();
const mbps = (bytes: number, ms: number) => (ms > 0 ? (bytes * 8) / (ms / 1000) / 1e6 : 0);
const abortError = () => new DOMException("Aborted", "AbortError");
const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

export function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(abortError());
    const t = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(abortError());
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/** Who you are (IP, provider) and which Cloudflare location answers you. Best effort: null when unreachable. */
export async function fetchMeta(): Promise<Meta | null> {
  try {
    const res = await fetch(`${CF}/meta`, { cache: "no-store" });
    if (!res.ok) return null;
    const m = await res.json();
    const colo = m.colo ?? {};
    return {
      ip: m.clientIp ?? "",
      isp: m.asOrganization ?? "",
      place: [m.city, m.country].filter(Boolean).join(", "),
      server: [colo.city, colo.cca2].filter(Boolean).join(", "),
    };
  } catch {
    return null;
  }
}

export async function measurePing(signal: AbortSignal, target: Target = "internet", samples = 12) {
  const times: number[] = [];
  for (let i = 0; i <= samples; i++) {
    const t0 = now();
    await fetch(urls(target).ping(), { cache: "no-store", signal });
    times.push(now() - t0);
  }
  times.shift(); // first request includes connection setup
  const ping = Math.min(...times) * 0.5 + median(times) * 0.5;
  const jitter = times.slice(1).reduce((s, t, i) => s + Math.abs(t - times[i]), 0) / (times.length - 1);
  return { ping, jitter };
}

const WARMUP_MS = 1000;

/**
 * Runs `streams` parallel loops for `seconds`, reporting live Mbps from a shared byte counter.
 * The first second is ramp-up and is left out of the result. While it runs, the latency of a
 * separate small request is sampled, which is the latency you feel while the line is busy.
 */
async function timedRun(
  userSignal: AbortSignal,
  target: Target,
  seconds: number,
  streams: number,
  onSpeed: (mbps: number) => void,
  makeWorker: (ctrl: AbortController, add: (bytes: number) => void, index: number) => Promise<void>
): Promise<{ speed: number; latency: number }> {
  const ctrl = new AbortController();
  const stop = () => ctrl.abort();
  userSignal.addEventListener("abort", stop, { once: true });

  let bytes = 0;
  const add = (b: number) => (bytes += b);
  let start = now();
  const ticker = setInterval(() => onSpeed(mbps(bytes, now() - start)), 200);
  const warm = setTimeout(() => {
    bytes = 0;
    start = now();
  }, WARMUP_MS);
  const timeout = setTimeout(stop, seconds * 1000);

  const loaded: number[] = [];
  const pinger = (async () => {
    await sleep(WARMUP_MS, ctrl.signal).catch(() => {});
    while (!ctrl.signal.aborted) {
      const t0 = now();
      try {
        await fetch(urls(target).ping(), { cache: "no-store", signal: ctrl.signal });
        loaded.push(now() - t0);
      } catch {
        /* aborted at the end of the run */
      }
      await sleep(250, ctrl.signal).catch(() => {});
    }
  })();

  try {
    await Promise.all([
      ...Array.from({ length: streams }, (_, i) => makeWorker(ctrl, add, i).catch(() => {})),
      pinger,
    ]);
  } finally {
    clearInterval(ticker);
    clearTimeout(warm);
    clearTimeout(timeout);
    userSignal.removeEventListener("abort", stop);
  }
  if (userSignal.aborted) throw abortError();
  const speed = mbps(bytes, now() - start);
  onSpeed(speed);
  return { speed, latency: median(loaded) };
}

export function measureDownload(
  signal: AbortSignal,
  onSpeed: (v: number) => void,
  target: Target = "internet",
  seconds = 10,
  streams = 6
) {
  return timedRun(signal, target, seconds, streams, onSpeed, async (ctrl, add) => {
    while (!ctrl.signal.aborted) {
      const res = await fetch(urls(target).down(), { cache: "no-store", signal: ctrl.signal });
      const reader = res.body!.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        add(value.length);
      }
    }
  });
}

export function measureUpload(
  signal: AbortSignal,
  onSpeed: (v: number) => void,
  target: Target = "internet",
  seconds = 10,
  streams = 4
) {
  const piece = new Uint8Array(65536);
  crypto.getRandomValues(piece);
  const blob = new Blob(Array.from({ length: 128 }, () => piece)); // 8 MB payload

  return timedRun(signal, target, seconds, streams, onSpeed, async (ctrl, add) => {
    while (!ctrl.signal.aborted) {
      await new Promise<void>((resolve) => {
        const xhr = new XMLHttpRequest();
        let last = 0;
        xhr.open("POST", urls(target).up);
        xhr.upload.onprogress = (e) => {
          add(e.loaded - last);
          last = e.loaded;
        };
        xhr.onload = () => {
          add(blob.size - last);
          resolve();
        };
        xhr.onerror = xhr.onabort = () => resolve();
        ctrl.signal.addEventListener("abort", () => xhr.abort(), { once: true });
        xhr.send(blob);
      });
    }
  });
}
