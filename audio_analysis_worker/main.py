"""
Optional Python + librosa Audio Analysis Worker for OVARA AI DJ Engine.

Deploy separately (e.g. uvicorn main:app --host 0.0.0.0 --port 8080) and set
AUDIO_ANALYSIS_WORKER_URL in the OVARA backend environment to enable deep MIR
beat/chroma/structure analysis with librosa alongside the built-in Node.js ffmpeg DSP engine.

NOTE: Strictly analyzes only permitted direct audio URLs (never YouTube streams).
"""

from ipaddress import ip_address
import math
import os
import socket
import tempfile
from urllib.parse import urlparse

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field
import librosa
import numpy as np
import requests

app = FastAPI(title="OVARA AI DJ Audio Analysis Worker", version="1.0.0")

BLOCKED_HOSTS = {
    "youtube.com",
    "www.youtube.com",
    "m.youtube.com",
    "youtu.be",
    "googlevideo.com",
    "music.youtube.com",
}

CAMELOT_MAJOR = ["8B", "3B", "10B", "5B", "12B", "7B", "2B", "9B", "4B", "11B", "6B", "1B"]
CAMELOT_MINOR = ["5A", "12A", "7A", "2A", "9A", "4A", "11A", "6A", "1A", "8A", "3A", "10A"]
NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
MAJOR_PROFILE = np.array([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88])
MINOR_PROFILE = np.array([6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17])


class AnalyzeRequest(BaseModel):
    trackId: str = Field(..., min_length=1, max_length=160)
    audioUrl: str = Field(..., min_length=8, max_length=1200)
    title: str | None = None
    artist: str | None = None
    durationSec: float | None = None


def validate_public_audio_url(raw_url: str) -> str:
    parsed = urlparse(raw_url.strip())
    if parsed.scheme not in ("http", "https"):
        raise HTTPException(status_code=400, detail="Only http/https audio URLs are allowed.")
    if parsed.username or parsed.password:
        raise HTTPException(status_code=400, detail="Credentials in URL are not allowed.")
    host = (parsed.hostname or "").lower()
    if not host or host == "localhost" or host.endswith(".local") or host.endswith(".internal"):
        raise HTTPException(status_code=400, detail="Private or local hosts are blocked.")
    if any(host == b or host.endswith(f".{b}") for b in BLOCKED_HOSTS):
        raise HTTPException(status_code=400, detail="External video/streaming domains are blocked.")

    try:
        infos = socket.getaddrinfo(host, None)
        for info in infos:
            addr = ip_address(info[4][0].split("%")[0])
            if addr.is_private or addr.is_loopback or addr.is_link_local or addr.is_multicast:
                raise HTTPException(status_code=400, detail="Private/loopback IP addresses are blocked.")
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Unable to resolve audio URL host.") from exc

    return parsed.geturl()


def detect_key(chroma_mean: np.ndarray) -> tuple[str | None, str | None]:
    if chroma_mean.sum() <= 1e-6:
        return None, None
    best_score = -1.0
    best_tonic = 0
    best_mode = "major"
    for tonic in range(12):
        rot = np.roll(chroma_mean, -tonic)
        maj = float(np.corrcoef(rot, MAJOR_PROFILE)[0, 1])
        min_ = float(np.corrcoef(rot, MINOR_PROFILE)[0, 1])
        if not math.isnan(maj) and maj > best_score:
            best_score, best_tonic, best_mode = maj, tonic, "major"
        if not math.isnan(min_) and min_ > best_score:
            best_score, best_tonic, best_mode = min_, tonic, "minor"

    if best_score < 0.25:
        return None, None
    name = f"{NOTE_NAMES[best_tonic]} {'Major' if best_mode == 'major' else 'Minor'}"
    camelot = CAMELOT_MAJOR[best_tonic] if best_mode == "major" else CAMELOT_MINOR[best_tonic]
    return name, camelot


@app.get("/health")
def health():
    return {"status": "ok", "engine": "librosa"}


