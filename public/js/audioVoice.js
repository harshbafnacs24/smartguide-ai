// Privacy-First Voice Input, Single-Queue Priority TTS, Web Audio Earcons & Mobile Haptics
import { extractWakeCommand, checkLocalSpeechSupport } from './wakeWord.js';

export const PRIORITY = {
  STATUS: 'normal',
  DESCRIPTION: 'high',
  OBSTACLE: 'normal',
  NAVIGATION: 'high',
  EMERGENCY: 'emergency'
};

function priorityRank(p) {
  if (p === 'emergency' || p === 5) return 3;
  if (p === 'high' || p === 'navigation' || p === 4 || p === 3 || p === 2) return 2;
  return 1; // 'normal' / 'status' / 1
}

export function normalizeSpeechText(raw) {
  let text = String(raw || '').toLowerCase();
  // Strip punctuation except spaces/alphanumerics/Kannada
  text = text.replace(/[^\p{L}\p{N}\s]/gu, ' ');
  text = text.replace(/\b(?:cam|kamera)\b/g, 'camera');
  text = text.replace(/\b(?:please|hey|hi|ok|okay|can you|could you|kindly|tell me)\b/g, ' ');
  return text.replace(/\s+/g, ' ').trim();
}

export class AudioVoiceManager {
  constructor({
    onCommand,
    onSetupSpeech,
    onSetupNoSpeech,
    onWakeDetected,
    onWakeRejected,
    onListeningChange,
    onSpeechStatus,
    onSpeechError
  }) {
    this.onCommand = onCommand || (() => {});
    this.onSetupSpeech = onSetupSpeech || null;
    this.onSetupNoSpeech = onSetupNoSpeech || null;
    this.onWakeDetected = onWakeDetected || (() => {});
    this.onWakeRejected = onWakeRejected || (() => {});
    this.onListeningChange = onListeningChange || (() => {});
    this.onSpeechStatus = onSpeechStatus || (() => {});
    this.onSpeechError = onSpeechError || (() => {});

    this.speechEnabled = true;
    this.soundCuesEnabled = true;
    this.vibrationEnabled = true;
    this.speechRate = 1.0;

    this.handsFreeEnabled = false;
    this.privacyMode = false;
    this.setupCaptureMode = false;
    this.nickname = '';
    this.allowOnlineSpeech = false;
    this.useLocalSpeech = false;
    this._cachedSpeechCap = null;
    this.language = 'en-US';

    // Speech Queue State
    this._currentUtter = null;
    this._currentPriority = 0;
    this._waitingMsg = null;
    this._gapTimer = null;
    this.isSpeaking = false;

    this.lastSpokenText = '';
    this.lastSpokenAt = 0;
    this.lastBeepAt = 0;

    this.audioCtx = null;
    this.recognition = null;
    this.isListening = false;
    this._restartTimer = null;
    this._pausedForSpeech = false;
    this._consecutiveErrors = 0;
    this._speechUnlocked = false;
  }

  configure({ nickname, language, speechEnabled, soundCuesEnabled, vibrationEnabled, allowOnlineSpeech, speechRate }) {
    if (typeof nickname === 'string') this.nickname = nickname;
    if (typeof language === 'string') this.language = language;
    if (typeof speechEnabled === 'boolean') this.speechEnabled = speechEnabled;
    if (typeof soundCuesEnabled === 'boolean') this.soundCuesEnabled = soundCuesEnabled;
    if (typeof vibrationEnabled === 'boolean') this.vibrationEnabled = vibrationEnabled;
    if (typeof allowOnlineSpeech === 'boolean') this.allowOnlineSpeech = allowOnlineSpeech;
    if (typeof speechRate === 'number' && Number.isFinite(speechRate)) {
      this.speechRate = Math.max(0.6, Math.min(1.5, Number(speechRate.toFixed(2))));
    }
  }

