import { loadSettings, saveSettings, sanitizeNickname, sanitizePhoneNumber, sanitizeContactName } from './storageSettings.js';
import { extractNicknameCandidate, checkLocalSpeechSupport, installLocalSpeechPack } from './wakeWord.js';
import { AudioVoiceManager, PRIORITY, parseVoiceIntent, parseBestIntent } from './audioVoice.js';
import { RiskEngine } from './riskEngine.js';
import { MotionDetector } from './motionDetector.js';
import { WallDetector } from './wallDetector.js';
import { SceneSegmenter } from './sceneSegmentation.js';
import { GlobalNavigationManager } from './navigation.js';

const AppState = {
  FIRST_TIME_SETUP: 'FIRST_TIME_SETUP',
  IDLE: 'IDLE',
  WAKE_DETECTED: 'WAKE_DETECTED',
  LISTENING: 'LISTENING',
  PROCESSING: 'PROCESSING',
  NAVIGATION_ACTIVE: 'NAVIGATION_ACTIVE',
  OBSTACLE_ACTIVE: 'OBSTACLE_ACTIVE',
  PRIVACY_MODE: 'PRIVACY_MODE',
  PAUSED: 'PAUSED',
  ERROR: 'ERROR'
};

const els = {
  privacyModeBtn: document.getElementById('privacyModeBtn'),
  settingsToggleBtn: document.getElementById('settingsToggleBtn'),
  themeToggleBtn: document.getElementById('themeToggleBtn'),
  sosBtn: document.getElementById('sosBtn'),

  setupSection: document.getElementById('setupSection'),
  fullVoiceSetupBtn: document.getElementById('fullVoiceSetupBtn'),
  skipSetupBtn: document.getElementById('skipSetupBtn'),
  setupStatusText: document.getElementById('setupStatusText'),
  setupLanguageSelect: document.getElementById('setupLanguageSelect'),
  testVoiceBtn: document.getElementById('testVoiceBtn'),
  speechPrivacyDisclosure: document.getElementById('speechPrivacyDisclosure'),
  permMicStatus: document.getElementById('permMicStatus'),
  permCamStatus: document.getElementById('permCamStatus'),
  permLocStatus: document.getElementById('permLocStatus'),
  permCallStatus: document.getElementById('permCallStatus'),
  requestPermsBtn: document.getElementById('requestPermsBtn'),
  installSpeechPackBtn: document.getElementById('installSpeechPackBtn'),
  setupOnlineSpeechCheck: document.getElementById('setupOnlineSpeechCheck'),
  voiceNicknameBtn: document.getElementById('voiceNicknameBtn'),
  nicknameInput: document.getElementById('nicknameInput'),
  confirmNicknameBtn: document.getElementById('confirmNicknameBtn'),
  setupEmergencyNameInput: document.getElementById('setupEmergencyNameInput'),
  setupEmergencyPhoneInput: document.getElementById('setupEmergencyPhoneInput'),
  setupAllowCallCheck: document.getElementById('setupAllowCallCheck'),
  saveSetupEmergencyBtn: document.getElementById('saveSetupEmergencyBtn'),

  settingsPanel: document.getElementById('settingsPanel'),
  closeSettingsBtn: document.getElementById('closeSettingsBtn'),
  speechToggle: document.getElementById('speechToggle'),
  soundCuesToggle: document.getElementById('soundCuesToggle'),
  vibrationToggle: document.getElementById('vibrationToggle'),
  segmentationToggle: document.getElementById('segmentationToggle'),
  onlineSpeechToggle: document.getElementById('onlineSpeechToggle'),
  allowEmergencyCallToggle: document.getElementById('allowEmergencyCallToggle'),
  settingsEmergencyNameInput: document.getElementById('settingsEmergencyNameInput'),
  settingsEmergencyPhoneInput: document.getElementById('settingsEmergencyPhoneInput'),
  saveSettingsEmergencyBtn: document.getElementById('saveSettingsEmergencyBtn'),
  languageSelect: document.getElementById('languageSelect'),
  reopenSetupBtn: document.getElementById('reopenSetupBtn'),

  appStateBadge: document.getElementById('appStateBadge'),
  motionBadge: document.getElementById('motionBadge'),
  nicknameBadge: document.getElementById('nicknameBadge'),
  speechModeBadge: document.getElementById('speechModeBadge'),
  networkBadge: document.getElementById('networkBadge'),

  handsFreeStartBtn: document.getElementById('handsFreeStartBtn'),
  handsFreeTitle: document.getElementById('handsFreeTitle'),
  handsFreeSubtitle: document.getElementById('handsFreeSubtitle'),
  handsFreePill: document.getElementById('handsFreePill'),

  banner: document.getElementById('main-guidance'),
  actionBadge: document.getElementById('actionBadge'),
  guidanceHeadline: document.getElementById('guidanceHeadline'),
  guidanceSubline: document.getElementById('guidanceSubline'),
  assistantReplyLine: document.getElementById('assistantReplyLine'),
  voiceCmdBtn: document.getElementById('voiceCmdBtn'),
  repeatBtn: document.getElementById('repeatBtn'),
  stopSpeakingBtn: document.getElementById('stopSpeakingBtn'),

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
  sceneSummaryLine: document.getElementById('sceneSummaryLine'),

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
const motionDetector = new MotionDetector();
const wallDetector = new WallDetector();
const sceneSegmenter = new SceneSegmenter();

let settings = loadSettings();

const state = {
  appState: AppState.IDLE,
  cocoModel: null,
  cocoBusy: false,
  sourceMode: 'idle', // 'idle' | 'camera' | 'video' | 'image' | 'sim'
  stream: null,
  rafId: null,
  cameraStarting: false,
  paused: false,
  privacyMode: false,
  previewVisible: true,

  lastCocoInferAt: 0,
  lastSegInferAt: 0,
  lastSimInferAt: 0,
  lastCocoPreds: [],
  lastDetections: [],
  simPhase: 0,
  isSearchingRoute: false,
  routeStartedAt: 0,
  routeAnnounceUntilMs: 0,
  motionPermRequested: false,

  activeRouteInfo: null,
  pendingDialogue: null, // null | { type: 'ASK_DESTINATION' } | { type: 'CHOOSE_DESTINATION', options, createdAt }
  pendingNavPrompt: null, // deferred turn/arrival prompt when danger interrupted
  setupStep: null, // null | 'AWAIT_NICKNAME' | 'CONFIRM_NICKNAME'
  setupRetries: 0,
  pendingNickname: '',
  welcomedReturningUser: false,

  lastSpokenAction: 'CONTINUE',
  lastSpokenTargetId: null,
  lastSpokenObstacleKey: '',
  lastSpokenObstacleDist: null,
  lastFeedbackSeverity: 'safe',
  lastFeedbackTargetId: null,
  lastUserCommandAt: 0,
  lastSeverity: 'safe',
  lastDirectionStatus: null,
  lastDirectionSpokenAt: 0,
  pendingDirStatus: null,
  pendingDirSince: 0,
  lastBlockedSpokenAt: 0,
  safeSinceMs: 0,
  announcedSafeAfterHazard: true
};

function ensureMotionPermissionFromGesture() {
  if (state.motionPermRequested) return;
  state.motionPermRequested = true;
  // Must be triggered synchronously inside a direct user tap handler on iOS Safari/Chrome
  motionDetector.requestPermission().then((res) => {
    if (res === 'denied') state.motionPermRequested = false;
  });
}

function setAppState(nextState) {
  state.appState = nextState;
  els.appStateBadge.textContent = nextState;
}

function syncDerivedState() {
  if (!settings.setupCompleted || !settings.nickname) {
    setAppState(AppState.FIRST_TIME_SETUP);
  } else if (state.privacyMode) {
    setAppState(AppState.PRIVACY_MODE);
  } else if (state.paused) {
    setAppState(AppState.PAUSED);
  } else if (state.activeRouteInfo) {
    setAppState(AppState.NAVIGATION_ACTIVE);
  } else if (state.sourceMode !== 'idle') {
    setAppState(AppState.OBSTACLE_ACTIVE);
  } else {
    setAppState(AppState.IDLE);
  }
}

const audioVoice = new AudioVoiceManager({
  onCommand: (cmdText) => handleVoiceCommand(cmdText),
  onSetupSpeech: (spokenText) => handleSetupVoiceResponse(spokenText),
  onSetupNoSpeech: () => handleSetupNoSpeech(),
  onWakeDetected: () => setAppState(AppState.WAKE_DETECTED),
  onWakeRejected: (heardText) => {
    const snippet = heardText ? `Heard "${heardText}". ` : '';
    els.assistantReplyLine.textContent = `${snippet}Say "${settings.nickname}" first, or tap Speak Command.`;
  },
  onListeningChange: (listening) => {
    els.voiceCmdBtn.classList.toggle('btn-listening', listening);
    els.voiceCmdBtn.textContent = listening ? '🎙️ Listening...' : '🎙️ Speak Command';
    if (!state.privacyMode) {
      els.handsFreePill.textContent = listening ? 'LISTENING' : (audioVoice.handsFreeEnabled ? 'ACTIVE' : 'IDLE');
    }
    if (listening && !state.setupStep) {
      setAppState(AppState.LISTENING);
    } else if (!listening && state.appState === AppState.LISTENING) {
      syncDerivedState();
    }
  },
  onSpeechStatus: (spoken) => {
    els.assistantReplyLine.textContent = `Last spoken: ${spoken}`;
  },
  onSpeechError: (errType) => {
    if (errType === 'permission-denied') {
      els.permMicStatus.textContent = 'Denied — retry in browser permissions';
      setAppState(AppState.ERROR);
    } else if (errType === 'network') {
      setAppState(AppState.ERROR);
    }
  }
});

const navManager = new GlobalNavigationManager({
  canvas: els.minimapCanvas,
  onStatus: (txt) => {
    els.gpsStatusText.textContent = txt;
  },
  onChoices: renderGeocodeChoices,
  onRouteUpdate: handleRouteUpdate,
  onDirectionChange: handleDirectionUpdate,
  onApproachingTurn: handleApproachingTurn,
  onArrived: handleArrived,
  onRerouting: handleRerouting
});

function applyTheme(theme) {
  const next = theme === 'light' ? 'light' : 'dark';
  settings = saveSettings({ theme: next });
  document.documentElement.setAttribute('data-theme', next);
  els.themeToggleBtn.textContent = next === 'light' ? '🌙 Dark' : '☀️ Light';
  els.themeToggleBtn.setAttribute('aria-pressed', String(next === 'light'));
}

function updateNetworkBadge() {
  const online = navigator.onLine;
  els.networkBadge.textContent = online
    ? 'Online (Vision + Risk Offline-Ready; Search/Routing Online)'
    : 'Offline (Vision, Risk & TTS Active; Search/Routing Unavailable)';
}

function syncSettingsUI() {
  els.speechToggle.checked = settings.speechEnabled;
  els.soundCuesToggle.checked = settings.soundCuesEnabled;
  els.vibrationToggle.checked = settings.vibrationEnabled;
  els.segmentationToggle.checked = settings.segmentationEnabled;
  els.onlineSpeechToggle.checked = Boolean(settings.allowOnlineSpeech);
  els.setupOnlineSpeechCheck.checked = Boolean(settings.allowOnlineSpeech);
  els.languageSelect.value = settings.language;
  els.setupLanguageSelect.value = settings.language;
  els.nicknameBadge.textContent = settings.nickname || 'Not Set';

  if (els.setupEmergencyNameInput) els.setupEmergencyNameInput.value = settings.emergencyContactName || '';
  if (els.setupEmergencyPhoneInput) els.setupEmergencyPhoneInput.value = settings.emergencyContactPhone || '';
  if (els.setupAllowCallCheck) els.setupAllowCallCheck.checked = Boolean(settings.allowEmergencyCall);
  if (els.settingsEmergencyNameInput) els.settingsEmergencyNameInput.value = settings.emergencyContactName || '';
  if (els.settingsEmergencyPhoneInput) els.settingsEmergencyPhoneInput.value = settings.emergencyContactPhone || '';
  if (els.allowEmergencyCallToggle) els.allowEmergencyCallToggle.checked = Boolean(settings.allowEmergencyCall);
  if (els.permCallStatus) {
    if (settings.allowEmergencyCall && settings.emergencyContactPhone) {
      const who = settings.emergencyContactName ? `${settings.emergencyContactName}: ` : '';
      els.permCallStatus.textContent = `Allowed (${who}${settings.emergencyContactPhone})`;
    } else if (settings.emergencyContactPhone) {
      els.permCallStatus.textContent = `Saved (${settings.emergencyContactPhone}) — permission off`;
    } else {
      els.permCallStatus.textContent = 'Not configured';
    }
  }

  audioVoice.configure({
    nickname: settings.nickname,
    language: settings.language,
    speechEnabled: settings.speechEnabled,
    soundCuesEnabled: settings.soundCuesEnabled,
    vibrationEnabled: settings.vibrationEnabled,
    allowOnlineSpeech: Boolean(settings.allowOnlineSpeech),
    speechRate: settings.speechRate || 1.0
  });

  updateHandsFreeLabels();
}

function updateHandsFreeLabels() {
  const nick = settings.nickname || 'your assistant';
  if (state.privacyMode) {
    els.handsFreeStartBtn.setAttribute('aria-pressed', 'false');
    els.handsFreePill.textContent = 'PRIVACY';
    els.handsFreeTitle.textContent = 'Privacy Mode Active — Microphone Off';
    els.handsFreeSubtitle.textContent = 'Camera obstacle safety alerts stay active if camera is running. Tap Privacy button to resume voice.';
    return;
  }

  const active = audioVoice.handsFreeEnabled;
  els.handsFreeStartBtn.setAttribute('aria-pressed', String(active));
  els.handsFreePill.textContent = active ? 'ACTIVE' : 'IDLE';
  if (active) {
    els.handsFreeTitle.textContent = `Listening for "${nick}" (Tap to Pause Listening)`;
    els.handsFreeSubtitle.textContent = `Say "${nick}, start walking", "${nick}, navigate to hospital", or "${nick}, privacy mode".`;
  } else {
    els.handsFreeTitle.textContent = settings.setupCompleted
      ? 'Tap here to start hands-free voice mode'
      : 'Complete Setup Above First';
    els.handsFreeSubtitle.textContent = settings.setupCompleted
      ? `Say "${nick}" before any command. Speech without "${nick}" is ignored.`
      : 'Set your preferred language, permissions, and assistant nickname.';
  }
}

async function refreshSpeechDisclosure() {
  const cap = await checkLocalSpeechSupport(settings.language);
  if (!cap.apiSupported) {
    els.speechModeBadge.textContent = 'Unsupported in Browser';
    els.speechPrivacyDisclosure.textContent = cap.reason;
    els.installSpeechPackBtn.hidden = true;
    return cap;
  }
  if (cap.localSupported) {
    els.speechModeBadge.textContent = 'On-Device (Local)';
    els.speechPrivacyDisclosure.textContent = `${cap.reason} Audio stays on this device.`;
    els.installSpeechPackBtn.hidden = true;
    return cap;
  }
  els.speechModeBadge.textContent = settings.allowOnlineSpeech ? 'Online Speech Service (Consented)' : 'Online Consent Required';
  els.speechPrivacyDisclosure.textContent =
    `${cap.reason} Ordinary conversations are only checked for "${settings.nickname || 'your nickname'}" if you consent to online speech recognition, or you can use Privacy Mode / screen controls.`;
  els.installSpeechPackBtn.hidden = !cap.canInstallPack;
  return cap;
}

// ============================================================
// STAGE 2: First-Time Permissions & Personal Nickname Setup
// ============================================================

function openSetupWizard({ speakWelcome = false } = {}) {
  els.setupSection.hidden = false;
  els.skipSetupBtn.hidden = !settings.setupCompleted;
  setAppState(AppState.FIRST_TIME_SETUP);
  refreshSpeechDisclosure();
  if (speakWelcome) {
    audioVoice.speak(
      "Welcome to SmartGuide. Let's personalize your assistant. What would you like to call me?",
      { priority: PRIORITY.DESCRIPTION, force: true }
    );
  }
}

async function requestAllPermissionsAccessible() {
  audioVoice.ensureAudioContext();
  els.setupStatusText.textContent = 'Requesting microphone, camera, and location permissions...';

  // 1. Microphone
  if (navigator.mediaDevices?.getUserMedia) {
    try {
      const micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      for (const t of micStream.getTracks()) t.stop();
      els.permMicStatus.textContent = 'Granted';
    } catch (_err) {
      els.permMicStatus.textContent = 'Denied — tap Grant Permissions to retry';
      audioVoice.speak(
        'Microphone permission was denied. You can still use camera detection, or retry microphone permission.',
        { priority: PRIORITY.DESCRIPTION, force: true }
      );
    }

    // 2. Camera
    try {
      const camStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 480 }, height: { ideal: 360 } }
      });
      for (const t of camStream.getTracks()) t.stop();
      els.permCamStatus.textContent = 'Granted';
    } catch (_err) {
      els.permCamStatus.textContent = 'Denied or unavailable — retry or use Demo Sim';
      audioVoice.speak(
        'Camera permission was denied or no camera was found.',
        { priority: PRIORITY.DESCRIPTION }
      );
    }
  } else {
    els.permMicStatus.textContent = 'Unavailable (requires HTTPS or localhost)';
    els.permCamStatus.textContent = 'Unavailable (requires HTTPS or localhost)';
  }

  // 3. Location & Motion sensors (for stationary vs walking gating on iOS)
  await motionDetector.requestPermission();
  const gpsRes = await navManager.requestLiveGps();
  els.permLocStatus.textContent = gpsRes.ok
    ? `Granted (±${gpsRes.origin.accuracyMeters}m)`
    : gpsRes.permissionDenied
      ? 'Denied — retry in browser settings'
      : 'Unavailable indoors';
}

