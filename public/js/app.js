import { RiskEngine } from './riskEngine.js';
import { AudioVoiceManager, parseVoiceIntent } from './audioVoice.js';
import { GlobalNavigationManager } from './navigation.js';
import { WallDetector } from './wallDetector.js';

const els = {
  handsFreeStartBtn: document.getElementById('handsFreeStartBtn'),
  handsFreeTitle: document.getElementById('handsFreeTitle'),
  handsFreeSubtitle: document.getElementById('handsFreeSubtitle'),
  handsFreePill: document.getElementById('handsFreePill'),

  languageSelect: document.getElementById('languageSelect'),
  themeToggleBtn: document.getElementById('themeToggleBtn'),
  audioToggleBtn: document.getElementById('audioToggleBtn'),
  sosBtn: document.getElementById('sosBtn'),

  banner: document.getElementById('main-guidance'),
  actionBadge: document.getElementById('actionBadge'),
  guidanceHeadline: document.getElementById('guidanceHeadline'),
  guidanceSubline: document.getElementById('guidanceSubline'),
  voiceDialogueLine: document.getElementById('voiceDialogueLine'),
  voiceCmdBtn: document.getElementById('voiceCmdBtn'),
  repeatBtn: document.getElementById('repeatBtn'),

  modelStatus: document.getElementById('modelStatus'),
  startCamBtn: document.getElementById('startCamBtn'),
  stopCamBtn: document.getElementById('stopCamBtn'),
  previewToggleBtn: document.getElementById('previewToggleBtn'),
  mediaUploadInput: document.getElementById('mediaUploadInput'),
  simToggleBtn: document.getElementById('simToggleBtn'),

  video: document.getElementById('cameraVideo'),
  uploadedImg: document.getElementById('uploadedImage'),
  canvas: document.getElementById('overlayCanvas'),
  audioOnlyCover: document.getElementById('audioOnlyCover'),
  placeholder: document.getElementById('viewportPlaceholder'),

  leftScoreText: document.getElementById('leftScoreText'),
  leftScoreBar: document.getElementById('leftScoreBar'),
  centerScoreText: document.getElementById('centerScoreText'),
  centerScoreBar: document.getElementById('centerScoreBar'),
  rightScoreText: document.getElementById('rightScoreText'),
  rightScoreBar: document.getElementById('rightScoreBar'),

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
  nextStepBtn: document.getElementById('nextStepBtn')
};

const ctx = els.canvas.getContext('2d');
const riskEngine = new RiskEngine();
const wallDetector = new WallDetector();

const state = {
  model: null,
  sourceMode: 'idle', // 'idle' | 'camera' | 'video' | 'image' | 'sim'
  stream: null,
  rafId: null,
  paused: false,
  confThreshold: 0.45,
  lastInferAt: 0,
  lastDetections: [],
  simPhase: 0,
  activeRouteInfo: null,
  handsFreeActive: false,
  previewVisible: true,
  theme: 'dark',
  pendingDialogue: null, // null | { type: 'ASK_DESTINATION' } | { type: 'CHOOSE_DESTINATION', options }
  lastSpokenAction: 'CONTINUE',
  lastSpokenTargetId: null,
  lastSeverity: 'safe',
  lastDirectionStatus: null,
  lastDirectionSpokenAt: 0,
  safeSinceMs: 0,
  announcedSafeAfterHazard: true
};

function updateDialogueBanner(heard, reply) {
  const parts = [];
  if (heard) parts.push(`Heard: "${heard}"`);
  if (reply) parts.push(`Assistant: ${reply}`);
  if (parts.length) {
    els.voiceDialogueLine.textContent = parts.join('  →  ');
  }
}

const audioVoice = new AudioVoiceManager({
  onLog: (msg) => {
    if (msg.startsWith('TTS')) {
      const spoken = msg.replace(/^TTS \[[^\]]+\]:\s*/, '');
      updateDialogueBanner(null, spoken);
    }
  },
  onTranscript: handleVoiceCommand,
  onListeningChange: (listening) => {
    els.voiceCmdBtn.classList.toggle('btn-listening', listening);
    els.voiceCmdBtn.textContent = listening ? '🎙️ Listening...' : '🎙️ Speak Command';
  }
});