@app.post("/analyze")
def analyze_track(req: AnalyzeRequest):
    safe_url = validate_public_audio_url(req.audioUrl)
    with tempfile.NamedTemporaryFile(suffix=".audio", delete=True) as tmp:
        resp = requests.get(safe_url, timeout=12, stream=True)
        if not resp.ok:
            raise HTTPException(status_code=502, detail="Failed to download audio stream.")
        total = 0
        for chunk in resp.iter_content(chunk_size=65536):
            if not chunk:
                continue
            total += len(chunk)
            if total > 24 * 1024 * 1024:
                break
            tmp.write(chunk)
        tmp.flush()

        y, sr = librosa.load(tmp.name, sr=22050, mono=True, duration=240.0)
        if y.size < sr * 4:
            raise HTTPException(status_code=422, detail="Audio stream too short to analyze.")

        duration_sec = float(librosa.get_duration(y=y, sr=sr))
        tempo, beat_frames = librosa.beat.beat_track(y=y, sr=sr)
        bpm = int(round(float(np.atleast_1d(tempo)[0]))) if tempo else None
        beat_times = [round(float(t), 2) for t in librosa.frames_to_time(beat_frames, sr=sr)[:120]]
        phrase_times = beat_times[::16][:40]

        rms = librosa.feature.rms(y=y)[0]
        mean_rms = float(np.mean(rms))
        energy_score = int(max(12, min(98, round(mean_rms * 320))))

        # Resample RMS waveform to 72 normalized bars
        chunks = np.array_split(rms, 72)
        rms_max = max(1e-5, float(np.max(rms)))
        waveform_peaks = [round(float(np.max(c) / rms_max), 3) for c in chunks]

        # Key via CQT chromagram
        chroma = librosa.feature.chroma_cqt(y=y, sr=sr)
        musical_key, camelot_key = detect_key(np.mean(chroma, axis=1))

        # Vocal vs percussion proxy via HPSS + band ratio
        y_harm, y_perc = librosa.effects.hpss(y)
        harm_rms = librosa.feature.rms(y=y_harm)[0]
        perc_rms = librosa.feature.rms(y=y_perc)[0]
        vocal_chunks = np.array_split(harm_rms / np.maximum(1e-5, harm_rms + perc_rms), 72)
        vocal_curve = [round(float(np.mean(c)), 3) for c in vocal_chunks]

        # Structural segmentation via agglomerative clustering on chroma + RMS
        k_segments = max(3, min(8, int(round(duration_sec / 28.0))))
        feat = np.vstack([chroma, rms[np.newaxis, :]])
        bound_frames = librosa.segment.agglomerative(feat, k=k_segments)
        bound_times = sorted(set([0.0] + [round(float(t), 1) for t in librosa.frames_to_time(bound_frames, sr=sr)] + [round(duration_sec, 1)]))

        sections = []
        for idx in range(len(bound_times) - 1):
            s_sec = bound_times[idx]
            e_sec = bound_times[idx + 1]
            if e_sec - s_sec < 4:
                continue
            f_start = librosa.time_to_frames(s_sec, sr=sr)
            f_end = max(f_start + 1, librosa.time_to_frames(e_sec, sr=sr))
            seg_e = int(max(12, min(98, round((float(np.mean(rms[f_start:f_end])) / rms_max) * 100))))
            seg_voc = round(float(np.mean(harm_rms[f_start:f_end] / np.maximum(1e-5, harm_rms[f_start:f_end] + perc_rms[f_start:f_end]))), 2)

            sec_type = "verse"
            sec_label = f"Section {idx + 1}"
            if idx == 0 and seg_e < 55:
                sec_type, sec_label = "intro", "Intro"
            elif idx == len(bound_times) - 2 and seg_e < 58:
                sec_type, sec_label = "outro", "Outro"
            elif seg_voc < 0.35:
                sec_type, sec_label = "instrumental", "Instrumental Break"
            elif seg_e >= 74:
                sec_type, sec_label = "drop", "Chorus / Hook Drop"
            elif idx == 1:
                sec_type, sec_label = "mukhda", "Mukhda"
            else:
                sec_type, sec_label = "antara", f"Antara {idx}"

            sections.append(
                {
                    "type": sec_type,
                    "label": sec_label,
                    "startSec": round(s_sec),
                    "endSec": round(e_sec),
                    "energyScore": seg_e,
                    "vocalPresence": seg_voc,
                    "confidenceScore": 88,
                }
            )

        danceability = int(max(18, min(96, round(energy_score * 0.65 + (len(beat_times) / max(1.0, duration_sec)) * 12))))

        return {
            "bpm": bpm,
            "bpmConfidence": 90 if bpm else 0,
            "musicalKey": musical_key,
            "camelotKey": camelot_key,
            "energyScore": energy_score,
            "danceabilityScore": danceability,
            "beatGridSec": beat_times,
            "phraseBoundariesSec": phrase_times,
            "waveformPeaks": waveform_peaks,
            "vocalActivityCurve": vocal_curve,
            "sections": sections,
            "source": "python_librosa_worker",
        }