function handleSetupNoSpeech() {
  if (!state.setupStep) return;
  if (state.setupRetries >= 2) {
    state.setupStep = null;
    audioVoice.setSetupCaptureMode(false);
    audioVoice.speak('I did not hear anything. Tap the voice setup button whenever you are ready to try again.', {
      priority: PRIORITY.DESCRIPTION,
      force: true
    });
    return;
  }
  state.setupRetries += 1;
  const prompt = state.setupStep === 'CONFIRM_NICKNAME'
    ? `Please say yes to confirm ${state.pendingNickname}, or say no to choose another name.`
    : 'I did not hear a name. Please say a nickname like Milo or Nova.';
  audioVoice.speak(prompt, {
    priority: PRIORITY.DESCRIPTION,
    force: true,
    onDone: () => {
      if (state.setupStep) {
        audioVoice.startVoiceRecognition({ quiet: true, singleTurn: true });
      }
    }
  });
}

async function startVoiceNicknameSetup() {
  audioVoice.ensureAudioContext();
  els.setupStatusText.textContent = 'Starting voice setup...';

  const cap = await refreshSpeechDisclosure();
  if (!cap.apiSupported) {
    audioVoice.speak(
      'Voice recognition is not supported in this browser. Open the manual fallback below or use Chrome.',
      { priority: PRIORITY.DESCRIPTION, force: true }
    );
    return;
  }

  // Tapping the explicitly labeled Voice Setup button grants explicit consent for browser speech service if needed
  if (!cap.localSupported && !settings.allowOnlineSpeech) {
    settings = saveSettings({ allowOnlineSpeech: true });
    syncSettingsUI();
    await refreshSpeechDisclosure();
  }

  // Request microphone (and camera/location) permissions smoothly if not yet granted
  if (els.permMicStatus.textContent !== 'Granted') {
    await requestAllPermissionsAccessible();
    if (els.permMicStatus.textContent.startsWith('Denied')) {
      return;
    }
  }

  state.setupStep = 'AWAIT_NICKNAME';
  state.setupRetries = 0;
  state.pendingNickname = '';
  audioVoice.setSetupCaptureMode(true);
  els.setupStatusText.textContent = 'Listening for your chosen nickname...';

  audioVoice.speak(
    "Welcome to SmartGuide. Let's personalize your assistant. What would you like to call me?",
    {
      priority: PRIORITY.DESCRIPTION,
      force: true,
      onDone: () => {
        if (state.setupStep === 'AWAIT_NICKNAME') {
          audioVoice.startVoiceRecognition({ quiet: true, singleTurn: true });
        }
      }
    }
  );
}