const navManager = new GlobalNavigationManager({
  canvas: els.minimapCanvas,
  onStatus: (txt) => {
    els.gpsStatusText.textContent = txt;
  },
  onChoices: renderGeocodeChoices,
  onRouteUpdate: handleRouteUpdate,
  onDirectionChange: handleDirectionUpdate
});

function getPathClearPhrase() {
  if (state.sourceMode === 'idle') return '';
  const d = riskEngine.latestDecision;
  if (!d || d.severity === 'safe') return ' Path ahead is clear.';
  return ` ${d.messageEn}`;
}

function handleDirectionUpdate(alignment) {
  if (!alignment || !state.activeRouteInfo) return;
  const info = state.activeRouteInfo;
  const labelMap = {
    ON_TRACK: 'ON TRACK — Moving in the right direction',
    ADJUST_LEFT: 'BEAR SLIGHTLY LEFT',
    ADJUST_RIGHT: 'BEAR SLIGHTLY RIGHT',
    TURN_LEFT: 'TURN LEFT toward route',
    TURN_RIGHT: 'TURN RIGHT toward route',
    WRONG_WAY: 'WRONG DIRECTION — Turn around',
    CARDINAL: `Head ${alignment.cardinal} (${alignment.targetBearing}°)`
  };
  els.nextTurnText.textContent = labelMap[alignment.status] || alignment.spokenPrompt;
  const mins = Math.max(1, Math.round(alignment.distMeters / 72));
  els.routeMetaText.textContent = `${info.destination.shortName} • ${alignment.distMeters}m (~${mins} min) • Target ${alignment.targetBearing}°`;

  const now = performance.now();
  const changed = alignment.status !== state.lastDirectionStatus;
  if (
    alignment.status !== 'CARDINAL' &&
    (changed || now - state.lastDirectionSpokenAt > 7500) &&
    (!riskEngine.latestDecision || riskEngine.latestDecision.severity !== 'danger')
  ) {
    state.lastDirectionStatus = alignment.status;
    state.lastDirectionSpokenAt = now;
    audioVoice.speak(`${alignment.spokenPrompt}${getPathClearPhrase()}`, {
      priority: 'normal',
      minIntervalMs: 4500
    });
  }
}

function renderGeocodeChoices(choices) {
  els.geocodeChoices.innerHTML = '';
  if (!choices || choices.length === 0) {
    els.geocodeChoices.hidden = true;
    return;
  }
  els.geocodeChoices.hidden = false;
  choices.forEach((item, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'geocode-item';
    btn.textContent = `Option ${idx + 1}: ${item.name}`;
    btn.addEventListener('click', () => {
      state.pendingDialogue = null;
      els.geocodeChoices.hidden = true;
      navManager.routeTo(item);
    });
    els.geocodeChoices.appendChild(btn);
  });
}

function handleRouteUpdate(info) {
  state.activeRouteInfo = info;
  if (!info) {
    state.lastDirectionStatus = null;
    els.nextTurnText.textContent = 'No active route';
    els.routeMetaText.textContent = 'Say "Navigate" or "Take me to [place]", then ask "Am I going the right way?"';
    els.prevStepBtn.disabled = true;
    els.nextStepBtn.disabled = true;
    return;
  }

  navManager.startCompass();
  const alignment = navManager.getDirectionAlignment();
  const mins = Math.max(1, Math.round(info.route.durationSeconds / 60));
  const approxTag = info.route.isApproximate ? ' (Approximate)' : '';

  els.nextTurnText.textContent = alignment ? alignment.spokenPrompt : info.step.instruction;
  els.routeMetaText.textContent = `${info.destination.shortName} • ${info.route.distanceMeters}m (~${mins} min)${approxTag}`;
  els.prevStepBtn.disabled = info.stepIndex <= 0;
  els.nextStepBtn.disabled = info.stepIndex >= info.totalSteps - 1;

  // Blind-first direction + path clearance guidance instead of street-name clutter
  const dirText = alignment ? alignment.spokenPrompt : info.step.instruction;
  const spoken =
    info.stepIndex === 0
      ? `Route to ${info.destination.shortName}, ${info.route.distanceMeters} meters. ${dirText}${getPathClearPhrase()}`
      : `${dirText}${getPathClearPhrase()}`;

  audioVoice.speak(spoken, { priority: 'high', minIntervalMs: 1000, force: true });
}

