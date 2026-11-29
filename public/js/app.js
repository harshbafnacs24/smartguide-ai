import { RiskEngine } from './riskEngine.js';
import { AudioVoiceManager, parseVoiceIntent } from './audioVoice.js';
import { GlobalNavigationManager } from './navigation.js';

const els = {
  appModeSelect: document.getElementById('appModeSelect'),
  languageSelect: document.getElementById('languageSelect'),
  audioToggleBtn: document.getElementById('audioToggleBtn'),
  sosBtn: document.getElementById('sosBtn'),

  banner: document.getElementById('main-guidance'),
  actionBadge: document.getElementById('actionBadge'),
  guidanceHeadline: document.getElementById('guidanceHeadline'),
  guidanceSubline: document.getElementById('guidanceSubline'),
  voiceCmdBtn: document.getElementById('voiceCmdBtn'),
  repeatBtn: document.getElementById('repeatBtn'),

  modelStatus: document.getElementById('modelStatus'),
  startCamBtn: document.getElementById('startCamBtn'),
  stopCamBtn: document.getElementById('stopCamBtn'),
  mediaUploadInput: document.getElementById('mediaUploadInput'),
  simToggleBtn: document.getElementById('simToggleBtn'),

  video: document.getElementById('cameraVideo'),
  uploadedImg: document.getElementById('uploadedImage'),
  canvas: document.getElementById('overlayCanvas'),
  placeholder: document.getElementById('viewportPlaceholder'),

  leftScoreText: document.getElementById('leftScoreText'),
  leftScoreBar: document.getElementById('leftScoreBar'),
  centerScoreText: document.getElementById('centerScoreText'),
  centerScoreBar: document.getElementById('centerScoreBar'),
  rightScoreText: document.getElementById('rightScoreText'),
  rightScoreBar: document.getElementById('rightScoreBar'),

  sequentialScanToggle: document.getElementById('sequentialScanToggle'),
  beepsToggle: document.getElementById('beepsToggle'),
  confSlider: document.getElementById('confSlider'),
  confValue: document.getElementById('confValue'),

  gpsStatusText: document.getElementById('gpsStatusText'),
  gpsBtn: document.getElementById('gpsBtn'),
  demoGpsBtn: document.getElementById('demoGpsBtn'),
  routeForm: document.getElementById('routeForm'),
  destInput: document.getElementById('destInput'),
  geocodeChoices: document.getElementById('geocodeChoices'),
  clearRouteBtn: document.getElementById('clearRouteBtn'),
  minimapCanvas: document.getElementById('minimapCanvas'),
  nextTurnText: document.getElementById('nextTurnText'),
  routeMetaText: document.getElementById('routeMetaText'),
  prevStepBtn: document.getElementById('prevStepBtn'),
  nextStepBtn: document.getElementById('nextStepBtn'),

  exportReportBtn: document.getElementById('exportReportBtn'),
  kpiFps: document.getElementById('kpiFps'),
  kpiLatency: document.getElementById('kpiLatency'),
  kpiDistance: document.getElementById('kpiDistance'),
  kpiTtc: document.getElementById('kpiTtc'),
  kpiRisk: document.getElementById('kpiRisk'),
  kpiAlerts: document.getElementById('kpiAlerts'),
  obstacleTableBody: document.getElementById('obstacleTableBody'),
  eventLog: document.getElementById('eventLog')
};

const ctx = els.canvas.getContext('2d');
const riskEngine = new RiskEngine();

const state = {
  model: null,
  sourceMode: 'idle', // 'idle' | 'camera' | 'video' | 'image' | 'sim'
  stream: null,
  rafId: null,
  paused: false,
  appMode: 'research',
  confThreshold: 0.45,
  fps: 0,
  lastFrameAt: performance.now(),
  inferenceMs: 0,
  lastInferAt: 0,
  lastDetections: [],
  simPhase: 0,
  activeRouteInfo: null,
  telemetrySamples: []
};

function appendLog(msg) {
  const time = new Date().toLocaleTimeString();
  const row = document.createElement('div');
  row.textContent = `[${time}] ${msg}`;
  els.eventLog.appendChild(row);
  els.eventLog.scrollTop = els.eventLog.scrollHeight;
  while (els.eventLog.children.length > 80) {
    els.eventLog.removeChild(els.eventLog.firstChild);
  }
}

