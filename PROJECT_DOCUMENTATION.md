# SmartGuide AI — Complete Technical & Project Documentation

> **Purpose:** Voice-first, dual-layer assistive navigation web application for blind and visually impaired users. Built to run in Chrome/Edge on laptops or smartphones without requiring Unity or native Android APK compilation.

*(Note: This project uses **OpenStreetMap Nominatim + OSRM** for maps/routing and **TensorFlow.js COCO-SSD** for AI vision — no external LLM/Ollama server is required.)*

---

## 1. High-Level System Architecture

SmartGuide AI combines two parallel layers into a single, calm spoken interface:

```mermaid
flowchart TB
    User["Blind User (Voice + 1 Initial Tap)"] -->|Speech| ASR["Web Speech API (SpeechRecognition)"]
    ASR --> Intent["parseVoiceIntent() + Dialogue Manager"]

    subgraph Layer2["Layer 2 — Local Obstacle Vision (Offline-Capable)"]
        Cam["Live Camera (getUserMedia) / Upload / Demo Sim"] --> AI["TensorFlow.js + COCO-SSD (lite_mobilenet_v2)"]
        AI --> Risk["RiskEngine (Distance, Tracking, TTC, L/C/R Corridors)"]
        Risk --> QnA["Yes/No Q&A & Calm Hazard Pacing"]
    end

    subgraph Layer1["Layer 1 — Global Walking Navigation"]
        GPS["Browser Geolocation API (or Demo GPS)"] --> Nav["GlobalNavigationManager"]
        Nav --> Backend["Node.js / Express Backend (server.js)"]
        Backend --> Nom["OpenStreetMap Nominatim (Geocoding)"]
        Backend --> OSRM["OSRM Foot Router (Walking Steps)"]
        Nav --> MiniMap["OSM Tile + Polyline Canvas Mini-Map"]
    end

    Intent --> Layer2
    Intent --> Layer1
    QnA -->|Priority Speech + Beeps + Vibration| TTS["AudioVoiceManager (SpeechSynthesis + Web Audio)"]
    Nav -->|Single-Step Turn Guidance| TTS
```

---

## 2. Part-by-Part Breakdown of Technologies & Components