  adjustRate(delta) {
    this.speechRate = Math.max(0.6, Math.min(1.5, Number((this.speechRate + delta).toFixed(2))));
    return this.speechRate;
  }

  setLanguage(lang) {
    this.language = lang;
    if (this.recognition && this.isListening) {
      this.stopVoiceRecognition();
      this.scheduleResumeListening(350);
    }
  }

  setSetupCaptureMode(enabled) {
    this.setupCaptureMode = Boolean(enabled);
  }

  setPrivacyMode(enabled) {
    this.privacyMode = Boolean(enabled);
    if (this.privacyMode) {
      this.handsFreeEnabled = false;
      clearTimeout(this._restartTimer);
      this.stopVoiceRecognition();
      this.onSpeechStatus('Privacy Mode: Microphone listening stopped.');
    }
  }

  setHandsFree(enabled) {
    if (this.privacyMode && enabled) return false;
    this.handsFreeEnabled = Boolean(enabled);
    this._consecutiveErrors = 0;
    if (!this.handsFreeEnabled) {
      clearTimeout(this._restartTimer);
      this.stopVoiceRecognition();
    } else if (!this.isSpeaking && !this._waitingMsg && !this._gapTimer && !this.isListening) {
      this.startVoiceRecognition({ quiet: true });
    }
    return this.handsFreeEnabled;
  }

