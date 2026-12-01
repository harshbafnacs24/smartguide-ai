# SmartGuide AI — Complete Project Overview & Teacher Presentation Guide

> **What SmartGuide AI Is:** A privacy-first, voice-operated assistive navigation web application built for blind and visually impaired users. It combines **GPS destination guidance**, **on-device AI object detection**, **semantic walkable-space segmentation**, **personalized nickname wake-phrase privacy**, and **calm spoken + haptic alerts**—running directly in a mobile or laptop browser.
>
> **Important Safety Principle:** SmartGuide AI is an **assistive supplement**, not a replacement for a white cane, guide dog, or orientation and mobility training.

---

## 1. Complete System Flow (How Everything Works Together)

```mermaid
flowchart TB
    Setup["First-Time Setup (Language, Permissions, Personal Nickname)"] --> WakeGate["Wake-Phrase Gate (Must Start With Nickname)"]
    WakeGate -->|No Nickname| Discard["Ignored & Discarded (Privacy Protected)"]
    WakeGate -->|Valid Command| Parser["parseVoiceIntent()"]

    subgraph Vision["Layer 2 — Offline-Capable Local Vision"]
        Cam["Camera / Photo / Demo Sim"] --> Coco["COCO-SSD (80 Objects, ~170ms)"]
        Cam --> Seg["SegFormer-B0 ADE20K ONNX (Walls/Floor/Road/Stairs, ~900ms)"]
        Cam --> Wall["WallDetector (Fast Pixel Fallback)"]
        Coco --> Risk["RiskEngine (Walkable Path, Uncertainty, TTC, L/C/R Corridors)"]
        Seg --> Risk
        Wall --> Risk
    end

    subgraph Nav["Layer 1 — GPS & Destination Guidance"]
        GPS["Geolocation + Phone Compass"] --> NavMgr["GlobalNavigationManager"]
        NavMgr --> Server["Node.js / Express (server.js)"]
        Server --> Nom["OpenStreetMap Nominatim (Search)"]
        Server --> OSRM["OSRM Foot Router (Walking Route)"]
    end

    Parser --> Vision
    Parser --> Nav
    Risk -->|Priority 1 & 3| Audio["AudioVoiceManager (Priority TTS + Web Audio + Haptics)"]
    NavMgr -->|Priority 2| Audio
```

---

## 2. All Tools, Models & Technologies Used (Quick Reference Table)

| Part of Project | Exact Tools / Libraries / APIs Used | What It Does | Works Offline? |
| :--- | :--- | :--- | :--- |
| **Backend Server** (`server.js`) | **Node.js**, **Express 5**, **`selfsigned`** | Serves the app, local AI bundles, optional SHA-256 HTTPS for mobile testing, and proxies map APIs + SOS logs. | Local server works offline; external map APIs need internet. |
| **Object Detection** (`app.js`) | **TensorFlow.js** (`@tensorflow/tfjs`) + **COCO-SSD** (`lite_mobilenet_v2`) | Detects 80 everyday obstacles (people, cars, chairs, bicycles, tables, traffic lights) every ~170 ms. | **Yes** (cached in `public/models/lite_mobilenet_v2/`). |
| **Scene & Wall Segmentation** (`sceneSegmentation.js`) | **ONNX Runtime Web** (`onnxruntime-web`) + **SegFormer-B0 ADE20K** (`model_quantized.onnx`, ~4.2 MB) | Classifies image pixels into 150 classes (`wall`, `floor`, `sidewalk`, `road`, `door`, `stairs`, `building`, `fence`, `column`) every ~900 ms. | **Yes** (cached in `public/models/segformer_ade20k/` + WASM in `/vendor/ort/`). |
| **Wall Fallback** (`wallDetector.js`) | Custom **HTML5 Canvas** pixel-gradient analyzer | Detects flat close walls/barriers even if segmentation is disabled or fails to load. | **Yes** (pure JS). |
| **Walkable-Space & Risk** (`riskEngine.js`) | Custom `RiskEngine` | Combines detections + segmentation to score Left/Center/Right paths, track approaching objects, detect uncertainty, and answer Yes/No questions. | **Yes** (pure JS). |
| **Voice Input & Privacy** (`wakeWord.js`, `audioVoice.js`) | **Web Speech API** (`SpeechRecognition`), `processLocally` check | Checks if on-device recognition is supported; enforces `"Nickname + command"` at the start; never logs or saves transcripts. | Only if browser supports `processLocally`; otherwise needs internet & user consent. |
| **Voice Output & Haptics** (`audioVoice.js`) | **Web Speech Synthesis** (`speechSynthesis`), **Web Audio API**, **Vibration API** (`navigator.vibrate`) | Speaks prioritized instructions in English/Kannada, plays warning tones, and vibrates on phones. | **Yes** (browser built-in). |
| **Maps & GPS** (`navigation.js`) | **Geolocation API**, **DeviceOrientation API** (Compass), **OpenStreetMap Nominatim**, **OSRM**, **OSM Tiles** | Tracks user position/facing direction, searches places, computes walking routes, and draws mini-map. | Compass works offline; search, tiles & routing need internet. |
| **Offline App Shell** (`sw.js`) | **Service Worker** + **Web App Manifest** (`manifest.webmanifest`) | Caches HTML/CSS/JS, TensorFlow/ONNX runtimes, and local AI model weights. | **Yes** (vision + RiskEngine + TTS). |