const audioVoice = new AudioVoiceManager({
  onLog: appendLog,
  onTranscript: handleVoiceCommand
});

const navManager = new GlobalNavigationManager({
  canvas: els.minimapCanvas,
  onLog: appendLog,
  onStatus: (txt) => {
    els.gpsStatusText.textContent = txt;
  },
  onChoices: renderGeocodeChoices,
  onRouteUpdate: handleRouteUpdate
});

function renderGeocodeChoices(choices) {
  els.geocodeChoices.innerHTML = '';
  if (!choices || choices.length === 0) {
    els.geocodeChoices.hidden = true;
    return;
  }
  els.geocodeChoices.hidden = false;
  for (const item of choices) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'geocode-item';
    btn.textContent = item.name;
    btn.addEventListener('click', () => {
      els.geocodeChoices.hidden = true;
      navManager.routeTo(item);
    });
    els.geocodeChoices.appendChild(btn);
  }
}

function handleRouteUpdate(info) {
  state.activeRouteInfo = info;
  if (!info) {
    els.nextTurnText.textContent = 'No active route — local obstacle guidance active';
    els.routeMetaText.textContent = 'Say "Take me to [place]" or enter a destination above.';
    els.prevStepBtn.disabled = true;
    els.nextStepBtn.disabled = true;
    return;
  }
  const mins = Math.max(1, Math.round(info.route.durationSeconds / 60));
  const approxTag = info.route.isApproximate ? ' (Approximate offline)' : '';
  els.nextTurnText.textContent = info.step.instruction;
  els.routeMetaText.textContent = `${info.destination.shortName} • ${info.route.distanceMeters}m (~${mins} min) • Step ${info.stepIndex + 1}/${info.totalSteps}${approxTag}`;
  els.prevStepBtn.disabled = info.stepIndex <= 0;
  els.nextStepBtn.disabled = info.stepIndex >= info.totalSteps - 1;

  audioVoice.speak(
    `${info.route.isApproximate ? 'Approximate route. ' : ''}${info.step.instruction}`,
    { priority: 'normal', minIntervalMs: 1200, force: true }
  );
}

async function handleVoiceCommand(transcript) {
  const intent = parseVoiceIntent(transcript);
  if (intent.type === 'PAUSE') {
    state.paused = true;
    audioVoice.speak('Guidance paused', { force: true });
  } else if (intent.type === 'RESUME') {
    state.paused = false;
    audioVoice.speak('Guidance resumed', { force: true });
  } else if (intent.type === 'REPEAT') {
    audioVoice.repeatLast();
  } else if (intent.type === 'CLEAR_ROUTE') {
    navManager.clearRoute();
    audioVoice.speak('Route cleared', { force: true });
  } else if (intent.type === 'NAVIGATE') {
    audioVoice.speak(`Searching route to ${intent.query}`, { force: true });
    await navManager.searchAndRoute(intent.query);
  }
}

async function loadAiModel() {
  try {
    const health = await fetch('/api/health').then((r) => r.json());
    const modelOpts = { base: 'lite_mobilenet_v2' };
    if (health.hasLocalModel && health.localModelUrl) {
      modelOpts.modelUrl = health.localModelUrl;
      els.modelStatus.textContent = 'Loading local offline COCO-SSD model...';
    } else {
      els.modelStatus.textContent = 'Loading COCO-SSD model...';
    }
    state.model = await window.cocoSsd.load(modelOpts);
    els.modelStatus.textContent = `AI Model Ready (${health.hasLocalModel ? 'Local Offline Weights' : 'Cloud'}) • 80 Object Classes`;
    appendLog('COCO-SSD object detection model loaded.');
  } catch (err) {
    els.modelStatus.textContent = `AI model load failed (${err.message}). Demo Sim still works!`;
    appendLog(`Model load error: ${err.message}`);
  }
}