function handleSetupVoiceResponse(spokenText) {
  if (state.setupStep === 'AWAIT_NICKNAME') {
    const candidate = sanitizeNickname(extractNicknameCandidate(spokenText));
    if (!candidate) {
      audioVoice.speak('I did not catch a nickname. Please say a short name like Milo or Nova.', {
        priority: PRIORITY.DESCRIPTION,
        force: true,
        onDone: () => audioVoice.startVoiceRecognition({ quiet: true, singleTurn: true })
      });
      return;
    }

    state.pendingNickname = candidate;
    els.nicknameInput.value = candidate;
    state.setupRetries = 0;
    state.setupStep = 'CONFIRM_NICKNAME';
    audioVoice.speak(
      `You chose ${candidate}. Say ${candidate} before any instruction when you need my help. Is that correct?`,
      {
        priority: PRIORITY.DESCRIPTION,
        force: true,
        onDone: () => {
          if (state.setupStep === 'CONFIRM_NICKNAME') {
            audioVoice.startVoiceRecognition({ quiet: true, singleTurn: true });
          }
        }
      }
    );
    return;
  }

  if (state.setupStep === 'CONFIRM_NICKNAME') {
    const lower = spokenText.toLowerCase();
    if (/\b(yes|yeah|yep|correct|confirm|right|ok|okay|sure)\b|ಹೌದು/.test(lower)) {
      finalizeNickname(state.pendingNickname);
      return;
    }
    if (/\b(no|nope|change|wrong|another|retry)\b|ಬೇಡ/.test(lower)) {
      state.setupStep = 'AWAIT_NICKNAME';
      state.pendingNickname = '';
      audioVoice.speak('Okay. What would you like to call me?', {
        priority: PRIORITY.DESCRIPTION,
        force: true,
        onDone: () => audioVoice.startVoiceRecognition({ quiet: true, singleTurn: true })
      });
      return;
    }

    audioVoice.speak(`Please say yes to confirm ${state.pendingNickname}, or say no to pick another name.`, {
      priority: PRIORITY.DESCRIPTION,
      force: true,
      onDone: () => audioVoice.startVoiceRecognition({ quiet: true, singleTurn: true })
    });
  }
}

async function finalizeNickname(rawName) {
  const nick = sanitizeNickname(rawName);
  if (!nick) {
    audioVoice.speak('Please enter or say a valid short nickname.', { priority: PRIORITY.DESCRIPTION, force: true });
    return;
  }

  state.setupStep = null;
  state.pendingNickname = '';
  audioVoice.setSetupCaptureMode(false);
  const onlineConsent = settings.allowOnlineSpeech !== null
    ? Boolean(settings.allowOnlineSpeech)
    : Boolean(els.setupOnlineSpeechCheck.checked);
  const setupPhone = sanitizePhoneNumber(els.setupEmergencyPhoneInput?.value || settings.emergencyContactPhone);
  const setupContactName = sanitizeContactName(els.setupEmergencyNameInput?.value || settings.emergencyContactName);
  const setupAllowCall = Boolean(els.setupAllowCallCheck?.checked) && Boolean(setupPhone);
  settings = saveSettings({
    nickname: nick,
    setupCompleted: true,
    allowOnlineSpeech: onlineConsent,
    emergencyContactName: setupContactName,
    emergencyContactPhone: setupPhone,
    allowEmergencyCall: setupAllowCall
  });
  els.setupSection.hidden = true;
  syncSettingsUI();
  await audioVoice.refreshSpeechCapability();
  await refreshSpeechDisclosure();
  syncDerivedState();

  const canListen = !state.privacyMode && (audioVoice.useLocalSpeech || settings.allowOnlineSpeech);
  if (canListen) {
    audioVoice.armFollowUp(20000);
    audioVoice.setHandsFree(true);
    updateHandsFreeLabels();
  }

  audioVoice.speak(
    `${nick} is ready. I am listening — say a command now, or say ${nick} before any command.`,
    {
      priority: PRIORITY.DESCRIPTION,
      channel: 'response',
      force: true,
      onDone: () => {
        if (canListen) {
          audioVoice.armFollowUp(20000);
        }
      }
    }
  );
}

// ============================================================
// STAGE 4 & 5: Model Loading & Inference Scheduling
// ============================================================

async function loadAiModels() {
  let health = { hasLocalModel: false, hasSegmentationModel: false };
  try {
    health = await fetch('/api/health').then((r) => r.json());
  } catch (_e) {
    // Offline fallback uses service-worker-cached paths
    health = {
      hasLocalModel: true,
      localModelUrl: '/models/lite_mobilenet_v2/model.json',
      hasSegmentationModel: true,
      segmentationModelUrl: '/models/segformer_ade20k/model_quantized.onnx'
    };
  }

  const statuses = [];

  try {
    const modelOpts = { base: 'lite_mobilenet_v2' };
    if (health.hasLocalModel && health.localModelUrl) {
      modelOpts.modelUrl = health.localModelUrl;
    }
    state.cocoModel = await window.cocoSsd.load(modelOpts);
    statuses.push('COCO-SSD (80 objects, local)');
  } catch (_err) {
    statuses.push('COCO-SSD failed');
  }

  if (settings.segmentationEnabled && health.hasSegmentationModel) {
    const segOk = await sceneSegmenter.load(health.segmentationModelUrl || '/models/segformer_ade20k/model_quantized.onnx');
    statuses.push(segOk ? 'SegFormer ADE20K (walls/doors/stairs/objects, local)' : 'Segmentation fallback (WallDetector)');
  } else {
    statuses.push('WallDetector active');
  }

  els.modelStatus.textContent = `Models: ${statuses.join(' + ')}`;
}

// ============================================================
// STAGE 6 & 7: Camera, Walkable-Space Loop, Priority Alerts
// ============================================================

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
  state.cocoBusy = false;
  state.lastCocoPreds = [];
  state.lastDetections = [];
  state.lastSpokenObstacleKey = '';
  state.lastSpokenObstacleDist = null;
  state.lastFeedbackSeverity = 'safe';
  state.lastFeedbackTargetId = null;
  riskEngine.reset();
  motionDetector.reset();
  wallDetector.reset();
  sceneSegmenter.reset();
  if (els.motionBadge) els.motionBadge.textContent = 'Stationary';
  els.stopCamBtn.disabled = true;
  els.simToggleBtn.textContent = '🧪 Demo Sim';
  els.sceneSummaryLine.textContent = 'Scene: Camera stopped.';
  syncViewportVisibility();
  syncDerivedState();
}

async function startCamera({ quietError = false } = {}) {
  if (state.sourceMode === 'camera' && state.stream) return true;
  if (state.cameraStarting) return false;

  state.cameraStarting = true;
  try {
    audioVoice.ensureAudioContext();
    stopActiveSource();

    if (!navigator.mediaDevices?.getUserMedia) {
      els.permCamStatus.textContent = 'Unavailable (requires HTTPS or localhost)';
      if (!quietError) {
        audioVoice.speak('Camera is unavailable here. You can say start simulation instead.', {
          priority: PRIORITY.STATUS,
          force: true
        });
      }
      return false;
    }

    await motionDetector.requestPermission();
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 480 }, height: { ideal: 360 } },
      audio: false
    });
    state.stream = stream;
    els.video.srcObject = stream;
    await els.video.play();

    els.canvas.width = els.video.videoWidth || 480;
    els.canvas.height = els.video.videoHeight || 360;
    els.permCamStatus.textContent = 'Granted';
    els.stopCamBtn.disabled = false;
    state.sourceMode = 'camera';
    syncViewportVisibility();
    syncDerivedState();
    loopFrame();
    return true;
  } catch (_err) {
    els.permCamStatus.textContent = 'Denied or unavailable';
    if (!quietError) {
      audioVoice.speak('Camera permission denied or camera unavailable. Please check permissions.', {
        priority: PRIORITY.STATUS,
        force: true
      });
    }
    return false;
  } finally {
    state.cameraStarting = false;
  }
}

function startDemoSimulation() {
  audioVoice.ensureAudioContext();
  if (state.sourceMode === 'sim') {
    stopActiveSource();
    return;
  }
  stopActiveSource();
  els.canvas.width = 480;
  els.canvas.height = 360;
  els.stopCamBtn.disabled = false;
  els.simToggleBtn.textContent = '⏹ Stop Sim';
  state.sourceMode = 'sim';
  syncViewportVisibility();
  syncDerivedState();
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
      els.canvas.width = Math.min(640, els.uploadedImg.naturalWidth || 480);
      els.canvas.height = Math.round(
        els.canvas.width * ((els.uploadedImg.naturalHeight || 360) / Math.max(1, els.uploadedImg.naturalWidth || 480))
      );
      state.sourceMode = 'image';
      syncViewportVisibility();
      syncDerivedState();
      await processSingleImage();
    };
    els.uploadedImg.src = url;
  } else if (file.type.startsWith('video/')) {
    els.video.loop = true;
    els.video.src = url;
    els.video.onloadedmetadata = () => {
      els.canvas.width = Math.min(640, els.video.videoWidth || 480);
      els.canvas.height = Math.round(
        els.canvas.width * ((els.video.videoHeight || 360) / Math.max(1, els.video.videoWidth || 480))
      );
      els.video.play();
      state.sourceMode = 'video';
      syncViewportVisibility();
      syncDerivedState();
      loopFrame();
    };
  }
}

// Only track high-confidence, genuine navigation threats & floor obstacles (eliminates microwave/cup/book clutter)
const DYNAMIC_THREAT_VISION_CLASSES = new Set([
  'person', 'bicycle', 'car', 'motorcycle', 'bus', 'truck', 'train', 'dog'
]);

const STATIC_OBSTACLE_VISION_CLASSES = new Set([
  'bench', 'chair', 'couch', 'dining table', 'bed', 'potted plant',
  'fire hydrant', 'stop sign', 'parking meter', 'suitcase', 'backpack'
]);

const LOWER_PATH_REQUIRED_CLASSES = new Set([
  'chair', 'couch', 'dining table', 'bed', 'potted plant', 'suitcase', 'backpack'
]);

function filterCocoPredictions(preds, frameWidth = 480, frameHeight = 360) {
  return (preds || []).filter((p) => {
    if (DYNAMIC_THREAT_VISION_CLASSES.has(p.class)) {
      return p.score >= 0.45;
    }
    if (STATIC_OBSTACLE_VISION_CLASSES.has(p.class)) {
      if (p.score < 0.58) return false;
      if (LOWER_PATH_REQUIRED_CLASSES.has(p.class)) {
        const [, y, , h] = p.bbox || [0, 0, 0, 0];
        const bottomNorm = (y + h) / Math.max(1, frameHeight);
        if (bottomNorm < 0.60) return false;
      }
      return true;
    }
    return false;
  });
}

function boxIoU(a, b) {
  const x0 = Math.max(a[0], b[0]);
  const y0 = Math.max(a[1], b[1]);
  const x1 = Math.min(a[0] + a[2], b[0] + b[2]);
  const y1 = Math.min(a[1] + a[3], b[1] + b[3]);
  const inter = Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
  if (inter <= 0) return 0;
  const union = a[2] * a[3] + b[2] * b[3] - inter;
  return union > 0 ? inter / union : 0;
}