---

## 3. Feature-by-Feature Explanation (How to Explain Each Part to Your Teacher)

### Feature 1: First-Time Accessible Setup & Personal Nickname (`storageSettings.js`, `app.js`)
- **Why we built it:** A blind user cannot easily tap small menus, and needs a personal assistant wake name so random nearby conversations don't trigger the app.
- **How it works:**
  1. On first launch, the app explains permissions (Microphone, Camera, Location), lets the user test voice output, and speaks: *"Welcome to SmartGuide. Let's personalize your assistant. What would you like to call me?"*
  2. The user chooses a nickname (e.g., **Milo**, **Nova**, **Buddy**), confirms it by voice (`"Yes"`), and it is saved **only locally** in browser `localStorage`—never sent to any backend server.
  3. On future visits, it skips setup and greets: **`"Milo is ready."`**

### Feature 2: Privacy-First Wake Phrase & Privacy Mode (`wakeWord.js`, `audioVoice.js`)
- **Why we built it:** When a blind person walks with a friend, their conversation should never accidentally trigger navigation or be recorded.
- **How it works:**
  1. **Strict Wake-Phrase Gate:** `extractWakeCommand()` checks that the nickname appears at the **beginning** of the command (e.g., `"Milo, is the path clear?"`). Sentences like *"I am going to college with my friend"* or *"Navigate to college"* (without `Milo`) are immediately ignored and discarded before `parseVoiceIntent()`.
  2. **Zero Storage/Logging:** No microphone audio is recorded, and ordinary speech transcripts are never saved or logged.
  3. **Honest On-Device Check:** `checkLocalSpeechSupport()` checks the browser's `SpeechRecognition.available({ processLocally: true })` API. When the browser lacks local speech packs, the app informs the user honestly and asks for explicit consent before using online recognition.
  4. **Privacy Mode:** Saying **`"Milo, privacy mode"`** (or pressing the Privacy button) immediately shuts off microphone listening while allowing camera obstacle safety alerts to continue.

### Feature 3: Dual-Model Obstacle, Wall & Walkable-Space Detection (`sceneSegmentation.js`, `wallDetector.js`, `riskEngine.js`)
- **Why we improved it:** Standard object detectors like COCO-SSD recognize people, chairs, and cars—but **do not have classes for walls, floors, sidewalks, roads, or stairs**.
- **How it works:**
  1. **COCO-SSD (~170 ms)** detects discrete objects (`person`, `car`, `chair`, etc.).
  2. **SegFormer-B0 ADE20K (~900 ms)** runs semantic pixel segmentation in ONNX Runtime Web (WASM) to identify **walls, floors, sidewalks, roads, doors, and stairs** across Left, Center, and Right corridors plus the lower walking area.
  3. **WallDetector** acts as an instant pixel-level backup if segmentation is turned off on a slow phone.
  4. **Walkable-Space Safety Logic (`RiskEngine`):**
     - Detects **stairs** and **roads/vehicles** in front and warns `"Stairs ahead. Please stop and check."` or `"Road or vehicle ahead. Please stop and check."`
     - Only suggests `"Path appears clearer on the left/right"` when that corridor has confirmed walkable space and **no road, stairs, or wall**.
     - Never recommends stepping into traffic or claims guaranteed safety; if the path is unclear, says `"Walking path is uncertain. Please stop and check."`