function stopActiveSource() {
  if (state.rafId) {
    cancelAnimationFrame(state.rafId);
    state.rafId = null;
  }
  if (state.stream) {
    for (const track of state.stream.getTracks()) track.stop();
    state.stream = null;
  }
  els.video.pause();
  els.video.srcObject = null;
  els.video.removeAttribute('src');
  state.sourceMode = 'idle';
  state.lastDetections = [];
  riskEngine.reset();
  els.stopCamBtn.disabled = true;
  els.simToggleBtn.textContent = '🧪 Demo Sim';
}

async function startCamera() {
  audioVoice.ensureAudioContext();
  stopActiveSource();

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    appendLog('Camera API unavailable (requires localhost or HTTPS). Use Photo/Video or Demo Sim.');
    audioVoice.speak('Camera unavailable here. You can upload a photo or use Demo Simulation.', { force: true });
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 640 }, height: { ideal: 480 } },
      audio: false
    });
    state.stream = stream;
    els.video.srcObject = stream;
    await els.video.play();

    els.canvas.width = els.video.videoWidth || 640;
    els.canvas.height = els.video.videoHeight || 480;
    els.placeholder.hidden = true;
    els.stopCamBtn.disabled = false;
    state.sourceMode = 'camera';
    appendLog('Live camera started.');
    loopFrame();
  } catch (err) {
    appendLog(`Camera error: ${err.message}`);
    audioVoice.speak('Unable to access camera. Check permissions or use Demo Simulation.', { force: true });
  }
}

function startDemoSimulation() {
  audioVoice.ensureAudioContext();
  if (state.sourceMode === 'sim') {
    stopActiveSource();
    els.placeholder.hidden = false;
    return;
  }
  stopActiveSource();
  els.canvas.width = 640;
  els.canvas.height = 480;
  els.placeholder.hidden = true;
  els.stopCamBtn.disabled = false;
  els.simToggleBtn.textContent = '⏹ Stop Sim';
  state.sourceMode = 'sim';
  appendLog('Synthetic corridor simulation started (no camera needed).');
  loopFrame();
}

function handleMediaUpload(file) {
  if (!file) return;
  audioVoice.ensureAudioContext();
  stopActiveSource();

  const url = URL.createObjectURL(file);
  els.placeholder.hidden = true;
  els.stopCamBtn.disabled = false;

  if (file.type.startsWith('image/')) {
    els.uploadedImg.onload = async () => {
      els.canvas.width = Math.min(800, els.uploadedImg.naturalWidth || 640);
      els.canvas.height = Math.round(
        els.canvas.width * ((els.uploadedImg.naturalHeight || 480) / Math.max(1, els.uploadedImg.naturalWidth || 640))
      );
      state.sourceMode = 'image';
      await processSingleImage();
    };
    els.uploadedImg.src = url;
  } else if (file.type.startsWith('video/')) {
    els.video.loop = true;
    els.video.src = url;
    els.video.onloadedmetadata = () => {
      els.canvas.width = els.video.videoWidth || 640;
      els.canvas.height = els.video.videoHeight || 480;
      els.video.play();
      state.sourceMode = 'video';
      loopFrame();
    };
  }
}

async function processSingleImage() {
  ctx.drawImage(els.uploadedImg, 0, 0, els.canvas.width, els.canvas.height);
  if (state.model) {
    const t0 = performance.now();
    const preds = await state.model.detect(els.canvas, 12, state.confThreshold);
    state.inferenceMs = Math.round(performance.now() - t0);
    state.lastDetections = preds;
  }
  const decision = riskEngine.update(state.lastDetections, els.canvas.width, els.canvas.height);
  drawOverlay(decision);
  applyDecisionOutput(decision, true);
}

