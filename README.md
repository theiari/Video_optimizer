# HEVC Video Optimizer

A lightweight, self-hosted web app for **Unraid & Docker** that scans your video libraries (`.mkv`, `.mp4`, `.avi`, `.mov`, `.ts`, `.m4v`) and converts non-HEVC files to **H.265 / HEVC** to reclaim disk space safely.

## Features

- **Dashboard**: Real-time encoding progress (percentage, FPS, speed, ETA, current size), queue controls (Start / Pause / Stop / Skip / Retry), total space saved metrics, and live activity logs.
- **Libraries**: Add folders with an interactive container folder browser, toggle subfolder recursion, pick video extensions, and scan & queue candidates.
- **Settings / Conversion Tuning**:
  - 1-click profiles (*Balanced*, *Archival*, *Max Space Saver*, *Fixed Bitrate*)
  - Software (`libx265`) and Hardware (`hevc_nvenc`, `hevc_qsv`, `hevc_vaapi`) encoders
  - Quality (`CRF / CQ`) or Target Bitrate (`kbps` + `maxrate` / `bufsize`)
  - Preset speed, 10-bit (`yuv420p10le`) vs 8-bit, x265 tune (`grain`, `animation`, `fastdecode`), custom x265 params
  - Audio copy/AAC/Opus, subtitle & chapter preservation
  - **Safety guards**: skips already-HEVC files, verifies transcoded output with `ffprobe` before touching the original, and discards outputs that don't save enough space.

## Testing Locally with Docker

Make sure you publish port `8484` (`-p 8484:8484`) when running with `docker run`:

```bash
docker build -t video-optimizer:latest .
docker run -d --name video-optimizer -p 8484:8484 -v "${PWD}/data:/config" -v "${PWD}/sample-media:/media" video-optimizer:latest
```

Then open `http://localhost:8484`.

Or use Docker Compose:

```bash
docker compose up -d --build
```

## Running on Unraid

### Option 1: Docker Compose (via Unraid Compose Manager)

Edit `docker-compose.yml` paths if needed (defaults match standard Unraid `/mnt/user/appdata/...` and `/mnt/user/media`) and run:

```bash
docker compose up -d --build
```

Then open `http://<UNRAID-IP>:8484` in your browser.

### Option 2: Unraid "Add Container" UI

1. Build the image on Unraid (or push to your registry):
   ```bash
   docker build -t video-optimizer:latest .
   ```
2. In Unraid **Docker → Add Container**:
   - **Repository**: `video-optimizer:latest`
   - **Port**: `8484` → `8484` (WebUI: `http://[IP]:[PORT:8484]`)
   - **Path `/config`**: `/mnt/user/appdata/video-optimizer`
   - **Path `/media`**: `/mnt/user/media` (or `/mnt/user`)
   - **Variables**: `PUID=99`, `PGID=100`, `UMASK=002`

## Local Development

```bash
npm install
npm --prefix web install
npm run dev
```

- Frontend dev server: `http://localhost:5173`
- Backend API server: `http://localhost:8484`