async function interactiveNavigateSearch(query) {
  audioVoice.speak(`Searching for ${query}.`, { priority: 'high', force: true });
  const candidates = await navManager.searchCandidates(query);

  if (candidates.length === 0) {
    audioVoice.speak(`Sorry, I could not find ${query}. Say another place name.`, { priority: 'high', force: true });
    state.pendingDialogue = { type: 'ASK_DESTINATION' };
    return;
  }

  if (candidates.length === 1) {
    state.pendingDialogue = null;
    renderGeocodeChoices([]);
    await navManager.routeTo(candidates[0]);
    return;
  }

  // Interactive multiple-choice prompt by voice!
  renderGeocodeChoices(candidates);
  state.pendingDialogue = { type: 'CHOOSE_DESTINATION', options: candidates };
  const promptParts = candidates.map((c, idx) => `Option ${idx + 1}: ${c.shortName}`);
  audioVoice.speak(
    `I found ${candidates.length} places. ${promptParts.join('. ')}. Say option 1, option 2, or nearest.`,
    { priority: 'high', force: true }
  );
}

function tryResolveChoiceFromSpeech(transcript) {
  const lower = transcript.toLowerCase();
  if (!state.pendingDialogue || state.pendingDialogue.type !== 'CHOOSE_DESTINATION') {
    return false;
  }
  const opts = state.pendingDialogue.options;

  if (/\b(cancel|stop|never mind)\b/.test(lower)) {
    state.pendingDialogue = null;
    renderGeocodeChoices([]);
    audioVoice.speak('Destination selection cancelled.', { priority: 'high', force: true });
    return true;
  }

  let idx = -1;
  if (/\b(nearest|closest|1|one|first|option 1|option one)\b/.test(lower)) idx = 0;
  else if (/\b(2|two|second|option 2|option two)\b/.test(lower)) idx = 1;
  else if (/\b(3|three|third|option 3|option three)\b/.test(lower)) idx = 2;

  if (idx >= 0 && idx < opts.length) {
    const chosen = opts[idx];
    state.pendingDialogue = null;
    renderGeocodeChoices([]);
    navManager.routeTo(chosen);
    return true;
  }
  return false;
}