function drawSimulatedCorridorFrame() {
  const W = els.canvas.width;
  const H = els.canvas.height;
  state.simPhase += 0.025;

  // Perspective hallway/sidewalk background
  const skyGrad = ctx.createLinearGradient(0, 0, 0, H);
  skyGrad.addColorStop(0, '#1e293b');
  skyGrad.addColorStop(0.5, '#0f172a');
  skyGrad.addColorStop(1, '#1e293b');
  ctx.fillStyle = skyGrad;
  ctx.fillRect(0, 0, W, H);

  // Sidewalk lines
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(W * 0.5, H * 0.35);
  ctx.lineTo(0, H);
  ctx.moveTo(W * 0.5, H * 0.35);
  ctx.lineTo(W, H);
  ctx.stroke();

  // Simulated moving obstacle cycling across Center -> Right -> Left
  const cycle = (Math.sin(state.simPhase) + 1) / 2; // 0..1
  const proximity = (Math.sin(state.simPhase * 0.7) + 1) / 2; // 0..1
  const boxH = 120 + proximity * 210;
  const boxW = boxH * 0.48;
  const x = W * (0.15 + cycle * 0.55) - boxW / 2;
  const y = H * 0.62 - boxH * 0.5;

  // Stylized pedestrian silhouette
  ctx.fillStyle = '#e2e8f0';
  ctx.fillRect(x + boxW * 0.25, y + boxH * 0.22, boxW * 0.5, boxH * 0.5);
  ctx.beginPath();
  ctx.arc(x + boxW / 2, y + boxH * 0.12, boxW * 0.16, 0, Math.PI * 2);
  ctx.fill();

  // Secondary stationary bench on left
  const benchBbox = [36, H * 0.56, 130, 110];
  ctx.fillStyle = '#94a3b8';
  ctx.fillRect(benchBbox[0], benchBbox[1] + 40, benchBbox[2], 32);

  return [
    { class: 'person', score: 0.92, bbox: [x, y, boxW, boxH] },
    { class: 'bench', score: 0.84, bbox: benchBbox }
  ];
}

async function loopFrame() {
  if (state.sourceMode === 'idle' || state.sourceMode === 'image') return;

  const now = performance.now();
  const dt = Math.max(1, now - state.lastFrameAt);
  state.fps = state.fps * 0.85 + (1000 / dt) * 0.15;
  state.lastFrameAt = now;

  if (state.sourceMode === 'sim') {
    state.lastDetections = drawSimulatedCorridorFrame();
    state.inferenceMs = 4;
  } else {
    if (els.video.readyState >= 2) {
      ctx.drawImage(els.video, 0, 0, els.canvas.width, els.canvas.height);
      if (state.model && now - state.lastInferAt > 140) {
        state.lastInferAt = now;
        const t0 = performance.now();
        const preds = await state.model.detect(els.video, 10, state.confThreshold);
        state.inferenceMs = Math.round(performance.now() - t0);
        state.lastDetections = preds;
      }
    }
  }

  const decision = riskEngine.update(state.lastDetections, els.canvas.width, els.canvas.height, now);
  drawOverlay(decision);
  if (!state.paused) {
    applyDecisionOutput(decision, false);
  }

  state.rafId = requestAnimationFrame(loopFrame);
}

function drawOverlay(decision) {
  const W = els.canvas.width;
  const H = els.canvas.height;
  const showBoxes = state.appMode !== 'presentation';

  if (showBoxes) {
    // Draw Left / Center / Right corridor divider lines
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.moveTo(W * 0.34, 0);
    ctx.lineTo(W * 0.34, H);
    ctx.moveTo(W * 0.66, 0);
    ctx.lineTo(W * 0.66, H);
    ctx.stroke();
    ctx.setLineDash([]);

    for (const track of decision.tracks) {
      const [x, y, w, h] = track.bbox;
      const isFocused = !els.sequentialScanToggle.checked || (decision.scanTarget && decision.scanTarget.id === track.id);
      const color =
        track.riskLevel === 'DANGER'
          ? '#ef4444'
          : track.riskLevel === 'CAUTION'
            ? '#f59e0b'
            : '#22c55e';

      ctx.strokeStyle = color;
      ctx.lineWidth = isFocused ? 3.5 : 1.5;
      ctx.strokeRect(x, y, w, h);

      const label = `T${track.id} ${track.label} (${track.distanceMeters.toFixed(1)}m)`;
      ctx.font = 'bold 13px system-ui, sans-serif';
      const textW = ctx.measureText(label).width + 10;
      ctx.fillStyle = color;
      ctx.fillRect(x, Math.max(0, y - 22), textW, 22);
      ctx.fillStyle = '#040911';
      ctx.fillText(label, x + 5, Math.max(15, y - 6));
    }
  }
}

function updateBar(textEl, barEl, score) {
  textEl.textContent = `${score}%`;
  barEl.style.width = `${score}%`;
  barEl.className = `bar-fill ${score < 35 ? 'danger' : score < 70 ? 'caution' : 'safe'}`;
}

