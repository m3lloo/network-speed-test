import os
from flask import Flask, Response, jsonify, request, send_from_directory

DIST = os.path.join(os.path.dirname(__file__), "..", "frontend", "dist")
app = Flask(__name__, static_folder=None)
app.config["MAX_CONTENT_LENGTH"] = 200 * 1024 * 1024  # 200 MB per upload request

CHUNK = os.urandom(1024 * 1024)  # 1 MB of incompressible data, reused for every download
NO_CACHE = {"Cache-Control": "no-store, no-cache, must-revalidate", "Pragma": "no-cache"}


@app.get("/api/ping")
def ping():
    return Response("pong", headers=NO_CACHE)


@app.get("/api/download")
def download():
    mb = max(1, min(request.args.get("mb", 25, type=int), 100))

    def stream():
        for _ in range(mb):
            yield CHUNK

    headers = {**NO_CACHE, "Content-Length": str(mb * len(CHUNK)), "Content-Type": "application/octet-stream"}
    return Response(stream(), headers=headers)


@app.post("/api/upload")
def upload():
    received = 0
    while True:
        data = request.stream.read(64 * 1024)
        if not data:
            break
        received += len(data)
    return jsonify(received=received), 200, NO_CACHE


@app.get("/", defaults={"path": ""})
@app.get("/<path:path>")
def spa(path):
    # Serves the built React app (run `npm run build` in /frontend)
    full = os.path.join(DIST, path)
    if path and os.path.isfile(full):
        return send_from_directory(DIST, path)
    if os.path.isfile(os.path.join(DIST, "index.html")):
        return send_from_directory(DIST, "index.html")
    return "Frontend not built. Run `npm run dev` in /frontend, or `npm run build`.", 404


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5000, threaded=True)