function semanticCategory(label) {
  if (label === 'person') return 'person';
  if (label === 'car' || label === 'bus' || label === 'truck' || label === 'motorcycle' || label === 'bicycle') return 'vehicle';
  if (label === 'chair' || label === 'bench' || label === 'couch' || label === 'stool' || label === 'ottoman') return 'seating';
  if (label === 'dining table' || label === 'desk' || label === 'coffee table' || label === 'counter') return 'table';
  if (label === 'tv' || label === 'monitor' || label === 'laptop') return 'screen';
  if (label === 'bag' || label === 'backpack' || label === 'handbag' || label === 'suitcase') return 'bag';
  if (label === 'cup' || label === 'bottle' || label === 'wine glass') return 'drinkware';
  return label;
}

function mergeDetections(cocoPreds, segCtx, frameW, frameH) {
  const combined = [...(cocoPreds || [])];
  if (!segCtx || !segCtx.zoneObjects || !frameW || !frameH) return combined;

  for (const list of Object.values(segCtx.zoneObjects)) {
    for (const item of list || []) {
      const [nx, ny, nw, nh] = item.normBbox;
      const box = [nx * frameW, ny * frameH, nw * frameW, nh * frameH];
      const cx = box[0] + box[2] / 2;
      const cy = box[1] + box[3] / 2;
      const itemCat = semanticCategory(item.class);

      const coveredByCoco = combined.some((c) => {
        const iou = boxIoU(c.bbox, box);
        if (iou >= 0.32) return true;
        if (semanticCategory(c.class) !== itemCat) return false;
        const [bx, by, bw, bh] = c.bbox;
        const bcx = bx + bw / 2;
        const bcy = by + bh / 2;
        return (
          Math.abs(cx - bcx) < Math.max(bw, box[2]) * 0.65 &&
          Math.abs(cy - bcy) < Math.max(bh, box[3]) * 0.65
        );
      });
      if (!coveredByCoco) {
        combined.push({ class: item.class, score: item.score, bbox: box });
      }
    }
  }
  return combined;
}

async function processSingleImage() {
  ctx.drawImage(els.uploadedImg, 0, 0, els.canvas.width, els.canvas.height);
  let cocoPreds = [];
  if (state.cocoModel) {
    const rawCoco = await state.cocoModel.detect(els.canvas, 20, 0.40);
    cocoPreds = filterCocoPredictions(rawCoco, els.canvas.width, els.canvas.height);
  }
  let segCtx = null;
  if (settings.segmentationEnabled && sceneSegmenter.ready) {
    segCtx = await sceneSegmenter.segment(els.canvas);
  }
  const mergedObstacles = mergeDetections(cocoPreds, segCtx, els.canvas.width, els.canvas.height);
  const hazards = wallDetector.detectSingleImage(els.canvas, els.canvas.width, els.canvas.height, mergedObstacles, { segCtx });
  state.lastDetections = [...mergedObstacles, ...hazards];
  const decision = riskEngine.update(state.lastDetections, els.canvas.width, els.canvas.height, performance.now(), segCtx, {
    userMoving: true,
    singleFrame: true
  });
  drawOverlay(decision);
  applyDecisionOutput(decision, true);
}

function drawSimulatedCorridorFrame() {
  const W = els.canvas.width;
  const H = els.canvas.height;
  state.simPhase += 0.025;

  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, '#1e293b');
  grad.addColorStop(0.5, '#0f172a');
  grad.addColorStop(1, '#1e293b');
  ctx.fillStyle = grad;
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
  const boxH = 95 + proximity * 165;
  const boxW = boxH * 0.48;
  const x = W * (0.15 + cycle * 0.55) - boxW / 2;
  const y = H * 0.62 - boxH * 0.5;

  ctx.fillStyle = '#e2e8f0';
  ctx.fillRect(x + boxW * 0.25, y + boxH * 0.22, boxW * 0.5, boxH * 0.5);
  ctx.beginPath();
  ctx.arc(x + boxW / 2, y + boxH * 0.12, boxW * 0.16, 0, Math.PI * 2);
  ctx.fill();

  const benchBbox = [24, H * 0.56, 100, 88];
  ctx.fillStyle = '#94a3b8';
  ctx.fillRect(benchBbox[0], benchBbox[1] + 30, benchBbox[2], 24);

  return [
    { class: 'person', score: 0.92, bbox: [x, y, boxW, boxH] },
    { class: 'bench', score: 0.84, bbox: benchBbox }
  ];
}

function runVisionCycle(now, segCtx) {
  if (!state.cocoModel || state.cocoBusy || els.video.readyState < 2) return;
  state.cocoBusy = true;
  state.lastCocoInferAt = now;
  state.cocoModel.detect(els.video, 20, 0.40)
    .then((rawCoco) => {
      if (state.sourceMode === 'idle' || state.sourceMode === 'image') return;
      const frameW = els.canvas.width;
      const frameH = els.canvas.height;
      const cocoPreds = filterCocoPredictions(rawCoco, frameW, frameH);
      state.lastCocoPreds = cocoPreds;

      const dynamicBoxes = cocoPreds
        .filter((p) => DYNAMIC_THREAT_VISION_CLASSES.has(p.class))
        .map((p) => p.bbox);
      motionDetector.updateVisualMotion(els.video, frameW, frameH, performance.now(), dynamicBoxes);
      const motionState = motionDetector.getState(performance.now());

      const latestSeg = sceneSegmenter.latestContext || segCtx;
      const mergedObstacles = mergeDetections(cocoPreds, latestSeg, frameW, frameH);
      const hazards = wallDetector.detect(els.video, frameW, frameH, mergedObstacles, { segCtx: latestSeg });
      state.lastDetections = [...mergedObstacles, ...hazards];

      const decision = riskEngine.update(state.lastDetections, frameW, frameH, performance.now(), latestSeg, {
        userMoving: motionState.isMoving
      });
      if (!state.paused) {
        applyDecisionOutput(decision, false, motionState);
      }

      if (wallDetector.viewBlocked && !state.paused && motionState.isMoving && performance.now() - state.lastBlockedSpokenAt > 15000) {
        state.lastBlockedSpokenAt = performance.now();
        audioVoice.speak('Camera view is blocked or too dark. Hold the phone at chest height, facing forward.', {
          priority: PRIORITY.STATUS,
          channel: 'status',
          minIntervalMs: 15000
        });
      }
    })
    .catch(() => {})
    .finally(() => {
      state.cocoBusy = false;
    });
}