async function handleVoiceCommand(transcript) {
  updateDialogueBanner(transcript, null);

  if (tryResolveChoiceFromSpeech(transcript)) {
    return;
  }

  const intent = parseVoiceIntent(transcript);
  const isKannada = els.languageSelect.value === 'kn-IN';

  // If the assistant asked "Where would you like to go?" and they spoke a place directly
  if (state.pendingDialogue?.type === 'ASK_DESTINATION' && intent.type === 'NAVIGATE') {
    state.pendingDialogue = null;
    await interactiveNavigateSearch(intent.query);
    return;
  }

  // Clear pending destination prompt if user switches to a different explicit command
  if (intent.type !== 'START_NAV') {
    state.pendingDialogue = null;
  }

  if (intent.type === 'SOS') {
    await triggerSos();
  } else if (intent.type === 'HELP') {
    audioVoice.speak(
      'You can say start live cam, stop live cam, navigate, is the traffic free, or next step.',
      { priority: 'high', force: true }
    );
  } else if (intent.type === 'SET_LANG') {
    els.languageSelect.value = intent.lang;
    audioVoice.setLanguage(intent.lang);
    audioVoice.speak(
      intent.lang === 'kn-IN' ? 'ಕನ್ನಡ ಭಾಷೆ ಆಯ್ಕೆಯಾಗಿದೆ.' : 'English language selected.',
      { priority: 'high', force: true }
    );
  } else if (intent.type === 'HIDE_PREVIEW') {
    setPreviewVisible(false);
    audioVoice.speak('Camera preview hidden. Audio detection remains active.', { priority: 'high', force: true });
  } else if (intent.type === 'SHOW_PREVIEW') {
    setPreviewVisible(true);
    audioVoice.speak('Camera preview shown.', { priority: 'high', force: true });
  } else if (intent.type === 'THEME') {
    applyTheme(intent.theme);
    audioVoice.speak(`${intent.theme} theme enabled.`, { priority: 'high', force: true });
  } else if (intent.type === 'START_CAMERA') {
    const started = await startCamera({ quietError: true });
    audioVoice.speak(
      started ? 'Live camera started.' : 'Camera unavailable. Say start simulation instead.',
      { priority: 'high', force: true }
    );
  } else if (intent.type === 'STOP_CAMERA') {
    stopActiveSource();
    els.placeholder.hidden = false;
    audioVoice.speak('Live camera stopped.', { priority: 'high', force: true });
  } else if (intent.type === 'START_SIM') {
    if (state.sourceMode !== 'sim') startDemoSimulation();
    audioVoice.speak('Simulation started.', { priority: 'high', force: true });
  } else if (intent.type === 'STOP_SIM') {
    stopActiveSource();
    els.placeholder.hidden = false;
    audioVoice.speak('Simulation stopped.', { priority: 'high', force: true });
  } else if (intent.type === 'YES_NO') {
    const active = state.sourceMode !== 'idle';
    const answer = riskEngine.answerYesNoQuestion(intent.question, active, isKannada);
    audioVoice.speak(answer, { priority: 'high', force: true });
  } else if (intent.type === 'SCAN') {
    const active = state.sourceMode !== 'idle';
    const msg = active
      ? riskEngine.describeSceneCalm(isKannada)
      : 'Camera is off. Say start live cam first.';
    audioVoice.speak(msg, { priority: 'high', force: true });
  } else if (intent.type === 'CHECK_DIRECTION') {
    const alignment = navManager.getDirectionAlignment();
    if (!alignment) {
      state.pendingDialogue = { type: 'ASK_DESTINATION' };
      audioVoice.speak(
        `No destination set.${getPathClearPhrase()} Where would you like to go?`,
        { priority: 'high', force: true }
      );
    } else if (alignment.isRightDirection === true) {
      audioVoice.speak(
        `Yes, you are moving in the right direction.${getPathClearPhrase()}`,
        { priority: 'high', force: true }
      );
    } else if (alignment.isRightDirection === false) {
      audioVoice.speak(
        `No. ${alignment.spokenPrompt}${getPathClearPhrase()}`,
        { priority: 'high', force: true }
      );
    } else {
      audioVoice.speak(
        `${alignment.spokenPrompt}${getPathClearPhrase()}`,
        { priority: 'high', force: true }
      );
    }
  } else if (intent.type === 'START_NAV') {
    state.pendingDialogue = { type: 'ASK_DESTINATION' };
    audioVoice.speak(
      'Where would you like to go? Say a place name, or say nearest hospital or bus stop.',
      { priority: 'high', force: true }
    );
  } else if (intent.type === 'NEXT_STEP') {
    if (!state.activeRouteInfo) {
      state.pendingDialogue = { type: 'ASK_DESTINATION' };
      audioVoice.speak('No active route. Where would you like to go?', { priority: 'high', force: true });
    } else if (navManager.currentStepIndex >= navManager.route.steps.length - 1) {
      audioVoice.speak('You have reached the final step. Say clear route or a new place.', { priority: 'high', force: true });
    } else {
      navManager.nextStep();
    }
  } else if (intent.type === 'PREV_STEP') {
    if (!state.activeRouteInfo) {
      audioVoice.speak('No active route.', { priority: 'high', force: true });
    } else {
      navManager.prevStep();
    }
  } else if (intent.type === 'HOW_FAR') {
    const rem = navManager.getRemainingSummary();
    if (!rem) {
      audioVoice.speak('No active route right now. Say navigate to start.', { priority: 'high', force: true });
    } else {
      audioVoice.speak(
        `About ${rem.remainingMeters} meters left to ${rem.destinationName}, around ${rem.remainingMinutes} minutes walking.`,
        { priority: 'high', force: true }
      );
    }
  } else if (intent.type === 'OVERVIEW') {
    const rem = navManager.getRemainingSummary();
    if (!rem) {
      audioVoice.speak('No active route right now.', { priority: 'high', force: true });
    } else {
      const nextPart = rem.nextStep ? ` Then, ${rem.nextStep.instruction}.` : '';
      audioVoice.speak(
        `${rem.stepsLeft} steps left. Current: ${rem.currentStep.instruction}.${nextPart}`,
        { priority: 'high', force: true }
      );
    }
  } else if (intent.type === 'WHERE_TO_GO') {
    const alignment = navManager.getDirectionAlignment();
    if (alignment) {
      audioVoice.speak(
        `${alignment.spokenPrompt}${getPathClearPhrase()}`,
        { priority: 'high', force: true }
      );
    } else {
      state.pendingDialogue = { type: 'ASK_DESTINATION' };
      audioVoice.speak(
        'Where would you like to go? Say a place name, or say nearest hospital.',
        { priority: 'high', force: true }
      );
    }
  } else if (intent.type === 'PAUSE') {
    state.paused = true;
    audioVoice.speak('Guidance paused. Say resume when ready.', { priority: 'high', force: true });
  } else if (intent.type === 'RESUME') {
    state.paused = false;
    audioVoice.speak('Guidance resumed.', { priority: 'high', force: true });
  } else if (intent.type === 'REPEAT') {
    audioVoice.repeatLast();
  } else if (intent.type === 'CLEAR_ROUTE') {
    navManager.clearRoute();
    audioVoice.speak('Navigation cancelled.', { priority: 'high', force: true });
  } else if (intent.type === 'NAVIGATE') {
    await interactiveNavigateSearch(intent.query);
  }
}

