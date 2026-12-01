# Test my Net (Flask + React + TypeScript)

A browser speed test. By default it measures your real internet connection against Cloudflare's
public speed endpoints; you can also measure the link to the Flask server in this repo.

## Features
- **Measurements:** ping, jitter, packet loss, download, upload, latency under load, and a
  **bufferbloat grade** (A to F). Download and upload ramp up automatically on fast lines.
- **Verdicts:** what the connection is good for (4K/HD streaming, video calls, gaming, large uploads).
- **Test options:** full, download-only, upload-only or ping-only; 5 to 30 s duration; 1 to 16 streams or auto.
- **Monitoring:** loop mode with a pause in seconds or minutes, an optional run limit, and an
  alert (browser notification) when download falls below a threshold. Keep the tab open.
- **History:** saved in the browser, with min/median/max, charts for speed, latency and
  average download **by hour of day**, with hover read-outs.
- **Share and export:** copy the result, copy a link (the result travels in the URL, nothing is stored
  on a server), save a PNG card, export history as CSV or JSON.
- **Comfort:** Mbps or MB/s, light and dark theme, Space to start or stop, installable as a PWA.

## Run in development (two terminals)

    cd backend
    python -m venv venv && venv\Scripts\activate      # Linux/macOS: source venv/bin/activate
    pip install -r requirements.txt
    python app.py                                     # http://127.0.0.1:5000

    cd frontend
    npm install
    npm run dev                                       # http://localhost:5173 (proxies /api to Flask)

## Run as one app

    cd frontend && npm install && npm run build
    cd ../backend && python app.py                    # open http://127.0.0.1:5000

## Notes
- "This app's server" results show the speed to *the machine running Flask*. Host it on a VPS
  (or run it on your LAN) and open it from another device to measure that link.
- In production use gunicorn with threads, e.g. `gunicorn -w 1 --threads 16 app:app`,
  and if behind nginx/Caddy disable response buffering and compression for `/api/`.
- The service worker only caches the app shell; test traffic is never cached.
