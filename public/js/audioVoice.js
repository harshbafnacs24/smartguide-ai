// Privacy-First Voice Input, Single-Queue Priority TTS, Per-Channel Cooldowns & Mobile Haptics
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
    this._utterWatchdog = null;
    this.isSpeaking = false;

    this.lastSpokenText = '';
    this.lastSpokenAt = 0;
    this._lastSpokenByChannel = new Map();
    this.lastBeepAt = 0;

    this.audioCtx = null;
    this.recognition = null;
    this.isListening = false;
    this._sessionToken = 0;
    this._pendingStartOpts = null;
    this.armedUntilMs = 0;
    this._restartTimer = null;
    this._pausedForSpeech = false;
    this._consecutiveErrors = 0;
    this._speechUnlocked = false;
  }

  armFollowUp(durationMs = 15000) {
    this.armedUntilMs = Math.max(this.armedUntilMs, Date.now() + durationMs);
  }

  isArmed() {
    return Date.now() <= this.armedUntilMs;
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
      this.playTone(520, 0.09, 'sine', 0.05, 0);
      this.playTone(780, 0.11, 'sine', 0.05, 0.09);
    } else if (kind === 'understood') {
      this.playTone(680, 0.08, 'sine', 0.045, 0);
    } else if (kind === 'error') {
      this.playTone(460, 0.09, 'triangle', 0.045, 0);
      this.playTone(300, 0.12, 'triangle', 0.045, 0.09);
    }
  }

  playFeedback(urgency = 'low') {
    const now = performance.now();
    const minGap = urgency === 'emergency' ? 1400 : urgency === 'moderate' ? 3000 : 4500;
    if (now - this.lastBeepAt < minGap) return;
    this.lastBeepAt = now;

    if (this.vibrationEnabled && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      if (urgency === 'emergency') navigator.vibrate([150, 70, 150]);
      else if (urgency === 'moderate') navigator.vibrate(70);
      else if (urgency === 'low') navigator.vibrate(25);
    }

    if (urgency === 'emergency') {
      this.playTone(840, 0.12, 'triangle', 0.06, 0);
    } else if (urgency === 'moderate') {
      this.playTone(560, 0.09, 'sine', 0.035, 0);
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
    clearTimeout(this._utterWatchdog);
    this._gapTimer = null;
    this._utterWatchdog = null;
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
   * Single-slot priority speech queue with per-channel cooldowns:
   * - Never cuts off a sentence midway, EXCEPT a new 'emergency' interrupts a non-emergency sentence.
   * - Keeps at most 1 waiting high/emergency message (replaces older waiting message; dropped if >5s old).
   * - Drops 'normal' priority messages while speaking.
   * - Per-channel cooldown prevents obstacle cautions from starving navigation turns and vice versa.
   */
  speak(text, { priority = 'normal', channel = 'default', minIntervalMs = 4500, force = false, onDone = null } = {}) {
    if (!text) return false;
    const now = Date.now();
    const perfNow = performance.now();
    const prio = priorityRank(priority);
    const sameText = text === this.lastSpokenText;
    const hasChannelHistory = this._lastSpokenByChannel.has(channel);
    const channelLastAt = hasChannelHistory ? this._lastSpokenByChannel.get(channel) : -Infinity;

    if (!force) {
      if (sameText && this.lastSpokenAt > 0 && perfNow - this.lastSpokenAt < minIntervalMs) return false;
      if (prio < 3 && hasChannelHistory && perfNow - channelLastAt < minIntervalMs) return false;
    }

    const busySpeaking =
      this.isSpeaking ||
      this._gapTimer !== null ||
      (typeof window !== 'undefined' && 'speechSynthesis' in window && window.speechSynthesis.speaking);

    if (busySpeaking) {
      // Only a new emergency warning may interrupt a non-emergency utterance
      if (prio === 3 && this._currentPriority < 3) {
        clearTimeout(this._gapTimer);
        clearTimeout(this._utterWatchdog);
        this._gapTimer = null;
        this._utterWatchdog = null;
        this._waitingMsg = null;
        this._currentUtter = null;
        this.isSpeaking = false;
        this._currentPriority = 0;
        if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
          window.speechSynthesis.cancel();
        }
        return this._dispatchUtterance({ text, prio, channel, onDone, nowMs: perfNow });
      }

      // Drop low-priority background guidance while busy
      if (prio <= 1) {
        return false;
      }

      // Replace waiting slot if new message is at least as important as current waiting slot
      if (!this._waitingMsg || prio >= this._waitingMsg.priority) {
        this._waitingMsg = { text, priority: prio, channel, createdAt: now, onDone };
      }
      return true;
    }

    return this._dispatchUtterance({ text, prio, channel, onDone, nowMs: perfNow });
  }

  _dispatchUtterance({ text, prio, channel = 'default', onDone, nowMs }) {
    this.lastSpokenText = text;
    this.lastSpokenAt = nowMs;
    this._lastSpokenByChannel.set(channel, nowMs);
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
      if (this._currentUtter !== utter) return;
      clearTimeout(this._utterWatchdog);
      this._utterWatchdog = null;
      this._currentUtter = null;
      this.isSpeaking = false;
      this._currentPriority = 0;
      this._pausedForSpeech = false;

      if (onDone) onDone();

      const waiting = this._waitingMsg;
      this._waitingMsg = null;
      if (waiting && Date.now() - waiting.createdAt <= 5000) {
        this._gapTimer = setTimeout(() => {
          this._gapTimer = null;
          this._dispatchUtterance({
            text: waiting.text,
            prio: waiting.priority,
            channel: waiting.channel,
            onDone: waiting.onDone,
            nowMs: performance.now()
          });
        }, 420);
        return;
      }

      this.scheduleResumeListening(380);
    };

    utter.onend = finish;
    utter.onerror = finish;
    // Safety watchdog in case browser speechSynthesis drops onend
    const watchdogMs = Math.max(4500, Math.round((text.length * 110) / this.speechRate) + 2500);
    clearTimeout(this._utterWatchdog);
    this._utterWatchdog = setTimeout(() => {
      if (this._currentUtter === utter) {
        try {
          window.speechSynthesis.cancel();
        } catch (_e) {
          // Ignore
        }
        finish();
      }
    }, watchdogMs);

    window.speechSynthesis.speak(utter);
    return true;
  }

  repeatLast() {
    if (this.lastSpokenText) {
      this.speak(this.lastSpokenText, { priority: 'high', channel: 'response', force: true });
    } else {
      const msg = this.language === 'kn-IN' ? 'ಇನ್ನೂ ಯಾವುದೇ ಸೂಚನೆ ಇಲ್ಲ.' : 'No guidance spoken yet.';
      this.speak(msg, { priority: 'high', channel: 'response', force: true });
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
          channel: 'status',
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
        this.speak('Voice recognition is not supported in this browser.', { priority: 'high', channel: 'status', force: true });
      }
      return false;
    }

    const cap = this._cachedSpeechCap || { localSupported: false };
    if (!cap.localSupported && !this.allowOnlineSpeech) {
      if (!quiet) {
        this.onSpeechError('online-consent-required');
        this.speak(
          'On-device voice recognition is unavailable. Enable online speech in setup or use screen controls.',
          { priority: 'high', channel: 'status', force: true }
        );
      }
      return false;
    }

    if (this.isListening && this.recognition) {
      if (singleTurn) {
        this._pendingStartOpts = { quiet, singleTurn, playChime };
        this.stopVoiceRecognition();
        return true;
      }
      if (!quiet) {
        this.handsFreeEnabled = false;
        this.stopVoiceRecognition();
      }
      return false;
    }

    if (this.isSpeaking || this._gapTimer) {
      if (singleTurn) {
        this._pendingStartOpts = { quiet, singleTurn, playChime };
      } else {
        this.scheduleResumeListening(400);
      }
      return false;
    }

    const token = ++this._sessionToken;
    const rec = new SpeechRec();
    this.recognition = rec;
    rec.lang = this.language;
    rec.interimResults = false;
    rec.maxAlternatives = 5;
    rec.continuous = false;
    if (cap.localSupported && 'processLocally' in rec) {
      rec.processLocally = true;
    }

    rec.onstart = () => {
      if (token !== this._sessionToken) return;
      this.isListening = true;
      this.onListeningChange(true);
      if (playChime) this.playEarcon('start');
    };

    let gotResult = false;
    let lastError = null;

    rec.onresult = (event) => {
      if (token !== this._sessionToken) return;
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

      const extractedCommands = [];
      for (const alt of alternatives) {
        const gate = extractWakeCommand(alt, this.nickname);
        if (gate.activated) {
          extractedCommands.push(gate.commandText);
        }
      }

      // Direct push-to-talk (Speak Command / Space) or armed follow-up window accepts commands without repeating nickname
      if (extractedCommands.length === 0) {
        if (singleTurn || this.isArmed() || !this.nickname) {
          this.armedUntilMs = 0;
          this.onWakeDetected(this.nickname);
          this.onCommand(alternatives);
          return;
        }
        this.onWakeRejected(alternatives[0]);
        return;
      }

      this.armedUntilMs = 0;
      this.onWakeDetected(this.nickname);
      if (extractedCommands.every((c) => !c)) {
        this.playEarcon('understood');
        this.armFollowUp(15000);
        this.speak('Yes, I am listening.', { priority: 'high', channel: 'response', force: true });
        return;
      }

      this.onCommand(extractedCommands.filter(Boolean));
    };

    rec.onerror = (event) => {
      if (token !== this._sessionToken) return;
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
            channel: 'status',
            force: true
          });
        }
        return;
      }
      if (code !== 'no-speech' && code !== 'aborted') {
        this._consecutiveErrors += 1;
      }
    };

    rec.onend = () => {
      if (token !== this._sessionToken) return;
      this.isListening = false;
      this.onListeningChange(false);

      if (this._pendingStartOpts) {
        const nextOpts = this._pendingStartOpts;
        this._pendingStartOpts = null;
        this.startVoiceRecognition(nextOpts);
        return;
      }

      if (singleTurn && this.setupCaptureMode && !gotResult && lastError === 'no-speech' && this.onSetupNoSpeech) {
        this.onSetupNoSpeech();
        return;
      }
      if (!this.privacyMode && this.handsFreeEnabled && !this._pausedForSpeech && !this.isSpeaking && !this._waitingMsg && !this._gapTimer) {
        const delay = this._consecutiveErrors > 0 ? Math.min(3000, 650 * this._consecutiveErrors) : 280;
        this.scheduleResumeListening(delay);
      }
    };

    try {
      rec.start();
      return true;
    } catch (_err) {
      if (token === this._sessionToken) {
        this.isListening = false;
        this.onListeningChange(false);
      }
      return false;
    }
  }
}