async function loadAiModel() {
  try {
    const health = await fetch('/api/health').then((r) => r.json());
    const modelOpts = { base: 'lite_mobilenet_v2' };
    if (health.hasLocalModel && health.localModelUrl) {
      modelOpts.modelUrl = health.localModelUrl;
    }
    state.model = await window.cocoSsd.load(modelOpts);
    els.modelStatus.textContent = `AI Ready (${health.hasLocalModel ? 'Offline Local Weights' : 'Cloud'}) • 80 Object Classes`;
  } catch (err) {
    els.modelStatus.textContent = `AI model load failed (${err.message}). Demo Sim still works.`;
  }
}

function applyTheme(theme) {
  const next = theme === 'light' ? 'light' : 'dark';
  state.theme = next;
  document.documentElement.setAttribute('data-theme', next);
  try {
    localStorage.setItem('smartguide.theme', next);
  } catch (_e) {
    // ignore storage limits
  }
  els.themeToggleBtn.textContent = next === 'light' ? '🌙 Dark' : '☀️ Light';
  els.themeToggleBtn.setAttribute('aria-pressed', String(next === 'light'));
}

function syncViewportVisibility() {
  const isIdle = state.sourceMode === 'idle';
  els.placeholder.hidden = !isIdle;
  els.audioOnlyCover.hidden = isIdle || state.previewVisible;
  els.canvas.hidden = !isIdle && !state.previewVisible;
}

function setPreviewVisible(visible) {
  state.previewVisible = Boolean(visible);
  els.previewToggleBtn.textContent = state.previewVisible ? '👁️ Preview: ON' : '🙈 Preview: OFF';
  els.previewToggleBtn.setAttribute('aria-pressed', String(state.previewVisible));
  syncViewportVisibility();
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
  state.lastCocoPreds = [];
  riskEngine.reset();
  wallDetector.reset();
  els.stopCamBtn.disabled = true;
  els.simToggleBtn.textContent = '🧪 Demo Sim';
  syncViewportVisibility();
}

async function startCamera({ quietError = false } = {}) {
  audioVoice.ensureAudioContext();
  stopActiveSource();

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    if (!quietError) {
      audioVoice.speak('Camera unavailable here. Say start simulation instead.', { force: true });
    }
    return false;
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
    els.stopCamBtn.disabled = false;
    state.sourceMode = 'camera';
    syncViewportVisibility();
    loopFrame();
    return true;
  } catch (_err) {
    if (!quietError) {
      audioVoice.speak('Unable to access camera. Say start simulation instead.', { force: true });
    }
    return false;
  }
}