function loopFrame() {
  if (state.sourceMode === 'idle' || state.sourceMode === 'image') return;

  const now = performance.now();
  let segCtx = sceneSegmenter.latestContext;

  if (state.sourceMode === 'sim') {
    state.lastDetections = drawSimulatedCorridorFrame();
    if (now - state.lastSimInferAt >= 200) {
      state.lastSimInferAt = now;
      segCtx = {
        segmentationActive: true,
        sceneEnvironment: 'indoor',
        zones: {
          Left: { walkableRatio: 0.35, lowerWalkableRatio: 0.4, wallRatio: 0, barrierRatio: 0.1, roadRatio: 0, doorRatio: 0, stairsRatio: 0 },
          Center: { walkableRatio: 0.45, lowerWalkableRatio: 0.5, wallRatio: 0, barrierRatio: 0.1, roadRatio: 0, doorRatio: 0, stairsRatio: 0 },
          Right: { walkableRatio: 0.55, lowerWalkableRatio: 0.6, wallRatio: 0, barrierRatio: 0.05, roadRatio: 0, doorRatio: 0, stairsRatio: 0 }
        },
        wallZones: [],
        roadZones: [],
        stairsZones: [],
        doorZones: [],
        lowerWalkableCenter: 0.5
      };
      const motionState = motionDetector.getState(now, { forceMoving: true });
      const decision = riskEngine.update(state.lastDetections, els.canvas.width, els.canvas.height, now, segCtx, {
        userMoving: motionState.isMoving
      });
      if (!state.paused) {
        applyDecisionOutput(decision, false, motionState);
      }
    }
  } else if (els.video.readyState >= 2) {
    if (state.previewVisible) {
      ctx.drawImage(els.video, 0, 0, els.canvas.width, els.canvas.height);
    }

    // Non-blocking object detection (~180ms) concurrent with semantic segmentation (~800ms)
    if (now - state.lastCocoInferAt > 180 && !state.cocoBusy) {
      runVisionCycle(now, segCtx);
    }

    if (settings.segmentationEnabled && sceneSegmenter.ready && !sceneSegmenter.busy && now - state.lastSegInferAt > 800) {
      state.lastSegInferAt = now;
      sceneSegmenter.segment(els.video);
    }
  }

  if (state.previewVisible && riskEngine.latestDecision) {
    drawOverlay(riskEngine.latestDecision);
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

  const drawOrder = [...decision.tracks].sort((a, b) => (a.label === 'wall' ? -1 : 1) - (b.label === 'wall' ? -1 : 1));
  for (const track of drawOrder) {
    if (state.sourceMode === 'camera' && track.framesSeen < 2) continue;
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

    const distTag = track.distanceUncertain ? 'approx' : `${track.distanceMeters.toFixed(1)}m`;
    const approachTag = track.approaching ? ' ⚠' : '';
    const label = `${track.label} (${distTag})${approachTag}`;
    ctx.font = 'bold 12px system-ui, sans-serif';
    const textW = ctx.measureText(label).width + 10;
    ctx.fillStyle = color;
    ctx.fillRect(x, Math.max(0, y - 20), textW, 20);
    ctx.fillStyle = '#040911';
    ctx.fillText(label, x + 5, Math.max(14, y - 5));
  }
}

function updateBar(textEl, barEl, score) {
  textEl.textContent = `${score}%`;
  barEl.style.width = `${score}%`;
  barEl.className = `bar-fill ${score < 35 ? 'danger' : score < 70 ? 'caution' : 'safe'}`;
}

function applyDecisionOutput(decision, forceSpeak, motionState = null) {
  updateBar(els.leftScoreText, els.leftScoreBar, decision.corridors.Left);
  updateBar(els.centerScoreText, els.centerScoreBar, decision.corridors.Center);
  updateBar(els.rightScoreText, els.rightScoreBar, decision.corridors.Right);

  if (els.motionBadge && motionState) {
    els.motionBadge.textContent = motionState.isMoving
      ? `Moving (${motionState.source})`
      : 'Stationary';
  }

  const isKannada = settings.language === 'kn-IN';
  const spokenMsg = isKannada ? decision.messageKn : decision.messageEn;

  els.banner.className = `guidance-banner state-${decision.severity}`;
  els.actionBadge.textContent = wallDetector.viewBlocked ? 'BLOCKED' : decision.action;
  els.guidanceHeadline.textContent = wallDetector.viewBlocked
    ? 'Camera view is blocked or too dark'
    : spokenMsg;

  const objTags = decision.tracks
    .filter((t) => t.label !== 'wall')
    .slice(0, 4)
    .map((t) => `${t.friendlyLabel} (${Math.round(t.distanceMeters)}m${t.approaching ? ' ⚠' : ''})`);
  const segTags = [];
  if (objTags.length) segTags.push(`Objects: ${objTags.join(', ')}`);
  if (decision.wallZones.length) segTags.push(`Walls: ${decision.wallZones.join('/')}`);
  if (decision.roadZones.length) segTags.push(`Road: ${decision.roadZones.join('/')}`);
  if (decision.stairsZones.length) segTags.push(`Stairs: ${decision.stairsZones.join('/')}`);
  if (decision.doorZones.length) segTags.push(`Door: ${decision.doorZones.join('/')}`);
  els.sceneSummaryLine.textContent = segTags.length
    ? segTags.join(' | ')
    : `Corridors — Left ${decision.corridors.Left}% | Center ${decision.corridors.Center}% | Right ${decision.corridors.Right}%`;

  const now = performance.now();
  const topTarget = decision.scanTarget || null;
  const topTargetId = topTarget ? topTarget.id : null;
  const topTargetDist = topTarget ? topTarget.distanceMeters : null;
  const obstacleKey = `${decision.action}|${topTarget ? `${topTarget.label}|${topTarget.zone}` : 'none'}`;
  const actionChanged = decision.action !== state.lastSpokenAction;
  const keyChanged = obstacleKey !== state.lastSpokenObstacleKey;
  const targetChanged = topTargetId !== null && topTargetId !== state.lastSpokenTargetId;
  const movedCloser =
    topTargetDist !== null &&
    state.lastSpokenObstacleDist !== null &&
    state.lastSpokenObstacleDist - topTargetDist >= 0.75;
  const recentUserReply = now - state.lastUserCommandAt < 3500;
  const navProtected = state.isSearchingRoute || now < state.routeAnnounceUntilMs;
  const allowAlert = forceSpeak || (Boolean(decision.shouldAlert) && (!navProtected || decision.incomingThreat));

  // Cooldown & Priority Voice System: silent when stationary (unless approaching threat) & minimal when moving
  if (allowAlert && decision.severity === 'danger') {
    state.safeSinceMs = 0;
    state.announcedSafeAfterHazard = false;
    if (state.lastFeedbackSeverity !== 'danger' || targetChanged || forceSpeak) {
      audioVoice.playFeedback('emergency');
      state.lastFeedbackSeverity = 'danger';
      state.lastFeedbackTargetId = topTargetId;
    } else {
      audioVoice.playFeedback('emergency');
    }

    const meaningfulChange = forceSpeak || actionChanged || keyChanged || state.lastSeverity !== 'danger';
    const spoke = audioVoice.speak(spokenMsg, {
      priority: PRIORITY.EMERGENCY,
      channel: 'obstacle',
      minIntervalMs: meaningfulChange ? 2500 : 7500,
      force: forceSpeak
    });
    if (spoke) {
      state.lastSpokenAction = decision.action;
      state.lastSpokenTargetId = topTargetId;
      state.lastSpokenObstacleKey = obstacleKey;
      state.lastSpokenObstacleDist = topTargetDist;
    }
  } else if (allowAlert && decision.severity === 'caution') {
    state.safeSinceMs = 0;
    state.announcedSafeAfterHazard = false;

    const meaningfulChange = forceSpeak || actionChanged || keyChanged || targetChanged || movedCloser || state.lastSeverity === 'safe';
    if (meaningfulChange && (state.lastFeedbackSeverity === 'safe' || targetChanged)) {
      audioVoice.playFeedback('moderate');
      state.lastFeedbackSeverity = 'caution';
      state.lastFeedbackTargetId = topTargetId;
    }

    if (!recentUserReply && (meaningfulChange || now - audioVoice.lastSpokenAt > 14000)) {
      const spoke = audioVoice.speak(spokenMsg, {
        priority: decision.priority === 'high' ? PRIORITY.DESCRIPTION : PRIORITY.OBSTACLE,
        channel: 'obstacle',
        minIntervalMs: meaningfulChange ? 6000 : 14000,
        force: forceSpeak
      });
      if (spoke) {
        state.lastSpokenAction = decision.action;
        state.lastSpokenTargetId = topTargetId;
        state.lastSpokenObstacleKey = obstacleKey;
        state.lastSpokenObstacleDist = topTargetDist;
      }
    }
  } else {
    state.lastFeedbackSeverity = 'safe';
    state.lastFeedbackTargetId = null;
    if (!state.safeSinceMs) state.safeSinceMs = now;
    if (!state.announcedSafeAfterHazard && now - state.safeSinceMs > 1500) {
      state.announcedSafeAfterHazard = true;
      state.lastSpokenAction = decision.action || 'CONTINUE';
      state.lastSpokenTargetId = null;
      state.lastSpokenObstacleKey = '';
      state.lastSpokenObstacleDist = null;
    }
  }

  // Drain any turn/arrival prompt that was deferred during emergency danger
  if (
    decision.severity !== 'danger' &&
    state.pendingNavPrompt &&
    !audioVoice.isSpeaking &&
    Date.now() - state.pendingNavPrompt.createdAt < 30000
  ) {
    const pending = state.pendingNavPrompt;
    state.pendingNavPrompt = null;
    audioVoice.speak(pending.text, {
      priority: PRIORITY.NAVIGATION,
      channel: 'navigation',
      minIntervalMs: 1200,
      force: true
    });
  }

  state.lastSeverity = decision.severity;
}

// ============================================================
// STAGE 8: Navigation & Voice Command Execution
// ============================================================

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
    const distTag = Number.isFinite(item.distanceMeters) ? ` (${item.distanceMeters}m)` : '';
    btn.textContent = `Option ${idx + 1}: ${item.shortName}${distTag} — ${item.name}`;
    btn.addEventListener('click', () => {
      state.pendingDialogue = null;
      els.geocodeChoices.hidden = true;
      navManager.routeTo(item);
    });
    els.geocodeChoices.appendChild(btn);
  });
}

function handleDirectionUpdate(alignment) {
  if (!alignment || !state.activeRouteInfo) return;
  const info = state.activeRouteInfo;
  const labelMap = {
    ON_TRACK: 'ON TRACK — Moving in the right direction',
    BEAR_LEFT: 'BEAR SLIGHTLY LEFT',
    BEAR_RIGHT: 'BEAR SLIGHTLY RIGHT',
    ADJUST_LEFT: 'BEAR SLIGHTLY LEFT',
    ADJUST_RIGHT: 'BEAR SLIGHTLY RIGHT',
    TURN_LEFT: 'TURN LEFT toward route',
    TURN_RIGHT: 'TURN RIGHT toward route',
    WRONG_WAY: 'WRONG DIRECTION — Turn around',
    CARDINAL: `Head ${alignment.cardinal} (${alignment.targetBearing}°)`
  };
  els.nextTurnText.textContent = labelMap[alignment.status] || alignment.spokenPrompt;
  const mins = Math.max(1, Math.round(alignment.distMeters / 72));
  els.routeMetaText.textContent = `${info.destination.shortName} • ~${alignment.distMeters}m (~${mins} min)`;

  if (state.paused) return;

  const now = performance.now();
  const changed = alignment.status !== state.lastDirectionStatus;
  if (changed) {
    if (state.pendingDirStatus !== alignment.status) {
      state.pendingDirStatus = alignment.status;
      state.pendingDirSince = now;
    }
    if (now - state.pendingDirSince < 1500) {
      return;
    }
  } else {
    state.pendingDirStatus = alignment.status;
    state.pendingDirSince = now;
  }

  const obstacleSev = riskEngine.latestDecision?.severity || 'safe';
  if (obstacleSev === 'danger') return;

  // Never override the initial "Route ready..." confirmation with compass alignment chatter
  if (now - state.routeStartedAt < 6500) return;

  // Do not contradict active obstacle avoidance ("Keep left/right") with routine straight/bear prompts
  const isRoutineAlignment = alignment.status === 'ON_TRACK' || alignment.status === 'BEAR_LEFT' || alignment.status === 'BEAR_RIGHT';
  if (obstacleSev === 'caution' && isRoutineAlignment) return;
  if (now - state.lastUserCommandAt < 3500 && isRoutineAlignment) return;

  const lastObstacleSpeech = audioVoice._lastSpokenByChannel.get('obstacle') || 0;
  if (alignment.status === 'ON_TRACK' && now - lastObstacleSpeech < 6000) return;

  const repeatMs = alignment.status === 'ON_TRACK' ? 35000 : 10000;
  if (
    alignment.status !== 'CARDINAL' &&
    (changed || now - state.lastDirectionSpokenAt > repeatMs)
  ) {
    state.lastDirectionStatus = alignment.status;
    state.lastDirectionSpokenAt = now;
    audioVoice.speak(alignment.spokenPrompt, {
      priority: PRIORITY.NAVIGATION,
      channel: 'navigation',
      minIntervalMs: 3500
    });
  }
}

function handleApproachingTurn(turnInfo) {
  if (!turnInfo || state.paused) return;
  els.nextTurnText.textContent = turnInfo.spokenPrompt;
  if (riskEngine.latestDecision && riskEngine.latestDecision.severity === 'danger') {
    state.pendingNavPrompt = { text: turnInfo.spokenPrompt, createdAt: Date.now() };
    return;
  }
  audioVoice.speak(turnInfo.spokenPrompt, {
    priority: PRIORITY.NAVIGATION,
    channel: 'navigation',
    minIntervalMs: 2500
  });
}

function handleArrived(info) {
  if (!info) return;
  const place = info.destination?.shortName || 'your destination';
  const msg = `You have arrived at ${place}.`;
  els.nextTurnText.textContent = msg;
  if (state.paused) return;
  if (riskEngine.latestDecision && riskEngine.latestDecision.severity === 'danger') {
    state.pendingNavPrompt = { text: msg, createdAt: Date.now() };
    return;
  }
  audioVoice.speak(msg, { priority: PRIORITY.NAVIGATION, channel: 'navigation', force: true });
}

function handleRerouting(info) {
  if (!info || state.paused) return;
  els.nextTurnText.textContent = 'Off route — recalculating walking directions...';
  if (!riskEngine.latestDecision || riskEngine.latestDecision.severity !== 'danger') {
    audioVoice.speak('Off route. Recalculating walking directions.', {
      priority: PRIORITY.NAVIGATION,
      channel: 'navigation',
      minIntervalMs: 4000
    });
  }
}