function applyDecisionOutput(decision, forceSpeak) {
  // Update corridor clearance bars
  updateBar(els.leftScoreText, els.leftScoreBar, decision.corridors.Left);
  updateBar(els.centerScoreText, els.centerScoreBar, decision.corridors.Center);
  updateBar(els.rightScoreText, els.rightScoreBar, decision.corridors.Right);

  // Update primary banner
  const isKannada = els.languageSelect.value === 'kn-IN';
  const spokenMsg = isKannada ? decision.messageKn : decision.messageEn;

  els.banner.className = `guidance-banner state-${decision.severity}`;
  els.actionBadge.textContent = decision.action;
  els.guidanceHeadline.textContent = spokenMsg;

  const routeHint =
    state.activeRouteInfo && decision.severity === 'safe'
      ? `Route Next: ${state.activeRouteInfo.step.instruction}`
      : `Corridors L:${decision.corridors.Left}% C:${decision.corridors.Center}% R:${decision.corridors.Right}%`;
  els.guidanceSubline.textContent = routeHint;

  // Priority Audio + Proximity Beeps (Safety overrides GPS turns)
  if (decision.severity === 'danger') {
    audioVoice.playProximityTone('danger', decision.nearestDistanceMeters);
    audioVoice.speak(spokenMsg, { priority: 'emergency', minIntervalMs: 2200, force: forceSpeak });
  } else if (decision.severity === 'caution') {
    audioVoice.playProximityTone('caution', decision.nearestDistanceMeters);
    const targetText =
      els.sequentialScanToggle.checked && decision.scanTarget && !isKannada
        ? `${decision.scanTarget.label} on ${decision.scanTarget.zone.toLowerCase()}, ${decision.scanTarget.distanceMeters.toFixed(1)} meters`
        : spokenMsg;
    audioVoice.speak(targetText, { priority: 'normal', minIntervalMs: 3200, force: forceSpeak });
  }

  // Update Research / Developer KPIs
  els.kpiFps.textContent = state.fps.toFixed(1);
  els.kpiLatency.textContent = `${state.inferenceMs} ms`;
  els.kpiDistance.textContent = decision.nearestDistanceMeters !== null ? `${decision.nearestDistanceMeters.toFixed(1)} m` : '-- m';
  els.kpiTtc.textContent = decision.minTtcSeconds !== null ? `${decision.minTtcSeconds} s` : '-- s';
  els.kpiRisk.textContent = decision.overallRisk;
  els.kpiAlerts.textContent = String(audioVoice.alertCount);

  if (decision.tracks.length === 0) {
    els.obstacleTableBody.innerHTML = '<tr><td colspan="7" class="empty-row">No obstacles currently tracked.</td></tr>';
  } else {
    els.obstacleTableBody.innerHTML = decision.tracks
      .slice(0, 8)
      .map(
        (t) => `<tr>
          <td>T${t.id}</td>
          <td>${t.label}</td>
          <td>${Math.round(t.confidence * 100)}%</td>
          <td>${t.zone}</td>
          <td>${t.distanceMeters.toFixed(1)} m</td>
          <td>${t.ttcSeconds < 90 ? `${t.ttcSeconds} s` : '--'}</td>
          <td class="pill-${t.riskLevel.toLowerCase()}">${t.riskLevel}</td>
        </tr>`
      )
      .join('');
  }

  // Keep bounded telemetry samples for report export
  if (state.telemetrySamples.length === 0 || performance.now() - state.telemetrySamples[state.telemetrySamples.length - 1].t > 1000) {
    state.telemetrySamples.push({
      t: Math.round(performance.now()),
      fps: Number(state.fps.toFixed(1)),
      inferenceMs: state.inferenceMs,
      risk: decision.overallRisk,
      action: decision.action,
      nearestM: decision.nearestDistanceMeters,
      tracksCount: decision.tracks.length
    });
    if (state.telemetrySamples.length > 300) state.telemetrySamples.shift();
  }
}