  ensureAudioContext() {
    if (typeof window === 'undefined') return null;
    if (!this.audioCtx && (window.AudioContext || window.webkitAudioContext)) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      this.audioCtx = new Ctx();
    }
    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => {});
    }
    if (!this._speechUnlocked && 'speechSynthesis' in window) {
      this._speechUnlocked = true;
      try {
        const primer = new SpeechSynthesisUtterance('');
        primer.volume = 0;
        window.speechSynthesis.speak(primer);
      } catch (_e) {
        // Ignore primer error
      }
    }
    return this.audioCtx;
  }

  playTone(freq, durationSec = 0.1, type = 'sine', vol = 0.05, delaySec = 0) {
    if (!this.soundCuesEnabled) return;
    const ctx = this.ensureAudioContext();
    if (!ctx) return;
    const startAt = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, startAt);
    gain.gain.setValueAtTime(vol, startAt);
    gain.gain.exponentialRampToValueAtTime(0.001, startAt + durationSec);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(startAt);
    osc.stop(startAt + durationSec + 0.01);
  }

  playEarcon(kind) {
    if (!this.soundCuesEnabled) return;
    if (kind === 'start') {
      // Rising two-note chime
      this.playTone(520, 0.09, 'sine', 0.05, 0);
      this.playTone(780, 0.11, 'sine', 0.05, 0.09);
    } else if (kind === 'understood') {
      // Single clean blip
      this.playTone(680, 0.08, 'sine', 0.045, 0);
    } else if (kind === 'error') {
      // Falling tone
      this.playTone(460, 0.09, 'triangle', 0.045, 0);
      this.playTone(300, 0.12, 'triangle', 0.045, 0.09);
    }
  }

  playFeedback(urgency = 'low') {
    const now = performance.now();
    const minGap = urgency === 'emergency' ? 900 : urgency === 'moderate' ? 2000 : 3500;
    if (now - this.lastBeepAt < minGap) return;
    this.lastBeepAt = now;

    if (this.vibrationEnabled && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      if (urgency === 'emergency') navigator.vibrate([160, 70, 160]);
      else if (urgency === 'moderate') navigator.vibrate(75);
      else if (urgency === 'low') navigator.vibrate(25);
    }

    if (urgency === 'emergency') {
      this.playTone(840, 0.12, 'triangle', 0.065, 0);
    } else if (urgency === 'moderate') {
      this.playTone(560, 0.1, 'sine', 0.038, 0);
    }
  }

  scheduleResumeListening(delayMs = 400) {
    clearTimeout(this._restartTimer);
    if (this.privacyMode || !this.handsFreeEnabled || this.isSpeaking || this._waitingMsg || this._gapTimer || this.isListening) {
      return;
    }
    if (this._consecutiveErrors >= 4) return;
    this._restartTimer = setTimeout(() => {
      if (!this.privacyMode && this.handsFreeEnabled && !this.isSpeaking && !this._waitingMsg && !this._gapTimer && !this.isListening) {
        this.startVoiceRecognition({ quiet: true });
      }
    }, delayMs);
  }

  /**
   * Immediately stops speech and clears any waiting message in the queue.
   */
  silence() {
    clearTimeout(this._gapTimer);
    this._gapTimer = null;
    this._waitingMsg = null;
    this._currentUtter = null;
    this._currentPriority = 0;
    this.isSpeaking = false;
    this._pausedForSpeech = false;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    this.scheduleResumeListening(400);
  }

  /**
   * Barge-in: immediately cancels speech & queue and starts listening right away.
   */
  interruptAndListen() {
    this.ensureAudioContext();
    this.silence();
    return this.startVoiceRecognition({ singleTurn: true, playChime: true });
  }

  /**
   * Single-slot priority speech queue:
   * - Never cuts off a sentence midway, EXCEPT a new 'emergency' interrupts a non-emergency sentence.
   * - Keeps at most 1 waiting high/emergency message (replaces older waiting message; dropped if >4s old).
   * - Drops 'normal' priority messages while speaking.
   * - `force` skips repeat/interval filters only; never interrupts current speech.
   */
  speak(text, { priority = 'normal', minIntervalMs = 4500, force = false, onDone = null } = {}) {
    if (!text) return false;
    const now = Date.now();
    const perfNow = performance.now();
    const prio = priorityRank(priority);
    const sameText = text === this.lastSpokenText;

    if (!force) {
      if (sameText && perfNow - this.lastSpokenAt < minIntervalMs) return false;
      if (prio < 3 && perfNow - this.lastSpokenAt < minIntervalMs) return false;
    }

    const busySpeaking =
      this.isSpeaking ||
      this._gapTimer !== null ||
      (typeof window !== 'undefined' && 'speechSynthesis' in window && window.speechSynthesis.speaking);

    if (busySpeaking) {
      // Only a new emergency warning may interrupt a non-emergency utterance
      if (prio === 3 && this._currentPriority < 3) {
        clearTimeout(this._gapTimer);
        this._gapTimer = null;
        this._waitingMsg = null;
        this._currentUtter = null; // Ignore onend/onerror from interrupted utterance
        this.isSpeaking = false;
        this._currentPriority = 0;
        if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
          window.speechSynthesis.cancel();
        }
        return this._dispatchUtterance({ text, prio, onDone, nowMs: perfNow });
      }

      // Drop low-priority background guidance while busy
      if (prio <= 1) {
        return false;
      }

      // Replace waiting slot if new message is at least as important as current waiting slot
      if (!this._waitingMsg || prio >= this._waitingMsg.priority) {
        this._waitingMsg = { text, priority: prio, createdAt: now, onDone };
      }
      return true;
    }

    return this._dispatchUtterance({ text, prio, onDone, nowMs: perfNow });
  }

  _dispatchUtterance({ text, prio, onDone, nowMs }) {
    this.lastSpokenText = text;
    this.lastSpokenAt = nowMs;
    this.onSpeechStatus(text);

    const hasSynth = typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';
    if (!this.speechEnabled || !hasSynth) {
      if (onDone) onDone();
      this.scheduleResumeListening(400);
      return true;
    }

    // Pause ASR while speaking so the assistant never hears itself
    if (this.isListening && this.recognition) {
      this._pausedForSpeech = true;
      try {
        this.recognition.stop();
      } catch (_e) {
        // Ignore
      }
    }

    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = this.language;
    utter.rate = prio === 3 ? Math.min(1.5, Number((this.speechRate * 1.06).toFixed(2))) : this.speechRate;
    utter.pitch = 1.0;

    this._currentUtter = utter;
    this._currentPriority = prio;
    this.isSpeaking = true;

    const finish = () => {
      // Ignore events from an utterance that was already cut off
      if (this._currentUtter !== utter) return;
      this._currentUtter = null;
      this.isSpeaking = false;
      this._currentPriority = 0;
      this._pausedForSpeech = false;

      if (onDone) onDone();

      // Check waiting queue (drop if older than 4 seconds)
      const waiting = this._waitingMsg;
      this._waitingMsg = null;
      if (waiting && Date.now() - waiting.createdAt <= 4000) {
        this._gapTimer = setTimeout(() => {
          this._gapTimer = null;
          this._dispatchUtterance({
            text: waiting.text,
            prio: waiting.priority,
            onDone: waiting.onDone,
            nowMs: performance.now()
          });
        }, 450);
        return;
      }

      this.scheduleResumeListening(400);
    };

    utter.onend = finish;
    utter.onerror = finish;
    window.speechSynthesis.speak(utter);
    return true;
  }

  repeatLast() {
    if (this.lastSpokenText) {
      this.speak(this.lastSpokenText, { priority: 'high', force: true });
    } else {
      const msg = this.language === 'kn-IN' ? 'ಇನ್ನೂ ಯಾವುದೇ ಸೂಚನೆ ಇಲ್ಲ.' : 'No guidance spoken yet.';
      this.speak(msg, { priority: 'high', force: true });
    }
  }

  stopVoiceRecognition() {
    clearTimeout(this._restartTimer);
    if (this.recognition) {
      try {
        this.recognition.stop();
      } catch (_e) {
        // Ignore
      }
    }
  }

  async refreshSpeechCapability() {
    const info = await checkLocalSpeechSupport(this.language);
    this._cachedSpeechCap = info;
    this.useLocalSpeech = info.localSupported;
    return info;
  }

  startVoiceRecognition({ quiet = false, singleTurn = false, playChime = false } = {}) {
    if (this.privacyMode) {
      if (!quiet) {
        this.speak('Privacy mode is active. Turn off privacy mode to use voice commands.', {
          priority: 'high',
          force: true
        });
      }
      return false;
    }

    const SpeechRec = typeof window !== 'undefined'
      ? (window.SpeechRecognition || window.webkitSpeechRecognition)
      : null;
    if (!SpeechRec) {
      if (!quiet) {
        this.onSpeechError('unsupported');
        this.speak('Voice recognition is not supported in this browser.', { priority: 'high', force: true });
      }
      return false;
    }

    const cap = this._cachedSpeechCap || { localSupported: false };
    if (!cap.localSupported && !this.allowOnlineSpeech) {
      if (!quiet) {
        this.onSpeechError('online-consent-required');
        this.speak(
          'On-device voice recognition is unavailable. Enable online speech in setup or use screen controls.',
          { priority: 'high', force: true }
        );
      }
      return false;
    }

    if (this.isListening && this.recognition) {
      if (!quiet && !singleTurn) {
        this.handsFreeEnabled = false;
        this.stopVoiceRecognition();
      }
      return false;
    }

    if (this.isSpeaking || this._gapTimer) {
      this.scheduleResumeListening(400);
      return false;
    }

    this.recognition = new SpeechRec();
    this.recognition.lang = this.language;
    this.recognition.interimResults = false;
    this.recognition.maxAlternatives = 5;
    this.recognition.continuous = false;
    if (cap.localSupported && 'processLocally' in this.recognition) {
      this.recognition.processLocally = true;
    }

    this.recognition.onstart = () => {
      this.isListening = true;
      this.onListeningChange(true);
      if (playChime) this.playEarcon('start');
    };

    let gotResult = false;
    let lastError = null;

    this.recognition.onresult = (event) => {
      gotResult = true;
      this._consecutiveErrors = 0;
      const resultList = event.results[0];
      if (!resultList || resultList.length === 0) return;

      const alternatives = [];
      for (let i = 0; i < resultList.length; i++) {
        const t = (resultList[i]?.transcript || '').trim();
        if (t) alternatives.push(t);
      }
      if (alternatives.length === 0) return;

      if (this.setupCaptureMode && this.onSetupSpeech) {
        this.onSetupSpeech(alternatives[0]);
        return;
      }

      // Collect all wake-matched command strings across alternatives
      const extractedCommands = [];
      for (const alt of alternatives) {
        const gate = extractWakeCommand(alt, this.nickname);
        if (gate.activated) {
          extractedCommands.push(gate.commandText);
        }
      }

      if (extractedCommands.length === 0) {
        this.onWakeRejected();
        return;
      }

      this.onWakeDetected(this.nickname);
      if (extractedCommands.every((c) => !c)) {
        this.playEarcon('understood');
        this.speak('Yes, I am listening.', { priority: 'high', force: true });
        return;
      }

      this.onCommand(extractedCommands.filter(Boolean));
    };

    this.recognition.onerror = (event) => {
      const code = event.error;
      lastError = code;
      if (code === 'not-allowed' || code === 'service-not-allowed') {
        this.handsFreeEnabled = false;
        this.onSpeechError('permission-denied');
        return;
      }
      if (code === 'network') {
        this._consecutiveErrors += 1;
        this.onSpeechError('network');
        if (this._consecutiveErrors >= 4) {
          this.handsFreeEnabled = false;
          this.speak('Speech network is unavailable. Camera alerts remain active.', {
            priority: 'high',
            force: true
          });
        }
        return;
      }
      if (code !== 'no-speech' && code !== 'aborted') {
        this._consecutiveErrors += 1;
      }
    };

    this.recognition.onend = () => {
      this.isListening = false;
      this.onListeningChange(false);
      if (singleTurn && this.setupCaptureMode && !gotResult && lastError === 'no-speech' && this.onSetupNoSpeech) {
        this.onSetupNoSpeech();
        return;
      }
      if (!singleTurn && !this.privacyMode && this.handsFreeEnabled && !this._pausedForSpeech && !this.isSpeaking && !this._waitingMsg && !this._gapTimer) {
        const delay = this._consecutiveErrors > 0 ? Math.min(3000, 650 * this._consecutiveErrors) : 450;
        this.scheduleResumeListening(delay);
      }
    };

    try {
      this.recognition.start();
      return true;
    } catch (_err) {
      this.isListening = false;
      this.onListeningChange(false);
      return false;
    }
  }
}

