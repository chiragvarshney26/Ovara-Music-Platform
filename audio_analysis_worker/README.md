# OVARA Optional Python Audio Analysis Worker

This standalone FastAPI + `librosa` microservice provides deep MIR audio analysis (beat tracking, CQT chromagram key estimation, HPSS vocal/percussion separation, and agglomerative song segmentation) for legally accessible direct audio streams (such as Creative Commons Jamendo tracks or licensed preview URLs).

## Behavior Without This Worker
OVARA's Node.js backend includes a built-in `ffmpeg` PCM MIR DSP engine (`server/services/dj/AudioAnalysisEngine.ts`) plus LRCLIB synced-lyrics structural segmentation, so the AI DJ Engine works out of the box even if this Python service is not deployed.

## Running Locally or on a Separate Container
```bash
pip install -r requirements.txt
uvicorn main:app --host 0.0.0.0 --port 8080
```

Set `AUDIO_ANALYSIS_WORKER_URL=http://127.0.0.1:8080` in your Node.js server environment to route eligible direct audio streams through `librosa` automatically (with automatic fallback to the Node.js `ffmpeg` engine if unreachable).