async function triggerSos() {
  audioVoice.ensureAudioContext();
  const payload = {
    location: navManager.origin,
    activeDestination: state.activeRouteInfo?.destination?.name || null,
    note: 'Emergency SOS triggered by user'
  };
  audioVoice.speak('Emergency SOS triggered. Location logged.', { priority: 'emergency', force: true });
  appendLog('SOS TRIGGERED! Logging location to server...');
  try {
    await fetch('/api/sos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
  } catch (err) {
    appendLog(`SOS log error: ${err.message}`);
  }
}

async function exportEvaluationReport() {
  const report = {
    generatedAt: new Date().toISOString(),
    appMode: state.appMode,
    language: els.languageSelect.value,
    voiceAlertsSpoken: audioVoice.alertCount,
    origin: navManager.origin,
    activeRoute: state.activeRouteInfo?.route || null,
    currentTracks: riskEngine.tracks,
    samples: state.telemetrySamples
  };

  try {
    const res = await fetch('/api/telemetry', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(report)
    });
    const out = await res.json();
    appendLog(`Evaluation report saved on server: logs/${out.file}`);
  } catch (err) {
    appendLog(`Server telemetry save error: ${err.message}`);
  }

  const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `smartguide_evaluation_${Date.now()}.json`;
  a.click();
}

// Event Listeners
els.appModeSelect.addEventListener('change', (e) => {
  state.appMode = e.target.value;
  document.body.className = `mode-${state.appMode}`;
  appendLog(`Switched App Mode -> ${state.appMode}`);
});

els.languageSelect.addEventListener('change', (e) => {
  audioVoice.setLanguage(e.target.value);
  appendLog(`Language set to ${e.target.value}`);
});

els.audioToggleBtn.addEventListener('click', () => {
  audioVoice.ensureAudioContext();
  const next = !audioVoice.audioEnabled;
  audioVoice.setAudioEnabled(next);
  els.audioToggleBtn.textContent = next ? '🔊 Audio: ON' : '🔇 Audio: OFF';
  els.audioToggleBtn.setAttribute('aria-pressed', String(next));
});

els.beepsToggle.addEventListener('change', (e) => {
  audioVoice.setBeepsEnabled(e.target.checked);
});

els.confSlider.addEventListener('input', (e) => {
  state.confThreshold = Number(e.target.value);
  els.confValue.textContent = state.confThreshold.toFixed(2);
});

els.startCamBtn.addEventListener('click', startCamera);
els.stopCamBtn.addEventListener('click', () => {
  stopActiveSource();
  els.placeholder.hidden = false;
});
els.simToggleBtn.addEventListener('click', startDemoSimulation);
els.mediaUploadInput.addEventListener('change', (e) => handleMediaUpload(e.target.files?.[0]));

els.voiceCmdBtn.addEventListener('click', () => {
  audioVoice.ensureAudioContext();
  audioVoice.startVoiceRecognition();
});
els.repeatBtn.addEventListener('click', () => audioVoice.repeatLast());
els.sosBtn.addEventListener('click', triggerSos);

els.gpsBtn.addEventListener('click', () => navManager.requestLiveGps());
els.demoGpsBtn.addEventListener('click', () => navManager.useDemoLocation());
els.clearRouteBtn.addEventListener('click', () => navManager.clearRoute());
els.prevStepBtn.addEventListener('click', () => navManager.prevStep());
els.nextStepBtn.addEventListener('click', () => navManager.nextStep());

els.routeForm.addEventListener('submit', (e) => {
  e.preventDefault();
  audioVoice.ensureAudioContext();
  navManager.searchAndRoute(els.destInput.value);
});

document.querySelectorAll('.chip[data-query]').forEach((chip) => {
  chip.addEventListener('click', () => {
    audioVoice.ensureAudioContext();
    const q = chip.getAttribute('data-query');
    els.destInput.value = q;
    navManager.searchAndRoute(q);
  });
});

els.exportReportBtn.addEventListener('click', exportEvaluationReport);

// Accessible Keyboard Shortcuts
window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
  if (e.code === 'Space') {
    e.preventDefault();
    audioVoice.startVoiceRecognition();
  } else if (e.key === 'r' || e.key === 'R') {
    audioVoice.repeatLast();
  } else if (e.key === 'F9') {
    e.preventDefault();
    triggerSos();
  }
});

// Initialize
appendLog('SmartGuide AI initialized.');
loadAiModel();