export function parseVoiceIntent(rawCommand) {
  const norm = normalizeSpeechText(rawCommand);
  if (!norm) return { type: 'EMPTY' };

  // SOS only for explicit emergency phrases or exact "help me" (never "help me navigate")
  if (/\b(sos|emergency|call for help)\b/.test(norm) || norm === 'help me') {
    return { type: 'SOS' };
  }

  if (/\b(privacy mode|stop listening|mute mic|microphone off)\b/.test(norm)) {
    return { type: 'PRIVACY_MODE' };
  }
  if (/\b(change nickname|change your name|new nickname|rename)\b/.test(norm)) {
    return { type: 'CHANGE_NICKNAME' };
  }
  if (/^(?:help|commands|what can i say)$/.test(norm)) {
    return { type: 'HELP' };
  }
  if (/\b(kannada|ಕನ್ನಡ)\b/.test(norm)) {
    return { type: 'SET_LANG', lang: 'kn-IN' };
  }
  if (/\benglish\b/.test(norm)) {
    return { type: 'SET_LANG', lang: 'en-US' };
  }

  // Silence / Speech rate / Repeat
  if (/^(?:stop|quiet|stop speaking|stop talking|be quiet|silence)$/.test(norm)) {
    return { type: 'SILENCE' };
  }
  if (/\b(speak slower|slower|slow down speech)\b/.test(norm)) {
    return { type: 'RATE', delta: -0.15 };
  }
  if (/\b(speak faster|faster|speed up speech)\b/.test(norm)) {
    return { type: 'RATE', delta: 0.15 };
  }
  if (/\b(repeat|repeat that|say again|again)\b|ಮತ್ತೆ/.test(norm)) {
    return { type: 'REPEAT' };
  }

  // Preview & theme
  if (/\b(hide|off|disable|turn off)\s+(?:camera\s+)?(preview|video|screen)\b|\baudio only\b/.test(norm)) {
    return { type: 'HIDE_PREVIEW' };
  }
  if (/\b(show|on|enable|turn on)\s+(?:camera\s+)?(preview|video|screen)\b/.test(norm)) {
    return { type: 'SHOW_PREVIEW' };
  }
  if (/\b(light theme|light mode|day mode)\b/.test(norm)) return { type: 'THEME', theme: 'light' };
  if (/\b(dark theme|dark mode|night mode)\b/.test(norm)) return { type: 'THEME', theme: 'dark' };

  // Start / Stop camera or walking
  if (/\b(start walking|start monitoring|start obstacle detection|live camera)\b/.test(norm) ||
      /\b(start|open|turn on|enable)\s+(?:the\s+)?(?:live\s+)?camera\b/.test(norm)) {
    return { type: 'START_WALKING' };
  }
  if (/\b(stop|close|turn off|disable)\s+(?:the\s+)?(?:live\s+)?(camera|vision|walking|monitoring)\b/.test(norm)) {
    return { type: 'STOP_CAMERA' };
  }
  if (/\b(start|open|turn on)\s+(simulation|demo|sim)\b/.test(norm)) return { type: 'START_SIM' };
  if (/\b(stop|close|turn off)\s+(simulation|demo|sim)\b/.test(norm)) return { type: 'STOP_SIM' };

  // Scene & Side queries
  if (/\b(describe my surroundings|describe surroundings|describe scene|describe|around me|what do you see|scan)\b/.test(norm)) {
    return { type: 'DESCRIBE_SURROUNDINGS' };
  }
  if (/\b(what is in front|whats in front|what is ahead|whats ahead|anything in front)\b/.test(norm)) {
    return { type: 'DESCRIBE_SURROUNDINGS' };
  }
  if (/\b(what is on (?:my |the )?left|whats on (?:my |the )?left|on my left|check left)\b/.test(norm)) {
    return { type: 'WHAT_ON_SIDE', side: 'Left' };
  }
  if (/\b(what is on (?:my |the )?right|whats on (?:my |the )?right|on my right|check right)\b/.test(norm)) {
    return { type: 'WHAT_ON_SIDE', side: 'Right' };
  }
  if (/\b(how far is (?:the )?obstacle|obstacle distance|how close)\b/.test(norm)) {
    return { type: 'OBSTACLE_DISTANCE' };
  }

  // Yes / No questions
  if (/\b(is (?:the )?(?:traffic|road|street) (?:free|clear|empty)|traffic free|road clear)\b/.test(norm)) {
    return { type: 'YES_NO', question: 'TRAFFIC_FREE' };
  }
  if (/\b(is there (?:any )?traffic|any (?:cars?|vehicles?|bikes?|buses?|trucks?)|cars? coming|vehicles? coming)\b/.test(norm)) {
    return { type: 'YES_NO', question: 'ANY_TRAFFIC' };
  }
  if (/\b((?:can i|safe to) (?:go|turn|move|walk) left|is (?:the )?left (?:clear|free|safe))\b/.test(norm)) {
    return { type: 'YES_NO', question: 'SIDE_CLEAR_LEFT' };
  }
  if (/\b((?:can i|safe to) (?:go|turn|move|walk) right|is (?:the )?right (?:clear|free|safe))\b/.test(norm)) {
    return { type: 'YES_NO', question: 'SIDE_CLEAR_RIGHT' };
  }
  if (/\b(is (?:it )?safe(?: to (?:walk|cross|go|move))?|can i (?:walk|cross|go|move)(?: forward| ahead)?|is (?:the )?(?:path|way|front) (?:clear|free|safe)|path clear|clear path)\b/.test(norm)) {
    return { type: 'YES_NO', question: 'PATH_CLEAR' };
  }
  if (/\b(is there (?:a |an |any )?(?:obstacle|wall|barrier|person|car|something|anything)(?: ahead)?|any (?:obstacle|wall)|is (?:anything|anyone|someone|something) (?:ahead|there|in front))\b/.test(norm)) {
    return { type: 'YES_NO', question: 'ANY_OBSTACLE' };
  }

  // Navigation queries
  if (/\b(am i (?:going|moving|walking|heading) (?:the )?right way|right direction|right way|check direction|which direction|am i on track)\b/.test(norm)) {
    return { type: 'CHECK_DIRECTION' };
  }
  if (/\b(how far is my destination|how far|distance to destination|remaining|how long|minutes left|eta)\b/.test(norm)) {
    return { type: 'HOW_FAR' };
  }
  if (/\b(pause navigation|pause guidance|pause)\b|ನಿಲ್ಲಿ/.test(norm)) {
    return { type: 'PAUSE_NAV' };
  }
  if (/\b(resume navigation|resume guidance|resume|continue)\b|ಮುಂದುವರಿಸಿ/.test(norm)) {
    return { type: 'RESUME_NAV' };
  }
  if (/^(?:help me navigate|start navigation|navigate|navigation|guide me|take me somewhere)$/.test(norm)) {
    return { type: 'START_NAV' };
  }
  if (/\b(where to go|where should i go|which way|where am i|status|route status)\b/.test(norm)) {
    return { type: 'WHERE_TO_GO' };
  }
  if (/\b(next step|next instruction|next turn|next|done)\b/.test(norm)) {
    return { type: 'NEXT_STEP' };
  }
  if (/\b(previous step|prev step|back step|go back)\b/.test(norm)) {
    return { type: 'PREV_STEP' };
  }
  if (/\b(clear|cancel|stop)\s+(?:the\s+)?(route|navigation)\b/.test(norm)) {
    return { type: 'CLEAR_ROUTE' };
  }

  const nearestMatch = norm.match(/\b(?:where is (?:the )?|nearest|closest|find)\s+(?:the\s+)?(.+)/);
  if (nearestMatch && nearestMatch[1]) {
    return { type: 'NAVIGATE', query: nearestMatch[1].trim() };
  }
  if (/ಆಸ್ಪತ್ರೆ/.test(String(rawCommand || ''))) {
    return { type: 'NAVIGATE', query: 'hospital' };
  }
  const navMatch = norm.match(/(?:take me to|navigate to|go to|route to|directions to|how do i get to|get to)\s+(?:the\s+)?(.+)/);
  if (navMatch && navMatch[1]) {
    return { type: 'NAVIGATE', query: navMatch[1].trim() };
  }

  return { type: 'UNKNOWN', raw: norm };
}

export function parseBestIntent(alternatives) {
  const list = Array.isArray(alternatives) ? alternatives : [alternatives];
  let fallback = { type: 'UNKNOWN', raw: normalizeSpeechText(list[0] || '') };
  for (const alt of list) {
    const intent = parseVoiceIntent(alt);
    if (intent.type !== 'UNKNOWN' && intent.type !== 'EMPTY') {
      return intent;
    }
    if (intent.raw && !fallback.raw) fallback = intent;
  }
  return fallback;
}