function startDemoSimulation() {
  audioVoice.ensureAudioContext();
  if (state.sourceMode === 'sim') {
    stopActiveSource();
    return;
  }
  stopActiveSource();
  els.canvas.width = 640;
  els.canvas.height = 480;
  els.stopCamBtn.disabled = false;
  els.simToggleBtn.textContent = '⏹ Stop Sim';
  state.sourceMode = 'sim';
  syncViewportVisibility();
  loopFrame();
}

function handleMediaUpload(file) {
  if (!file) return;
  audioVoice.ensureAudioContext();
  stopActiveSource();

  const url = URL.createObjectURL(file);
  els.stopCamBtn.disabled = false;

  if (file.type.startsWith('image/')) {
    els.uploadedImg.onload = async () => {
      els.canvas.width = Math.min(800, els.uploadedImg.naturalWidth || 640);
      els.canvas.height = Math.round(
        els.canvas.width * ((els.uploadedImg.naturalHeight || 480) / Math.max(1, els.uploadedImg.naturalWidth || 640))
      );
      state.sourceMode = 'image';
      syncViewportVisibility();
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
      syncViewportVisibility();
      loopFrame();
    };
  }
}

async function processSingleImage() {
  ctx.drawImage(els.uploadedImg, 0, 0, els.canvas.width, els.canvas.height);
  let cocoPreds = [];
  if (state.model) {
    cocoPreds = await state.model.detect(els.canvas, 12, state.confThreshold);
  }
  const walls = wallDetector.detectSingleImage(els.canvas, els.canvas.width, els.canvas.height, cocoPreds);
  state.lastDetections = [...cocoPreds, ...walls];
  const decision = riskEngine.update(state.lastDetections, els.canvas.width, els.canvas.height);
  drawOverlay(decision);
  applyDecisionOutput(decision, true);
}

function drawSimulatedCorridorFrame() {
  const W = els.canvas.width;
  const H = els.canvas.height;
  state.simPhase += 0.025;

  const skyGrad = ctx.createLinearGradient(0, 0, 0, H);
  skyGrad.addColorStop(0, '#1e293b');
  skyGrad.addColorStop(0.5, '#0f172a');
  skyGrad.addColorStop(1, '#1e293b');
  ctx.fillStyle = skyGrad;
  ctx.fillRect(0, 0, W, H);

  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(W * 0.5, H * 0.35);
  ctx.lineTo(0, H);
  ctx.moveTo(W * 0.5, H * 0.35);
  ctx.lineTo(W, H);
  ctx.stroke();

  const cycle = (Math.sin(state.simPhase) + 1) / 2;
  const proximity = (Math.sin(state.simPhase * 0.7) + 1) / 2;
  const boxH = 120 + proximity * 210;
  const boxW = boxH * 0.48;
  const x = W * (0.15 + cycle * 0.55) - boxW / 2;
  const y = H * 0.62 - boxH * 0.5;

  ctx.fillStyle = '#e2e8f0';
  ctx.fillRect(x + boxW * 0.25, y + boxH * 0.22, boxW * 0.5, boxH * 0.5);
  ctx.beginPath();
  ctx.arc(x + boxW / 2, y + boxH * 0.12, boxW * 0.16, 0, Math.PI * 2);
  ctx.fill();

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
  if (state.sourceMode === 'sim') {
    state.lastDetections = drawSimulatedCorridorFrame();
  } else if (els.video.readyState >= 2) {
    if (state.previewVisible) {
      ctx.drawImage(els.video, 0, 0, els.canvas.width, els.canvas.height);
    }
    if (now - state.lastInferAt > 140) {
      state.lastInferAt = now;
      let cocoPreds = state.lastCocoPreds || [];
      if (state.model) {
        cocoPreds = await state.model.detect(els.video, 10, state.confThreshold);
        state.lastCocoPreds = cocoPreds;
      }
      const walls = wallDetector.detect(els.video, els.canvas.width, els.canvas.height, cocoPreds);
      state.lastDetections = [...cocoPreds, ...walls];
    }
  }

  const decision = riskEngine.update(state.lastDetections, els.canvas.width, els.canvas.height, now);
  if (state.previewVisible) {
    drawOverlay(decision);
  }
  if (!state.paused) {
    applyDecisionOutput(decision, false);
  }

  state.rafId = requestAnimationFrame(loopFrame);
}