function cleanPlaceQuery(raw) {
  let q = String(raw || '').trim();
  q = q.replace(/^(?:me\s+to|me\s+a|me\s+the|to|for)\s+/i, '');
  const isNearest = /\b(?:nearest|closest|near me|nearby|close by)\b/i.test(q);
  q = q.replace(/\b(?:near me|nearby|around me|around here|close to me|close by|nearest|closest)\b/gi, ' ');
  q = q.replace(/^(?:a|an|the|some|any)\s+/i, '');
  q = q.replace(/\s+/g, ' ').trim();
  return { query: q, isNearest };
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
  if (/\b(is there (?:a |an |any )?(?:obstacle|wall|barrier|door|stairs|steps|person|car|something|anything)(?: ahead)?|any (?:obstacle|wall|stairs|door)|is (?:anything|anyone|someone|something) (?:ahead|there|in front))\b/.test(norm)) {
    return { type: 'YES_NO', question: 'ANY_OBSTACLE' };
  }

  // Street location & Navigation queries
  if (/\b(where am i|what street am i on|which street am i on|what road is this|my current location|current location|current address)\b/.test(norm)) {
    return { type: 'WHERE_AM_I' };
  }
  if (/\b(am i (?:going|moving|walking|heading) (?:the )?right way|right direction|right way|check direction|which direction|am i on track)\b/.test(norm)) {
    return { type: 'CHECK_DIRECTION' };
  }
  if (
    /^(?:how far|eta|remaining|how long|how long left|how many minutes)$/.test(norm) ||
    /\b(how far (?:is (?:my|the) destination|am i|left|to go)|distance to destination|minutes left)\b/.test(norm)
  ) {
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
  if (/\b(where to go|where should i go|which way|status|route status|overview)\b/.test(norm)) {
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
  if (/ಆಸ್ಪತ್ರೆ/.test(String(rawCommand || ''))) {
    return { type: 'NAVIGATE', query: 'hospital', isNearest: true };
  }

  // Explicit navigation / street search phrases (handles "navigate me to ...", "navigate me nearest ...", etc.)
  const navRegex =
    /(?:i want to go to|i need to go to|take me(?:\s+to)?|navigate(?:\s+me)?(?:\s+to)?|guide(?:\s+me)?(?:\s+to)?|walk to|head to|lead me to|direct me to|go to|route to|directions (?:to|for)|how do i get to|how far is|get to|search for|search)\s+(.+)/;
  const navMatch = norm.match(navRegex);
  if (navMatch && navMatch[1]) {
    const cleaned = cleanPlaceQuery(navMatch[1]);
    if (cleaned.query) {
      return { type: 'NAVIGATE', query: cleaned.query, isNearest: cleaned.isNearest };
    }
  }

  const nearestMatch = norm.match(/\b(?:where is|nearest|closest|find)\s+(.+)/);
  if (nearestMatch && nearestMatch[1]) {
    const isNearestHint = /\b(?:nearest|closest)\b/.test(norm);
    const cleaned = cleanPlaceQuery(nearestMatch[1]);
    if (cleaned.query) {
      return { type: 'NAVIGATE', query: cleaned.query, isNearest: isNearestHint || cleaned.isNearest };
    }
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