function handleRouteUpdate(info) {
  state.activeRouteInfo = info;
  syncDerivedState();
  if (!info) {
    state.lastDirectionStatus = null;
    state.pendingDirStatus = null;
    state.pendingNavPrompt = null;
    els.nextTurnText.textContent = 'No active route';
    els.routeMetaText.textContent = `Say "${settings.nickname || 'Milo'}, navigate to hospital"`;
    els.prevStepBtn.disabled = true;
    els.nextStepBtn.disabled = true;
    return;
  }

  navManager.startCompass();
  const alignment = navManager.getDirectionAlignment();
  const mins = Math.max(1, Math.round(info.route.durationSeconds / 60));
  const weakGpsNote = navManager.origin?.isWeak ? ' GPS signal is weak.' : '';
  const stepText = String(info.step?.instruction || '').replace(/\.+$/, '');

  els.nextTurnText.textContent = info.stepIndex === 0 && alignment
    ? alignment.spokenPrompt
    : stepText || (alignment ? alignment.spokenPrompt : '');
  els.routeMetaText.textContent = `${info.destination.shortName} • ~${info.route.distanceMeters}m (~${mins} min)${info.route.isApproximate ? ' (Approximate)' : ''}`;
  els.prevStepBtn.disabled = info.stepIndex <= 0;
  els.nextStepBtn.disabled = info.stepIndex >= info.totalSteps - 1;

  if (state.paused) return;

  const nowPerf = performance.now();
  if (info.stepIndex === 0) {
    state.routeStartedAt = nowPerf;
    state.routeAnnounceUntilMs = nowPerf + 6000;
  }

  const place = info.destination.shortName;
  const dist = Math.round(info.route.distanceMeters);
  const firstInstruction = String((alignment ? alignment.spokenPrompt : stepText) || '').replace(/\.+$/, '');
  const spoken = info.stepIndex === 0
    ? info.isReroute
      ? `Updated route. ${firstInstruction}.${weakGpsNote}`
      : `Route ready. ${place} is ${dist} meters away, about ${mins} minutes. ${firstInstruction}.${weakGpsNote}`
    : `${stepText || firstInstruction}.${weakGpsNote}`;

  if (!riskEngine.latestDecision?.incomingThreat) {
    audioVoice.speak(spoken, { priority: PRIORITY.NAVIGATION, channel: 'navigation', minIntervalMs: 1200, force: true });
  } else {
    state.pendingNavPrompt = { text: spoken, createdAt: Date.now() };
  }
}

async function interactiveNavigateSearch(query, { isNearest = false } = {}) {
  state.isSearchingRoute = true;
  try {
    audioVoice.speak(`Searching for ${query}.`, { priority: PRIORITY.NAVIGATION, channel: 'navigation', force: true });
    const searchRes = await navManager.searchCandidates(query);

    if (!searchRes.ok) {
      if (searchRes.needsGps) {
        audioVoice.speak(
          searchRes.permissionDenied
            ? 'Location permission is required for GPS navigation. Camera obstacle alerts remain active.'
            : 'GPS is unavailable right now. Camera obstacle alerts remain active.',
          { priority: PRIORITY.NAVIGATION, channel: 'navigation', force: true }
        );
        return;
      }
      audioVoice.speak(
        'Destination search is unavailable offline. Camera obstacle detection continues offline.',
        { priority: PRIORITY.NAVIGATION, channel: 'navigation', force: true }
      );
      return;
    }

    const candidates = searchRes.results;
    if (candidates.length === 0) {
      state.pendingDialogue = { type: 'ASK_DESTINATION', createdAt: Date.now() };
      audioVoice.armFollowUp(20000);
      audioVoice.speak(`I could not find ${query}. Say another destination.`, {
        priority: PRIORITY.NAVIGATION,
        channel: 'navigation',
        force: true,
        onDone: () => audioVoice.armFollowUp(20000)
      });
      return;
    }

    const first = candidates[0];
    const second = candidates[1];
    const clearlyClosest =
      candidates.length === 1 ||
      isNearest ||
      (Number.isFinite(first?.distanceMeters) &&
        Number.isFinite(second?.distanceMeters) &&
        first.distanceMeters <= 450 &&
        second.distanceMeters >= first.distanceMeters * 2.2);

    if (clearlyClosest) {
      state.pendingDialogue = candidates.length > 1
        ? { type: 'CHOOSE_DESTINATION', options: candidates, createdAt: Date.now() }
        : null;
      renderGeocodeChoices(candidates.length > 1 ? candidates : []);
      await navManager.routeTo(first);
      // Start camera after route search/announcement so object alerts never drown out the prompt
      if (state.sourceMode === 'idle') {
        await startCamera({ quietError: true });
      }
      return;
    }

    renderGeocodeChoices(candidates);
    state.pendingDialogue = { type: 'CHOOSE_DESTINATION', options: candidates, createdAt: Date.now() };
    const promptParts = candidates.map((c, idx) => {
      const distPart = Number.isFinite(c.distanceMeters) ? `, ${c.distanceMeters} meters` : '';
      return `Option ${idx + 1}: ${c.shortName}${distPart}`;
    });
    audioVoice.armFollowUp(20000);
    audioVoice.speak(
      `Found ${candidates.length} places. ${promptParts.join('. ')}. Say option 1, option 2, or nearest.`,
      {
        priority: PRIORITY.NAVIGATION,
        channel: 'navigation',
        force: true,
        onDone: () => audioVoice.armFollowUp(20000)
      }
    );
  } finally {
    state.isSearchingRoute = false;
  }
}

function tryResolveChoiceFromCommand(cmdText) {
  if (!state.pendingDialogue || state.pendingDialogue.type !== 'CHOOSE_DESTINATION') {
    return false;
  }
  if (state.pendingDialogue.createdAt && Date.now() - state.pendingDialogue.createdAt > 60000) {
    state.pendingDialogue = null;
    return false;
  }
  const lower = cmdText.toLowerCase();
  const opts = state.pendingDialogue.options;

  if (/\b(cancel|never mind)\b/.test(lower)) {
    state.pendingDialogue = null;
    renderGeocodeChoices([]);
    audioVoice.speak('Destination selection cancelled.', { priority: PRIORITY.NAVIGATION, channel: 'navigation', force: true });
    return true;
  }

  let idx = -1;
  if (/\b(nearest|closest|1|one|first|option 1|option one)\b/.test(lower)) idx = 0;
  else if (/\b(2|two|second|option 2|option two)\b/.test(lower)) idx = 1;
  else if (/\b(3|three|third|option 3|option three)\b/.test(lower)) idx = 2;
  else {
    idx = opts.findIndex((o) => o.shortName && lower.includes(o.shortName.toLowerCase()));
  }

  if (idx >= 0 && idx < opts.length) {
    const chosen = opts[idx];
    state.pendingDialogue = null;
    renderGeocodeChoices([]);
    navManager.routeTo(chosen).then(() => {
      if (state.sourceMode === 'idle') startCamera({ quietError: true });
    });
    return true;
  }
  return false;
}