function drawOverlay(decision) {
  const W = els.canvas.width;
  const H = els.canvas.height;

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
    const isFocused = decision.scanTarget && decision.scanTarget.id === track.id;
    const color =
      track.riskLevel === 'DANGER'
        ? '#ef4444'
        : track.riskLevel === 'CAUTION'
          ? '#f59e0b'
          : '#22c55e';

    ctx.strokeStyle = color;
    ctx.lineWidth = isFocused ? 3.5 : 1.5;
    ctx.strokeRect(x, y, w, h);

    const label = `${track.label} (${track.distanceMeters.toFixed(1)}m)`;
    ctx.font = 'bold 13px system-ui, sans-serif';
    const textW = ctx.measureText(label).width + 10;
    ctx.fillStyle = color;
    ctx.fillRect(x, Math.max(0, y - 22), textW, 22);
    ctx.fillStyle = '#040911';
    ctx.fillText(label, x + 5, Math.max(15, y - 6));
  }
}

function updateBar(textEl, barEl, score) {
  textEl.textContent = `${score}%`;
  barEl.style.width = `${score}%`;
  barEl.className = `bar-fill ${score < 35 ? 'danger' : score < 70 ? 'caution' : 'safe'}`;
}

function applyDecisionOutput(decision, forceSpeak) {
  updateBar(els.leftScoreText, els.leftScoreBar, decision.corridors.Left);
  updateBar(els.centerScoreText, els.centerScoreBar, decision.corridors.Center);
  updateBar(els.rightScoreText, els.rightScoreBar, decision.corridors.Right);

  const isKannada = els.languageSelect.value === 'kn-IN';
  const spokenMsg = isKannada ? decision.messageKn : decision.messageEn;

  els.banner.className = `guidance-banner state-${decision.severity}`;
  els.actionBadge.textContent = decision.action;
  els.guidanceHeadline.textContent = spokenMsg;

  const routeHint =
    state.activeRouteInfo && decision.severity === 'safe'
      ? `Route Next: ${state.activeRouteInfo.step.instruction}`
      : `Path Clearance — Left ${decision.corridors.Left}% | Center ${decision.corridors.Center}% | Right ${decision.corridors.Right}%`;
  els.guidanceSubline.textContent = routeHint;

  // Calm, non-clumped audio pacing: speak only on state change or comfortable intervals
  const now = performance.now();
  const topTargetId = decision.scanTarget ? decision.scanTarget.id : null;
  const actionChanged = decision.action !== state.lastSpokenAction;
  const targetChanged = topTargetId !== null && topTargetId !== state.lastSpokenTargetId;

  if (decision.severity === 'danger') {
    state.safeSinceMs = 0;
    state.announcedSafeAfterHazard = false;
    audioVoice.playProximityTone('danger', decision.nearestDistanceMeters);
    const shouldSpeakDanger = forceSpeak || actionChanged || state.lastSeverity !== 'danger';
    const spoke = audioVoice.speak(spokenMsg, {
      priority: 'emergency',
      minIntervalMs: shouldSpeakDanger ? 1800 : 3800,
      force: forceSpeak
    });
    if (spoke) {
      state.lastSpokenAction = decision.action;
      state.lastSpokenTargetId = topTargetId;
    }
  } else if (decision.severity === 'caution') {
    state.safeSinceMs = 0;
    state.announcedSafeAfterHazard = false;
    audioVoice.playProximityTone('caution', decision.nearestDistanceMeters);
    const shouldSpeakCaution = forceSpeak || actionChanged || targetChanged || state.lastSeverity === 'safe';
    const spoke = audioVoice.speak(spokenMsg, {
      priority: 'normal',
      minIntervalMs: shouldSpeakCaution ? 4200 : 7500,
      force: forceSpeak
    });
    if (spoke) {
      state.lastSpokenAction = decision.action;
      state.lastSpokenTargetId = topTargetId;
    }
  } else {
    if (!state.safeSinceMs) state.safeSinceMs = now;
    if (!state.announcedSafeAfterHazard && now - state.safeSinceMs > 1200) {
      const clearMsg = isKannada ? 'ದಾರಿ ಸ್ಪಷ್ಟವಾಗಿದೆ.' : 'Path clear.';
      if (audioVoice.speak(clearMsg, { priority: 'normal', minIntervalMs: 3000 })) {
        state.announcedSafeAfterHazard = true;
        state.lastSpokenAction = 'CONTINUE';
        state.lastSpokenTargetId = null;
      }
    }
  }
  state.lastSeverity = decision.severity;
}