### A. Backend Server (`server.js` & `package.json`)
- **Runtime & Framework:** **Node.js** with **Express (`^5.1.0`)**.
- **HTTPS Support for Phones:** Uses **`selfsigned` (`^2.4.1`)** when launched with `npm run https` (`node server.js --https`), generating a **SHA-256** TLS certificate with Subject Alternative Names (`localhost`, `127.0.0.1`, and LAN IPv4 addresses) so mobile browsers allow Camera and GPS over local Wi-Fi.
- **Port Fallback (`listenWithFallback`):** Automatically tries consecutive ports (up to 10 attempts) if port `3000` (or `3443`) is busy (`EADDRINUSE`), preventing startup crashes.
- **Local Asset Hosting:** Serves frontend files from `public/`, browser-ready AI scripts from `node_modules` (`/vendor/tfjs` and `/vendor/coco-ssd`), and locally cached model weights from `public/models/lite_mobilenet_v2/`.
- **API Endpoints:**
  - `GET /api/health` — Reports server status, HTTPS state, offline AI model availability, LAN IP addresses, and port.
  - `GET /api/geocode` — Proxies place searches to **OpenStreetMap Nominatim** (`nominatim.openstreetmap.org/search`) with a ~50 km GPS `viewbox` bias, `SmartGuideAI-Web/1.0` User-Agent header, and a `1050 ms` rate-limit guard (respecting Nominatim's 1 req/s policy).
  - `GET /api/route` — Proxies walking route requests to **OSRM Foot Router** (`router.project-osrm.org/route/v1/foot`) returning distance, duration, GeoJSON polyline coordinates, and turn-by-turn steps. If OSRM is unreachable/offline, automatically computes an **Offline Straight-Line Fallback** using Haversine distance and compass bearing.
  - `POST /api/sos` — Logs emergency SOS events with timestamp and GPS coordinates to `logs/emergency_share.jsonl`.

---

### B. Frontend UI, Themes & Accessibility (`public/index.html`, `public/styles.css`, `public/logo.svg`)
- **Pure Web Standards:** Semantic **HTML5**, modern **CSS3** (CSS variables, Flexbox, CSS Grid, backdrop blur), and modular **ES6+ JavaScript** (`type="module"`).
- **Custom Logo & Favicon (`public/logo.svg`):** Vector compass-shield icon with forward beacon arrow and acoustic sonar waves.
- **Accessibility Features:**
  - `aria-live="assertive"` guidance banner (`#main-guidance`) for screen readers.
  - **One-Tap Hands-Free Blind Mode:** A large top button (`#handsFreeStartBtn`) plus first-tap-anywhere activation unlocks browser audio, microphone, and GPS in a single tap.
  - **Live Dialogue Bar (`#voiceDialogueLine`):** Displays `Heard: "..." → Assistant: ...` for easy verification during demos.
  - **Keyboard Shortcuts:** `Space` (listen for command), `R` (repeat last instruction), `F9` (trigger SOS).
- **Light & Dark Themes:** CSS variable theme switching (`[data-theme="light"]` vs default dark theme), saved in `localStorage` (`smartguide.theme`) and controllable by voice (*"Light theme"* / *"Dark mode"*).
- **Audio-Only Sonar Cover (`#audioOnlyCover`):** When **Preview: OFF** is selected (or *"Hide camera preview"* / *"Audio only"* is spoken), the video canvas is hidden behind an animated sonar ring while AI detection keeps running in the background.

---

### C. Live Camera, Media Input & AI Object Detection (`public/js/app.js` + `public/models/`)
- **Live Camera (`getUserMedia`):** Uses `navigator.mediaDevices.getUserMedia` requesting the rear camera on phones (`facingMode: { ideal: 'environment' }`, `640×480`) and webcam on laptops.
- **On-Device AI Model:** **TensorFlow.js (`@tensorflow/tfjs`)** + **COCO-SSD (`@tensorflow-models/coco-ssd`, `lite_mobilenet_v2`)** capable of recognizing **80 common object classes** (person, car, bus, truck, motorcycle, bicycle, chair, bench, stop sign, traffic light, etc.).
- **100% Offline AI Weights:** Model `model.json` and 5 weight shards (`group1-shard1of5` to `group1-shard5of5`) are stored locally under `public/models/lite_mobilenet_v2/`, so object detection works without internet access.
- **Inference Loop (`loopFrame`):** Runs `model.detect(...)` approximately every `140 ms` (~7 inferences/sec) for smooth performance on laptops and phones.
- **Demo Reliability Fallbacks:**
  - **Photo / Video Upload:** Lets you test obstacle detection on saved images or street videos.
  - **Demo Sim (`drawSimulatedCorridorFrame`):** Renders a synthetic moving pedestrian and stationary bench corridor so the full risk + audio pipeline can be demonstrated even without a webcam.

---

### D. Risk Engine, Corridor Planning & Yes/No Q&A (`public/js/riskEngine.js`)
- **Distance Estimation (`estimateDistanceMeters`):** Approximates obstacle distance (`0.4 m` to `12.0 m`) using bounding-box height/area ratio combined with real-world height priors (`REAL_HEIGHT_PRIORS_M`, e.g., `person: 1.65 m`, `car: 1.5 m`, `chair: 0.85 m`).
- **Multi-Frame Tracking & TTC (`update`):** Matches detections across frames by class and centroid proximity, smooths distance, and calculates closing speed and **Time-To-Collision (TTC)** (`distance / closingSpeed`).
- **Safe Corridor Scoring (`evaluateDecision`):** Divides the camera frame into **Left (`<34%`)**, **Center (`34%–66%`)**, and **Right (`>66%`)** zones, computing a `0–100%` clearance score for each.
- **Safety-First Decision Output:** Produces concise, calm actions: `STOP`, `MOVE LEFT`, `MOVE RIGHT`, `SLIGHT LEFT`, `SLIGHT RIGHT`, `CAUTION`, or `CONTINUE`.
- **Direct Yes / No Decision Q&A (`answerYesNoQuestion`):** Answers real-time spoken questions using tracked objects and corridor scores:
  - *"Is the traffic free?"* / *"Is there traffic?"* (checks `car`, `bus`, `truck`, `motorcycle`, `bicycle`)
  - *"Is it safe to walk?"* / *"Can I cross?"* (checks Center corridor)
  - *"Can I go left?"* / *"Is right clear?"* (checks Left/Right corridors)
  - *"Is anything ahead?"* / *"What is ahead?"* (`describeSceneCalm`)

---

### E. Voice Recognition, Calm TTS & Audio/Haptics (`public/js/audioVoice.js`)
- **Speech Recognition (ASR):** Uses the browser **Web Speech API** (`SpeechRecognition` / `webkitSpeechRecognition`) with continuous turn-taking: automatically pauses listening while TTS is speaking (so the app never hears itself) and resumes `420–550 ms` after speech finishes.
- **Text-to-Speech (TTS):** Uses **`window.speechSynthesis`** (`SpeechSynthesisUtterance`) with **English (`en-US`)** and **Kannada (`kn-IN`)** voice support.
- **Anti-Clumping & Calm Pacing:**
  - Drops stale non-emergency messages whenever `speechSynthesis.speaking` is active so instructions never queue up into delayed clutter.
  - Speaks on state changes or spaced cooldowns (`1.8–3.8 s` for danger, `4.2–7.5 s` for steady caution), and announces `"Path clear."` once after returning safely from a hazard.
- **Proximity Audio & Vibration:** Uses **Web Audio API** (`AudioContext` sine/triangle tone pulses) and **`navigator.vibrate`** haptic alerts on supported Android phones.
- **Intent Parser (`parseVoiceIntent`):** Maps natural phrases to actions (`START_CAMERA`, `STOP_CAMERA`, `HIDE_PREVIEW`, `SHOW_PREVIEW`, `THEME`, `YES_NO`, `SCAN`, `START_NAV`, `HOW_FAR`, `OVERVIEW`, `NEXT_STEP`, `PREV_STEP`, `WHERE_TO_GO`, `CLEAR_ROUTE`, `PAUSE`, `RESUME`, `REPEAT`, `SET_LANG`, `HELP`, `SOS`, `NAVIGATE`).

---

### F. Global GPS & Interactive Navigation (`public/js/navigation.js`)
- **GPS Location:** Uses the browser **Geolocation API** (`getCurrentPosition` + `watchPosition`) with automatic **Demo GPS** fallback (`12.9716, 77.5946`) indoors.
- **Auto-Advancing Walking Turns:** When `watchPosition` detects the user within `22 meters` (`haversineMeters`) of the next turn waypoint, it automatically advances and speaks the next instruction.
- **Interactive Multi-Turn Dialogue (`app.js`):**
  - Saying *"Navigate"* asks *"Where would you like to go?"* and accepts the next spoken place name.
  - If Geocoding returns multiple places, it reads up to 3 options aloud and accepts **"Option 1"**, **"Option 2"**, **"Option 3"**, or **"Nearest"**.
  - Supports *"How far"*, *"Overview"*, *"Next step"*, *"Previous step"*, and *"Cancel navigation"*.
- **Mini-Map Renderer (`drawMiniMap`):** HTML5 `<canvas>` fetching **OpenStreetMap raster tiles** (`tile.openstreetmap.org/{z}/{x}/{y}.png`) using Web Mercator projection, drawing the walking route polyline, active turn marker, origin/destination pins, and an offline grid fallback.

---

## 3. Complete Directory Structure

```text
blind/
├── package.json                 # Project metadata, npm scripts, and dependencies
├── server.js                    # Express HTTP/HTTPS server & Nominatim/OSRM/SOS APIs
├── README.md                    # Quick-start and voice command reference
├── PROJECT_DOCUMENTATION.md     # Full technical documentation (this file)
├── .gitignore                   # Excludes node_modules/ and logs/
├── logs/                        # Created at runtime for SOS logs (emergency_share.jsonl)
└── public/
    ├── index.html               # Accessible semantic UI
    ├── styles.css               # Dark & Light themes, responsive layout, sonar animation
    ├── logo.svg                 # Custom SVG logo & favicon
    ├── models/
    │   └── lite_mobilenet_v2/   # Offline cached COCO-SSD model.json + 5 weight shards
    └── js/
        ├── app.js               # Main controller, camera/sim loop, interactive dialogue
        ├── riskEngine.js        # Distance estimation, tracking, TTC, corridors, Yes/No Q&A
        ├── audioVoice.js        # Web Speech ASR/TTS, turn-taking, beeps, intent parser
        └── navigation.js        # GPS, Nominatim/OSRM routing, OSM mini-map renderer
```

---

## 4. Quick Teacher Demo Script (2-Minute Walkthrough)

1. **Start the server:** Run `npm start` (or use VS Code Port Forwarding on `3000` for mobile Chrome).
2. **Activate Hands-Free Mode:** Tap the top banner once; explain that a blind user never needs to click small buttons afterward.
3. **Voice Camera Control:** Say **"Start live cam"** (or **"Start simulation"**), then **"Hide camera preview"** to demonstrate **Audio-Only Sonar Mode**.
4. **Yes/No Decision Making:** Ask **"Is the traffic free?"** or **"Is it safe to walk?"** — show how it answers directly with **"Yes..."** or **"No..."** based on real-time detections.
5. **Interactive Voice Navigation:** Say **"Navigate"** → answer **"Hospital"** → pick **"Option 1"** or **"Nearest"** → ask **"How far?"** and **"Next step"**.
6. **Emergency & Bilingual Support:** Mention **English / Kannada** switching and **Emergency SOS** (`F9` or *"Emergency"*).