async function handleVoiceCommand(cmdInput) {
  setAppState(AppState.PROCESSING);
  state.lastUserCommandAt = performance.now();
  try {
    const altList = Array.isArray(cmdInput) ? cmdInput : [cmdInput];
    for (const alt of altList) {
      if (tryResolveChoiceFromCommand(alt)) {
        audioVoice.playEarcon('understood');
        return;
      }
    }

    const intent = parseBestIntent(altList);
    if (altList[0] && intent.type !== 'UNKNOWN' && intent.type !== 'EMPTY') {
      els.assistantReplyLine.textContent = `Heard: "${altList[0]}"`;
    }
    const isKannada = settings.language === 'kn-IN';
    const camActive = state.sourceMode !== 'idle';

    if (state.pendingDialogue?.type === 'ASK_DESTINATION' && (intent.type === 'NAVIGATE' || intent.type === 'UNKNOWN')) {
      const place = intent.type === 'NAVIGATE' ? intent.query : intent.raw;
      const isNearest = Boolean(intent.isNearest);
      state.pendingDialogue = null;
      audioVoice.playEarcon('understood');
      await interactiveNavigateSearch(place, { isNearest });
      return;
    }

    // Preserve pending destination choice if user asks an environment safety question
    const keepPendingDialogue =
      intent.type === 'START_NAV' ||
      intent.type === 'YES_NO' ||
      intent.type === 'DESCRIBE_SURROUNDINGS' ||
      intent.type === 'WHAT_ON_SIDE' ||
      intent.type === 'OBSTACLE_DISTANCE';
    if (!keepPendingDialogue) {
      state.pendingDialogue = null;
    }

    if (intent.type !== 'UNKNOWN' && intent.type !== 'SILENCE') {
      audioVoice.playEarcon('understood');
    }

    switch (intent.type) {
      case 'SILENCE':
        audioVoice.silence();
        break;
      case 'RATE': {
        const nextRate = audioVoice.adjustRate(intent.delta);
        settings = saveSettings({ speechRate: nextRate });
        syncSettingsUI();
        audioVoice.speak(intent.delta > 0 ? 'Speaking faster.' : 'Speaking slower.', {
          priority: PRIORITY.STATUS,
          channel: 'response',
          force: true
        });
        break;
      }
      case 'SOS':
        await triggerSos();
        break;
      case 'PRIVACY_MODE':
        setPrivacyMode(true);
        break;
      case 'CHANGE_NICKNAME':
        openSetupWizard({ speakWelcome: false });
        await startVoiceNicknameSetup();
        break;
      case 'HELP':
        audioVoice.speak(
          'Say start walking, describe surroundings, is it clear, navigate to a place, where am I, check direction, slower, faster, or stop.',
          { priority: PRIORITY.DESCRIPTION, channel: 'response', force: true }
        );
        break;
      case 'SET_LANG':
        settings = saveSettings({ language: intent.lang });
        syncSettingsUI();
        await refreshSpeechDisclosure();
        audioVoice.speak(
          intent.lang === 'kn-IN' ? 'ಕನ್ನಡ ಭಾಷೆ ಆಯ್ಕೆಯಾಗಿದೆ.' : 'English language selected.',
          { priority: PRIORITY.DESCRIPTION, channel: 'response', force: true }
        );
        break;
      case 'STOP_SPEAKING':
        audioVoice.silence();
        break;
      case 'REPEAT':
        audioVoice.repeatLast();
        break;
      case 'HIDE_PREVIEW':
        setPreviewVisible(false);
        audioVoice.speak('Camera preview hidden.', { priority: PRIORITY.STATUS, channel: 'response', force: true });
        break;
      case 'SHOW_PREVIEW':
        setPreviewVisible(true);
        audioVoice.speak('Camera preview shown.', { priority: PRIORITY.STATUS, channel: 'response', force: true });
        break;
      case 'THEME':
        applyTheme(intent.theme);
        audioVoice.speak(`${intent.theme} theme enabled.`, { priority: PRIORITY.STATUS, channel: 'response', force: true });
        break;
      case 'START_WALKING': {
        const started = await startCamera({ quietError: true });
        if (!navManager.origin) navManager.requestLiveGps();
        navManager.startCompass();
        audioVoice.speak(
          started
            ? 'Obstacle monitoring started. Keep using your cane.'
            : 'Camera is unavailable. You can say start simulation.',
          { priority: PRIORITY.STATUS, channel: 'response', force: true }
        );
        break;
      }
      case 'STOP_CAMERA':
        stopActiveSource();
        audioVoice.speak('Camera stopped.', { priority: PRIORITY.STATUS, channel: 'response', force: true });
        break;
      case 'START_SIM':
        if (state.sourceMode !== 'sim') startDemoSimulation();
        audioVoice.speak('Simulation started.', { priority: PRIORITY.STATUS, channel: 'response', force: true });
        break;
      case 'STOP_SIM':
        stopActiveSource();
        audioVoice.speak('Simulation stopped.', { priority: PRIORITY.STATUS, channel: 'response', force: true });
        break;
      case 'DESCRIBE_SURROUNDINGS':
        audioVoice.speak(riskEngine.describeScene(camActive, isKannada), {
          priority: PRIORITY.DESCRIPTION,
          channel: 'response',
          force: true
        });
        break;
      case 'WHAT_ON_SIDE':
        audioVoice.speak(riskEngine.describeSide(intent.side, camActive), {
          priority: PRIORITY.DESCRIPTION,
          channel: 'response',
          force: true
        });
        break;
      case 'OBSTACLE_DISTANCE':
        audioVoice.speak(riskEngine.answerObstacleDistance(camActive), {
          priority: PRIORITY.DESCRIPTION,
          channel: 'response',
          force: true
        });
        break;
      case 'YES_NO':
        audioVoice.speak(riskEngine.answerYesNoQuestion(intent.question, camActive, isKannada), {
          priority: PRIORITY.DESCRIPTION,
          channel: 'response',
          force: true
        });
        break;
      case 'WHERE_AM_I': {
        const rev = await navManager.reverseLookupCurrentLocation();
        if (!rev.ok) {
          audioVoice.speak(
            rev.needsGps
              ? 'GPS location is unavailable right now.'
              : 'Street address lookup is unavailable offline, but GPS coordinates are active.',
            { priority: PRIORITY.NAVIGATION, channel: 'response', force: true }
          );
        } else {
          const parts = [rev.street, rev.area].filter(Boolean);
          const placeStr = parts.length ? parts.join(', ') : (rev.displayName.split(',').slice(0, 2).join(',') || 'your current GPS fix');
          audioVoice.speak(`You are on ${placeStr}.`, {
            priority: PRIORITY.NAVIGATION,
            channel: 'response',
            force: true
          });
        }
        break;
      }
      case 'CHECK_DIRECTION': {
        const alignment = navManager.getDirectionAlignment();
        if (!alignment) {
          audioVoice.speak('No active destination. Say navigate to a place first.', {
            priority: PRIORITY.NAVIGATION,
            channel: 'response',
            force: true
          });
        } else if (alignment.isRightDirection === true) {
          audioVoice.speak(`Yes, you are moving in the right direction. ${alignment.distMeters} meters left.`, {
            priority: PRIORITY.NAVIGATION,
            channel: 'response',
            force: true
          });
        } else {
          audioVoice.speak(alignment.spokenPrompt, { priority: PRIORITY.NAVIGATION, channel: 'response', force: true });
        }
        break;
      }
      case 'START_NAV':
        state.pendingDialogue = { type: 'ASK_DESTINATION', createdAt: Date.now() };
        audioVoice.armFollowUp(20000);
        audioVoice.speak('Where would you like to go?', {
          priority: PRIORITY.NAVIGATION,
          channel: 'response',
          force: true,
          onDone: () => audioVoice.armFollowUp(20000)
        });
        break;
      case 'WHERE_TO_GO': {
        const alignment = navManager.getDirectionAlignment();
        if (alignment) {
          audioVoice.speak(alignment.spokenPrompt, { priority: PRIORITY.NAVIGATION, channel: 'response', force: true });
        } else {
          state.pendingDialogue = { type: 'ASK_DESTINATION', createdAt: Date.now() };
          audioVoice.armFollowUp(20000);
          audioVoice.speak('No active route. Where would you like to go?', {
            priority: PRIORITY.NAVIGATION,
            channel: 'response',
            force: true,
            onDone: () => audioVoice.armFollowUp(20000)
          });
        }
        break;
      }
      case 'HOW_FAR': {
        const rem = navManager.getRemainingSummary();
        if (!rem) {
          audioVoice.speak('No active destination right now.', { priority: PRIORITY.NAVIGATION, channel: 'response', force: true });
        } else {
          audioVoice.speak(
            `About ${rem.remainingMeters} meters left to ${rem.destinationName}, around ${rem.remainingMinutes} minutes walking.`,
            { priority: PRIORITY.NAVIGATION, channel: 'response', force: true }
          );
        }
        break;
      }
      case 'NEXT_STEP':
        if (!state.activeRouteInfo) {
          audioVoice.speak('No active route.', { priority: PRIORITY.NAVIGATION, channel: 'response', force: true });
        } else if (navManager.currentStepIndex >= navManager.route.steps.length - 1) {
          audioVoice.speak('You are approaching your destination.', { priority: PRIORITY.NAVIGATION, channel: 'response', force: true });
        } else {
          navManager.nextStep();
        }
        break;
      case 'PREV_STEP':
        if (!state.activeRouteInfo) {
          audioVoice.speak('No active route.', { priority: PRIORITY.NAVIGATION, channel: 'response', force: true });
        } else {
          navManager.prevStep();
        }
        break;
      case 'PAUSE_NAV':
        state.paused = true;
        audioVoice.speak('Navigation and alerts paused.', { priority: PRIORITY.STATUS, channel: 'response', force: true });
        break;
      case 'RESUME_NAV':
        state.paused = false;
        audioVoice.speak('Navigation and alerts resumed.', { priority: PRIORITY.STATUS, channel: 'response', force: true });
        break;
      case 'CLEAR_ROUTE':
        navManager.clearRoute();
        audioVoice.speak('Navigation cancelled.', { priority: PRIORITY.NAVIGATION, channel: 'response', force: true });
        break;
      case 'NAVIGATE':
        await interactiveNavigateSearch(intent.query, { isNearest: Boolean(intent.isNearest) });
        break;
      default: {
        const wordCount = String(intent.raw || '').trim().split(/\s+/).filter(Boolean).length;
        if (audioVoice.handsFreeEnabled && wordCount > 6) {
          els.assistantReplyLine.textContent = 'Ignored long unrecognized phrase.';
          break;
        }
        audioVoice.playEarcon('error');
        audioVoice.speak("Sorry, I didn't catch that. Say help to hear what you can say.", {
          priority: PRIORITY.DESCRIPTION,
          channel: 'response',
          force: true
        });
      }
    }
  } finally {
    syncDerivedState();
  }
}

function setPrivacyMode(enabled) {
  state.privacyMode = Boolean(enabled);
  audioVoice.setPrivacyMode(state.privacyMode);
  els.privacyModeBtn.textContent = state.privacyMode ? '🔒 Privacy: ON' : '🔒 Privacy: OFF';
  els.privacyModeBtn.setAttribute('aria-pressed', String(state.privacyMode));
  updateHandsFreeLabels();
  syncDerivedState();

  if (state.privacyMode) {
    audioVoice.speak(
      'Privacy mode enabled. Microphone listening is stopped. Camera safety alerts stay active if enabled.',
      { priority: PRIORITY.STATUS, force: true }
    );
  } else {
    audioVoice.speak(
      `Privacy mode off. ${settings.nickname || 'Assistant'} is ready.`,
      { priority: PRIORITY.STATUS, force: true }
    );
  }
}

function saveEmergencyContactFrom(nameRaw, phoneRaw, allowCall, { speakFeedback = true, focusEl = null } = {}) {
  const cleanName = sanitizeContactName(nameRaw);
  const cleanPhone = sanitizePhoneNumber(phoneRaw);

  if (allowCall && !cleanPhone) {
    if (els.setupAllowCallCheck) els.setupAllowCallCheck.checked = false;
    if (els.allowEmergencyCallToggle) els.allowEmergencyCallToggle.checked = false;
    if (focusEl) focusEl.focus();
    if (speakFeedback) {
      audioVoice.speak('Please enter a valid emergency phone number first.', {
        priority: PRIORITY.DESCRIPTION,
        force: true
      });
    }
    return false;
  }

  settings = saveSettings({
    emergencyContactName: cleanName,
    emergencyContactPhone: cleanPhone,
    allowEmergencyCall: Boolean(allowCall && cleanPhone)
  });
  syncSettingsUI();

  if (speakFeedback) {
    const label = cleanName || cleanPhone;
    const msg = settings.allowEmergencyCall
      ? `Emergency contact ${label} saved and direct SOS calling is allowed.`
      : cleanPhone
        ? `Emergency contact ${label} saved. Direct SOS calling is turned off.`
        : 'Emergency contact cleared.';
    audioVoice.speak(msg, { priority: PRIORITY.DESCRIPTION, force: true });
  }
  return true;
}

function dialEmergencyNumber(phone) {
  const cleanPhone = sanitizePhoneNumber(phone);
  if (!cleanPhone || typeof document === 'undefined') return false;
  try {
    const link = document.createElement('a');
    link.href = `tel:${cleanPhone}`;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    return true;
  } catch (_err) {
    return false;
  }
}