async function triggerSos() {
  audioVoice.ensureAudioContext();
  const payload = {
    location: navManager.origin,
    activeDestination: state.activeRouteInfo?.destination?.name || null,
    note: 'Emergency SOS triggered by user'
  };
  audioVoice.speak('Emergency SOS triggered. Your location is saved.', { priority: 'emergency', force: true });
  try {
    await fetch('/api/sos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
  } catch (_err) {
    // ignore offline error
  }
}

async function toggleHandsFreeMode() {
  audioVoice.ensureAudioContext();
  state.handsFreeActive = !state.handsFreeActive;

  els.handsFreeStartBtn.setAttribute('aria-pressed', String(state.handsFreeActive));
  els.handsFreePill.textContent = state.handsFreeActive ? 'ON' : 'OFF';

  if (!state.handsFreeActive) {
    els.handsFreeTitle.textContent = 'Tap Anywhere Here Once for Hands-Free Blind Mode';
    els.handsFreeSubtitle.textContent = 'Turns on continuous voice conversation — say "Start live cam", "Take me to...", or "Is the traffic free?"';
    audioVoice.setHandsFree(false);
    audioVoice.speak('Hands-free mode turned off.', { priority: 'high', force: true });
    return;
  }

  els.handsFreeTitle.textContent = 'Hands-Free Blind Mode Active (Tap to Turn Off)';
  els.handsFreeSubtitle.textContent = 'Listening continuously. Say "Start live cam", "Navigate", or ask "Is the traffic free?"';

  if (!navManager.origin) {
    navManager.requestLiveGps();
  }
  navManager.startCompass();

  audioVoice.setHandsFree(true);
  const welcome =
    els.languageSelect.value === 'kn-IN'
      ? 'ಸ್ಮಾರ್ಟ್ ಗೈಡ್ ಸಿದ್ಧವಾಗಿದೆ. ಸ್ಟಾರ್ಟ್ ಲೈವ್ ಕ್ಯಾಮ್ ಅಥವಾ ಎಲ್ಲಿಗೆ ಹೋಗಬೇಕು ಎಂದು ಹೇಳಿ.'
      : 'Voice mode active. Say start live cam, navigate, or ask a question.';
  audioVoice.speak(welcome, { priority: 'high', force: true });
}

// Event Listeners
els.handsFreeStartBtn.addEventListener('click', toggleHandsFreeMode);

document.body.addEventListener('click', (e) => {
  if (state.handsFreeActive) return;
  if (e.target.closest('button, input, select, label, a, #main-guidance')) return;
  toggleHandsFreeMode();
});

els.banner.addEventListener('click', (e) => {
  if (e.target.closest('button')) return;
  if (!state.handsFreeActive) {
    toggleHandsFreeMode();
  } else {
    audioVoice.ensureAudioContext();
    audioVoice.startVoiceRecognition();
  }
});

els.languageSelect.addEventListener('change', (e) => {
  audioVoice.setLanguage(e.target.value);
});

els.themeToggleBtn.addEventListener('click', () => {
  applyTheme(state.theme === 'dark' ? 'light' : 'dark');
});

els.previewToggleBtn.addEventListener('click', () => {
  setPreviewVisible(!state.previewVisible);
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

els.startCamBtn.addEventListener('click', () => startCamera());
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

try {
  const savedTheme = localStorage.getItem('smartguide.theme');
  if (savedTheme === 'light' || savedTheme === 'dark') applyTheme(savedTheme);
} catch (_e) {
  // ignore
}

loadAiModel();