### Feature 4: Smart Tracking, Priority Voice & Haptics (`riskEngine.js`, `audioVoice.js`)
- **Why we built it:** Constant robotic narration overwhelms blind users and hides urgent danger.
- **How it works:**
  - **Multi-Frame Tracking:** Smooths estimated distances across frames, detects approaching objects (`closingSpeed > 0.25 m/s`), and refuses to announce exact meter numbers when monocular distance is uncertain (`wall` or low confidence).
  - **5-Level Priority System:**
    1. `EMERGENCY` (immediate `"Stop"` + strong vibration `[160, 70, 160]` + high tone) — interrupts lower alerts.
    2. `NAVIGATION` (turn/direction updates — never interrupts `EMERGENCY`).
    3. `OBSTACLE` (moderate warning + short vibration `75 ms` + gentle tone).
    4. `DESCRIPTION` (user-asked questions like `"Milo, describe my surroundings"`).
    5. `STATUS` (low-urgency updates; silent during normal clear walking).

### Feature 5: Interactive Voice Navigation & Question Answering (`navigation.js`, `app.js`)
- **How it works:**
  - Saying **`"Milo, navigate to hospital"`** automatically turns on GPS, camera obstacle monitoring, and the RiskEngine together—no manual menu clicking needed.
  - Uses **OpenStreetMap Nominatim** (destination search) and **OSRM Foot Router** (walking route), plus the phone's **Compass & GPS movement** to tell the user if they are facing the right way (`"You are moving in the right direction"` vs `"Turn slightly right"`).
  - If GPS signal is weak (`> 45 m` accuracy) or internet is offline, the app reports the limitation honestly rather than inventing locations.
  - Answers direct questions from live sensor/vision data:
    - `"Milo, what is in front of me?"` / `"Milo, describe my surroundings"`
    - `"Milo, is the path clear?"` / `"Milo, is there an obstacle ahead?"`
    - `"Milo, what is on my left?"` / `"Milo, what is on my right?"`
    - `"Milo, how far is the obstacle?"` / `"Milo, how far is my destination?"`

### Feature 6: Accessibility, Light/Dark Themes & Offline PWA (`index.html`, `styles.css`, `sw.js`)
- Semantic HTML (`aria-live="assertive"`, `aria-pressed`, keyboard shortcuts `Space` / `R` / `F9`), compatible with **Android TalkBack**.
- **Preview ON/OFF** hides the camera video behind an Audio-Only Sonar card while AI keeps scanning.
- **Light & Dark Themes** for low-vision visibility preferences.
- **Service Worker (`sw.js`)** caches the app shell and both local AI models so obstacle detection, segmentation, RiskEngine, and SpeechSynthesis keep working offline.

---

## 4. 2-Minute Live Demo Flow for Your Teacher

1. **First-Time Nickname & Privacy:** Open the app, grant permissions, tap **Start Voice Nickname Setup**, and set nickname to **`Milo`**.
2. **Show Privacy Filtering:** Speak `"Navigate to hospital"` *without* saying `"Milo"` → show that it is ignored. Now say **`"Milo, is the path clear?"`** → it activates and answers!
3. **Show Wall & Walkable-Space Vision:** Say **`"Milo, start walking"`** (or click **Demo Sim**). Point at a wall or person and show `STOP` / `Path appears clearer on the left/right`, then toggle **`👁️ Preview: OFF`** to show **Audio-Only Mode**.
4. **Show Privacy Mode:** Say **`"Milo, privacy mode"`** → show microphone stops while camera safety alerts remain active.
5. **Show GPS Navigation:** Say **`"Milo, navigate to hospital"`** → show automatic route + direction alignment + **`"Milo, how far is my destination?"`**.