async function triggerSos() {
  audioVoice.ensureAudioContext();
  const phone = sanitizePhoneNumber(settings.emergencyContactPhone);
  const canCall = Boolean(settings.allowEmergencyCall && phone);
  const contactLabel = settings.emergencyContactName || phone;

  // Trigger tel: immediately in the gesture/command turn before any async fetch
  const callLaunched = canCall ? dialEmergencyNumber(phone) : false;

  const payload = {
    location: navManager.origin,
    activeDestination: state.activeRouteInfo?.destination?.name || null,
    hasEmergencyContact: Boolean(phone),
    callTriggered: callLaunched,
    note: 'Emergency SOS triggered by user'
  };

  const spoken = callLaunched
    ? `Emergency SOS triggered. Calling ${contactLabel}.`
    : phone
      ? 'Emergency SOS triggered. Direct calling is disabled in settings.'
      : 'Emergency SOS triggered. Location logged.';
  audioVoice.speak(spoken, { priority: PRIORITY.EMERGENCY, force: true });

  try {
    await fetch('/api/sos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
  } catch (_err) {
    // Offline fallback
  }
}

async function toggleAssistantActivation() {
  audioVoice.ensureAudioContext();
  if (!settings.setupCompleted || !settings.nickname) {
    openSetupWizard({ speakWelcome: false });
    await startVoiceNicknameSetup();
    return;
  }

  if (state.privacyMode) {
    setPrivacyMode(false);
    return;
  }

  const next = !audioVoice.handsFreeEnabled;
  if (next) {
    const cap = await audioVoice.refreshSpeechCapability();
    if (!cap.localSupported && !settings.allowOnlineSpeech) {
      openSetupWizard({ speakWelcome: false });
      audioVoice.speak(
        'On-device speech is unavailable in this browser. Please allow online speech in setup or use Privacy Mode.',
        { priority: PRIORITY.DESCRIPTION, force: true }
      );
      return;
    }
    audioVoice.setHandsFree(true);
    updateHandsFreeLabels();
    if (!state.welcomedReturningUser) {
      state.welcomedReturningUser = true;
      audioVoice.speak(`${settings.nickname} is ready.`, { priority: PRIORITY.DESCRIPTION, force: true });
    }
  } else {
    audioVoice.setHandsFree(false);
    updateHandsFreeLabels();
    audioVoice.speak('Voice listening paused.', { priority: PRIORITY.STATUS, force: true });
  }
}

// ============================================================
// Event Listeners & Initialization
// ============================================================

els.privacyModeBtn.addEventListener('click', () => {
  audioVoice.ensureAudioContext();
  setPrivacyMode(!state.privacyMode);
});

els.settingsToggleBtn.addEventListener('click', () => {
  const isHidden = els.settingsPanel.hidden;
  els.settingsPanel.hidden = !isHidden;
  els.settingsToggleBtn.setAttribute('aria-expanded', String(isHidden));
});
els.closeSettingsBtn.addEventListener('click', () => {
  els.settingsPanel.hidden = true;
  els.settingsToggleBtn.setAttribute('aria-expanded', 'false');
});

els.themeToggleBtn.addEventListener('click', () => {
  applyTheme(settings.theme === 'dark' ? 'light' : 'dark');
});

els.sosBtn.addEventListener('click', triggerSos);

// Setup controls
els.setupLanguageSelect.addEventListener('change', async (e) => {
  settings = saveSettings({ language: e.target.value });
  syncSettingsUI();
  await refreshSpeechDisclosure();
});
els.languageSelect.addEventListener('change', async (e) => {
  settings = saveSettings({ language: e.target.value });
  syncSettingsUI();
  await refreshSpeechDisclosure();
});

els.testVoiceBtn.addEventListener('click', () => {
  audioVoice.ensureAudioContext();
  const msg = settings.language === 'kn-IN'
    ? 'ಧ್ವನಿ ಪರೀಕ್ಷೆ ಯಶಸ್ವಿಯಾಗಿದೆ.'
    : 'Voice output is working clearly.';
  audioVoice.speak(msg, { priority: PRIORITY.DESCRIPTION, force: true });
});

els.requestPermsBtn.addEventListener('click', requestAllPermissionsAccessible);

els.installSpeechPackBtn.addEventListener('click', async () => {
  const ok = await installLocalSpeechPack(settings.language);
  await refreshSpeechDisclosure();
  audioVoice.speak(
    ok ? 'Offline speech pack installed.' : 'Could not install offline speech pack.',
    { priority: PRIORITY.STATUS, force: true }
  );
});

els.setupOnlineSpeechCheck.addEventListener('change', async (e) => {
  settings = saveSettings({ allowOnlineSpeech: e.target.checked });
  syncSettingsUI();
  await refreshSpeechDisclosure();
});

els.onlineSpeechToggle.addEventListener('change', async (e) => {
  settings = saveSettings({ allowOnlineSpeech: e.target.checked });
  syncSettingsUI();
  await refreshSpeechDisclosure();
});

els.fullVoiceSetupBtn.addEventListener('click', startVoiceNicknameSetup);
els.voiceNicknameBtn.addEventListener('click', startVoiceNicknameSetup);
els.confirmNicknameBtn.addEventListener('click', () => finalizeNickname(els.nicknameInput.value));
els.saveSetupEmergencyBtn?.addEventListener('click', () => {
  audioVoice.ensureAudioContext();
  const phone = sanitizePhoneNumber(els.setupEmergencyPhoneInput?.value);
  if (phone && els.setupAllowCallCheck) {
    els.setupAllowCallCheck.checked = true;
  }
  saveEmergencyContactFrom(
    els.setupEmergencyNameInput?.value,
    els.setupEmergencyPhoneInput?.value,
    Boolean(els.setupAllowCallCheck?.checked),
    { speakFeedback: true, focusEl: els.setupEmergencyPhoneInput }
  );
});
els.setupAllowCallCheck?.addEventListener('change', (e) => {
  audioVoice.ensureAudioContext();
  saveEmergencyContactFrom(
    els.setupEmergencyNameInput?.value,
    els.setupEmergencyPhoneInput?.value,
    e.target.checked,
    { speakFeedback: true, focusEl: els.setupEmergencyPhoneInput }
  );
});
els.skipSetupBtn.addEventListener('click', () => {
  els.setupSection.hidden = true;
  state.setupStep = null;
  audioVoice.setSetupCaptureMode(false);
  syncDerivedState();
});
els.reopenSetupBtn.addEventListener('click', () => {
  els.settingsPanel.hidden = true;
  openSetupWizard({ speakWelcome: false });
});

// Settings checkboxes
els.speechToggle.addEventListener('change', (e) => {
  settings = saveSettings({ speechEnabled: e.target.checked });
  syncSettingsUI();
});
els.soundCuesToggle.addEventListener('change', (e) => {
  settings = saveSettings({ soundCuesEnabled: e.target.checked });
  syncSettingsUI();
});
els.vibrationToggle.addEventListener('change', (e) => {
  settings = saveSettings({ vibrationEnabled: e.target.checked });
  syncSettingsUI();
});
els.segmentationToggle.addEventListener('change', async (e) => {
  settings = saveSettings({ segmentationEnabled: e.target.checked });
  if (e.target.checked && !sceneSegmenter.ready) {
    await loadAiModels();
  }
});
els.allowEmergencyCallToggle?.addEventListener('change', (e) => {
  audioVoice.ensureAudioContext();
  saveEmergencyContactFrom(
    els.settingsEmergencyNameInput?.value,
    els.settingsEmergencyPhoneInput?.value,
    e.target.checked,
    { speakFeedback: true, focusEl: els.settingsEmergencyPhoneInput }
  );
});
els.saveSettingsEmergencyBtn?.addEventListener('click', () => {
  audioVoice.ensureAudioContext();
  saveEmergencyContactFrom(
    els.settingsEmergencyNameInput?.value,
    els.settingsEmergencyPhoneInput?.value,
    Boolean(els.allowEmergencyCallToggle?.checked),
    { speakFeedback: true, focusEl: els.settingsEmergencyPhoneInput }
  );
});

// Main assistant controls
els.handsFreeStartBtn.addEventListener('click', () => {
  ensureMotionPermissionFromGesture();
  toggleAssistantActivation();
});
els.banner.addEventListener('click', (e) => {
  if (e.target.closest('button')) return;
  ensureMotionPermissionFromGesture();
  audioVoice.ensureAudioContext();
  if (!settings.setupCompleted || !settings.nickname) return;
  audioVoice.interruptAndListen();
});
els.voiceCmdBtn.addEventListener('click', async () => {
  ensureMotionPermissionFromGesture();
  audioVoice.ensureAudioContext();
  if (!settings.setupCompleted || !settings.nickname) {
    openSetupWizard({ speakWelcome: false });
    await startVoiceNicknameSetup();
    return;
  }
  audioVoice.interruptAndListen();
});
els.repeatBtn.addEventListener('click', () => audioVoice.repeatLast());
els.stopSpeakingBtn.addEventListener('click', () => audioVoice.silence());

// Vision source controls
els.startCamBtn.addEventListener('click', () => {
  ensureMotionPermissionFromGesture();
  startCamera();
});
els.stopCamBtn.addEventListener('click', stopActiveSource);
els.previewToggleBtn.addEventListener('click', () => setPreviewVisible(!state.previewVisible));
els.simToggleBtn.addEventListener('click', startDemoSimulation);
els.mediaUploadInput.addEventListener('change', (e) => handleMediaUpload(e.target.files?.[0]));

// Navigation controls
els.gpsBtn.addEventListener('click', () => navManager.requestLiveGps());
els.demoGpsBtn.addEventListener('click', () => navManager.useDemoLocation());
els.clearRouteBtn.addEventListener('click', () => navManager.clearRoute());
els.prevStepBtn.addEventListener('click', () => navManager.prevStep());
els.nextStepBtn.addEventListener('click', () => navManager.nextStep());

els.routeForm.addEventListener('submit', (e) => {
  e.preventDefault();
  ensureMotionPermissionFromGesture();
  audioVoice.ensureAudioContext();
  interactiveNavigateSearch(els.destInput.value);
});

document.querySelectorAll('.chip[data-query]').forEach((chip) => {
  chip.addEventListener('click', () => {
    ensureMotionPermissionFromGesture();
    audioVoice.ensureAudioContext();
    const q = chip.getAttribute('data-query');
    els.destInput.value = q;
    interactiveNavigateSearch(q);
  });
});

// Keyboard shortcuts
window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
  if (e.code === 'Space') {
    e.preventDefault();
    if (!settings.setupCompleted || !settings.nickname) {
      toggleAssistantActivation();
    } else {
      audioVoice.ensureAudioContext();
      audioVoice.interruptAndListen();
    }
  } else if (e.key === 'r' || e.key === 'R') {
    audioVoice.repeatLast();
  } else if (e.key === 'F9') {
    e.preventDefault();
    triggerSos();
  }
});

window.addEventListener('online', updateNetworkBadge);
window.addEventListener('offline', updateNetworkBadge);

// Offline Service Worker Registration (bypass HTTP cache when checking sw.js updates)
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' })
    .then((reg) => reg.update().catch(() => {}))
    .catch(() => {});
}

// Boot
applyTheme(settings.theme);
syncSettingsUI();
updateNetworkBadge();
audioVoice.refreshSpeechCapability();
refreshSpeechDisclosure();
loadAiModels();

if (!settings.setupCompleted || !settings.nickname) {
  openSetupWizard({ speakWelcome: false });
} else {
  els.setupSection.hidden = true;
  syncDerivedState();
  // Returning user greeting when speech synthesis is allowed without tap (or on first tap via toggleAssistantActivation)
  els.guidanceHeadline.textContent = 'Waiting for camera';
}
