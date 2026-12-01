# Test my Net (Flask + React + TypeScript)

Measures ping, jitter, download and upload between the browser and the Flask server.
Has a **loop mode**: repeat the test automatically with a pause between runs and an optional run limit.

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
- Results show the speed to *the machine running Flask*. Host it on a VPS (or run it on your LAN)
  and open it from another device to measure that link.
- In production use gunicorn with threads, e.g. `gunicorn -w 1 --threads 16 app:app`,
  and if behind nginx/Caddy disable response buffering and compression for `/api/`.
