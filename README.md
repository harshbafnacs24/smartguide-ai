# SmartGuide AI — Web Assistive Navigation Prototype

Browser-based dual-layer assistive navigation system for blind and visually impaired users, built with **Node.js + Express + TensorFlow.js (COCO-SSD offline weights) + Web Speech API + OpenStreetMap (Nominatim & OSRM)**.

## Features

- **Layer 2 — Local Obstacle Perception & Risk Engine**
  - Runs real-time object detection locally in the browser using cached **COCO-SSD (`lite_mobilenet_v2`)** weights (works offline once loaded).
  - Supports **Live Camera**, **Photo / Video Upload**, and a **Demo Simulation** mode (for testing or presenting without a webcam).
  - Estimates obstacle distance (meters), closing speed, Time-To-Collision (TTC), and **Left / Center / Right** corridor clearance scores.
  - **Safety-First Decision Engine**: `STOP`, `MOVE LEFT`, `MOVE RIGHT`, `SLIGHT LEFT/RIGHT`, `CAUTION`, or `CONTINUE`, with Sequential Scan mode.
- **Layer 1 — Global Walking Navigation**
  - Uses browser GPS (or **Demo GPS** indoors) + **Nominatim** geocoding + **OSRM** walking route + **OpenStreetMap** canvas mini-map with automatic offline straight-line fallback.
- **Voice, Audio & Accessibility**
  - Spoken guidance via **Web Speech Synthesis** (English & Kannada), proximity audio beeps, mobile haptic vibration, and **Voice Commands** (`Space` key or Speak Command button).
  - **Presentation / Research / Developer** modes, **SOS** trigger (`F9` or SOS button), and **Export Evaluation Report**.

## How to Run

### 1. Laptop Demo (`http://localhost:3000`)
```bash
npm start
```
Open `http://localhost:3000` in Chrome or Edge.

### 2. Android Phone Demo over Wi-Fi (HTTPS for Camera + GPS)
```bash
npm run https
```
The terminal prints your local network URL (e.g., `https://192.168.x.x:3443`). Open it in Chrome on your phone (accept the self-signed certificate warning once).

## Keyboard Shortcuts & Voice Commands
- `Space`: Start voice command (or tap anywhere on screen once for Hands-Free Blind Mode)
  - Camera: *"Start cam"*, *"Start live cam"*, *"Stop live cam"*, *"Start simulation"*
  - Yes/No Decisions: *"Is the traffic free?"*, *"Is it safe to walk?"*, *"Can I go left?"*, *"Is anything ahead?"*
  - Interactive Navigation: *"Navigate"*, *"Take me to hospital"*, *"Option 1"* / *"Nearest"*, *"How far"*, *"Overview"*, *"Next step"*, *"Cancel navigation"*
  - Control: *"Pause"*, *"Resume"*, *"Repeat"*, *"What is ahead"*
- `R`: Repeat last spoken instruction
- `F9`: Trigger Emergency SOS log
