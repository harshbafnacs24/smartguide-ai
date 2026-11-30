// Voice Input (Hands-Free Turn-Taking ASR), Calm Priority TTS Guidance, Proximity Beeps & Haptics

export class AudioVoiceManager {
  constructor({ onTranscript, onListeningChange, onLog }) {
    this.onTranscript = onTranscript;
    this.onListeningChange = onListeningChange || (() => {});
    this.onLog = onLog || (() => {});
    this.audioEnabled = true;
    this.beepsEnabled = true;
    this.handsFreeEnabled = false;
    this.language = 'en-US';
    this.lastSpokenText = '';
    this.lastSpokenAt = 0;
    this.lastBeepAt = 0;
    this.alertCount = 0;
    this.audioCtx = null;
    this.recognition = null;
    this.isListening = false;
    this.isSpeaking = false;
    this._restartTimer = null;
    this._pausedForSpeech = false;
  }

  setLanguage(lang) {
    this.language = lang;
    if (this.recognition && this.isListening) {
      this.stopVoiceRecognition();
      this.scheduleResumeListening(300);
    }
  }

  setHandsFree(enabled) {
    this.handsFreeEnabled = enabled;
    if (!enabled) {
      clearTimeout(this._restartTimer);
      this.stopVoiceRecognition();
    } else if (!this.isSpeaking && !this.isListening) {
      this.startVoiceRecognition({ quiet: true });
    }
  }

  setAudioEnabled(enabled) {
    this.audioEnabled = enabled;
    if (!enabled && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      this.isSpeaking = false;
    }
  }

  setBeepsEnabled(enabled) {
    this.beepsEnabled = enabled;
  }

  ensureAudioContext() {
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
        // ignore if blocked
      }
    }
    return this.audioCtx;
  }

  playProximityTone(severity, distanceMeters) {
    if (!this.audioEnabled || !this.beepsEnabled) return;
    const now = performance.now();
    // Gentle pacing: only beep rapidly on danger, soft single chime on caution
    const interval = severity === 'danger' ? 680 : 2400;
    if (now - this.lastBeepAt < interval) return;
    this.lastBeepAt = now;

    if (navigator.vibrate) {
      if (severity === 'danger') navigator.vibrate([120, 60, 120]);
      else if (severity === 'caution') navigator.vibrate(50);
    }

    const ctx = this.ensureAudioContext();
    if (!ctx) return;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = severity === 'danger' ? 'triangle' : 'sine';
    const freq = severity === 'danger' ? 760 : Math.max(360, 560 - (distanceMeters || 2) * 40);
    osc.frequency.setValueAtTime(freq, ctx.currentTime);

    gain.gain.setValueAtTime(severity === 'danger' ? 0.065 : 0.035, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.11);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.12);
  }

  scheduleResumeListening(delayMs = 450) {
    clearTimeout(this._restartTimer);
    if (!this.handsFreeEnabled || this.isSpeaking || this.isListening) return;
    this._restartTimer = setTimeout(() => {
      if (this.handsFreeEnabled && !this.isSpeaking && !this.isListening) {
        this.startVoiceRecognition({ quiet: true });
      }
    }, delayMs);
  }

  speak(text, { priority = 'normal', minIntervalMs = 4500, force = false } = {}) {
    if (!text) return false;
    const now = performance.now();
    const sameText = text === this.lastSpokenText;

    // Drop stale non-emergency chatter if TTS is already speaking so speech never clumps up
    if (
      priority !== 'emergency' &&
      !force &&
      'speechSynthesis' in window &&
      window.speechSynthesis.speaking
    ) {
      return false;
    }

    if (!force) {
      if (sameText && now - this.lastSpokenAt < minIntervalMs * 1.5) return false;
      if (priority !== 'emergency' && now - this.lastSpokenAt < minIntervalMs) return false;
    }

    this.lastSpokenText = text;
    this.lastSpokenAt = now;
    this.alertCount += 1;
    this.onLog(`TTS [${priority}]: ${text}`);

    if (!this.audioEnabled || !('speechSynthesis' in window)) {
      return true;
    }

    if (priority === 'emergency' || force) {
      window.speechSynthesis.cancel();
    }

    // Pause ASR while speaking so the app does not hear its own voice
    if (this.isListening && this.recognition) {
      this._pausedForSpeech = true;
      try {
        this.recognition.stop();
      } catch (_e) {
        // ignore
      }
    }

    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = this.language;
    utter.rate = priority === 'emergency' ? 1.05 : 0.96;
    utter.pitch = 1.0;

    this.isSpeaking = true;
    const doneSpeaking = () => {
      this.isSpeaking = false;
      this._pausedForSpeech = false;
      this.scheduleResumeListening(420);
    };
    utter.onend = doneSpeaking;
    utter.onerror = doneSpeaking;

    window.speechSynthesis.speak(utter);
    return true;
  }

  repeatLast() {
    if (this.lastSpokenText) {
      this.speak(this.lastSpokenText, { priority: 'high', force: true });
    } else {
      const msg =
        this.language === 'kn-IN'
          ? 'ಇನ್ನೂ ಯಾವುದೇ ಸೂಚನೆ ಇಲ್ಲ.'
          : 'No guidance spoken yet.';
      this.speak(msg, { force: true });
    }
  }

  stopVoiceRecognition() {
    clearTimeout(this._restartTimer);
    if (this.recognition) {
      try {
        this.recognition.stop();
      } catch (_e) {
        // ignore
      }
    }
  }

  startVoiceRecognition({ quiet = false } = {}) {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      if (!quiet) {
        this.onLog('SpeechRecognition API unavailable in this browser.');
        this.speak('Voice input is not supported in this browser.', { force: true });
      }
      return false;
    }

    if (this.isListening && this.recognition) {
      if (!quiet) {
        this.handsFreeEnabled = false;
        this.stopVoiceRecognition();
      }
      return false;
    }

    if (this.isSpeaking) {
      this.scheduleResumeListening(450);
      return false;
    }

    this.recognition = new SpeechRec();
    this.recognition.lang = this.language;
    this.recognition.interimResults = false;
    this.recognition.maxAlternatives = 1;
    this.recognition.continuous = false;

    this.recognition.onstart = () => {
      this.isListening = true;
      this.onListeningChange(true);
      if (!quiet) this.onLog(`Listening (${this.language})...`);
    };

    this.recognition.onresult = (event) => {
      const transcript = event.results[0]?.[0]?.transcript?.trim() || '';
      if (transcript) {
        this.onLog(`Voice Input: "${transcript}"`);
        this.onTranscript(transcript);
      }
    };

    this.recognition.onerror = (event) => {
      if (event.error !== 'no-speech' && event.error !== 'aborted') {
        this.onLog(`Voice recognition error: ${event.error}`);
      }
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        this.handsFreeEnabled = false;
      }
    };

    this.recognition.onend = () => {
      this.isListening = false;
      this.onListeningChange(false);
      if (this.handsFreeEnabled && !this._pausedForSpeech && !this.isSpeaking) {
        this.scheduleResumeListening(550);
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

export function parseVoiceIntent(rawText) {
  const text = rawText.trim();
  const lower = text.toLowerCase();

  if (/\b(sos|emergency|help me)\b/.test(lower)) {
    return { type: 'SOS' };
  }
  if (/\b(help|commands|what can i say)\b/.test(lower)) {
    return { type: 'HELP' };
  }
  if (/\b(kannada|ಕನ್ನಡ)\b/.test(lower)) {
    return { type: 'SET_LANG', lang: 'kn-IN' };
  }
  if (/\benglish\b/.test(lower)) {
    return { type: 'SET_LANG', lang: 'en-US' };
  }

  // Camera preview & theme voice commands
  if (/\b(hide|off|disable|turn off)\s+(?:camera\s+)?(preview|video|screen)\b|\baudio only\b/.test(lower)) {
    return { type: 'HIDE_PREVIEW' };
  }
  if (/\b(show|on|enable|turn on)\s+(?:camera\s+)?(preview|video|screen)\b/.test(lower)) {
    return { type: 'SHOW_PREVIEW' };
  }
  if (/\b(light\s+(theme|mode)|day\s+mode)\b/.test(lower)) {
    return { type: 'THEME', theme: 'light' };
  }
  if (/\b(dark\s+(theme|mode)|night\s+mode)\b/.test(lower)) {
    return { type: 'THEME', theme: 'dark' };
  }

  // Camera & simulation commands (supports "start cam", "start live cam", "stop live cam", etc.)
  if (/\b(start|open|turn on|enable)\s+(?:live\s+)?(cam|camera|vision)\b/.test(lower)) {
    return { type: 'START_CAMERA' };
  }
  if (/\b(stop|close|turn off|disable)\s+(?:live\s+)?(cam|camera|vision)\b/.test(lower)) {
    return { type: 'STOP_CAMERA' };
  }
  if (/\b(start|open|turn on)\s+(simulation|demo|sim)\b/.test(lower)) {
    return { type: 'START_SIM' };
  }
  if (/\b(stop|close|turn off)\s+(simulation|demo|sim)\b/.test(lower)) {
    return { type: 'STOP_SIM' };
  }

  // Direct Yes / No decision questions
  if (/\b(is (the )?(traffic|road|street) (free|clear|empty)|traffic free|road clear)\b/.test(lower)) {
    return { type: 'YES_NO', question: 'TRAFFIC_FREE' };
  }
  if (/\b(is there (any )?traffic|any (cars?|vehicles?|bikes?|buses?|trucks?)|cars? coming|vehicles? coming)\b/.test(lower)) {
    return { type: 'YES_NO', question: 'ANY_TRAFFIC' };
  }
  if (/\b((can i|safe to) (go|turn|move|walk) left|is (the )?left (clear|free|safe))\b/.test(lower)) {
    return { type: 'YES_NO', question: 'SIDE_CLEAR_LEFT' };
  }
  if (/\b((can i|safe to) (go|turn|move|walk) right|is (the )?right (clear|free|safe))\b/.test(lower)) {
    return { type: 'YES_NO', question: 'SIDE_CLEAR_RIGHT' };
  }
  if (/\b(is (it )?safe( to (walk|cross|go|move))?|can i (walk|cross|go|move)( forward| ahead)?|is (the )?(path|way|front) (clear|free|safe))\b/.test(lower)) {
    return { type: 'YES_NO', question: 'PATH_CLEAR' };
  }
  if (/\b(is (anything|anyone|someone|any obstacle|something) (ahead|there|in front))\b/.test(lower)) {
    return { type: 'YES_NO', question: 'ANY_OBSTACLE' };
  }

  if (/\b(what is ahead|what's ahead|whats ahead|scan|check path|around me|what do you see)\b/.test(lower)) {
    return { type: 'SCAN' };
  }
  if (/\b(am i (going|moving|walking|heading) (the )?right way|right direction|right way|check direction|which direction|am i on track)\b/.test(lower)) {
    return { type: 'CHECK_DIRECTION' };
  }
  if (/^(?:start\s+navigation|navigate|navigation|guide me|take me somewhere|help me navigate)$/.test(lower)) {
    return { type: 'START_NAV' };
  }
  if (/\b(where to go|where should i go|which way|where am i|status|route status)\b/.test(lower)) {
    return { type: 'WHERE_TO_GO' };
  }
  if (/\b(how far|distance|remaining|how long|minutes left|eta)\b/.test(lower)) {
    return { type: 'HOW_FAR' };
  }
  if (/\b(overview|all steps|route summary|steps left)\b/.test(lower)) {
    return { type: 'OVERVIEW' };
  }
  if (/\b(next step|next turn|next|done|reached)\b/.test(lower)) {
    return { type: 'NEXT_STEP' };
  }
  if (/\b(previous step|prev step|back step|go back)\b/.test(lower)) {
    return { type: 'PREV_STEP' };
  }
  if (/\b(clear|cancel|stop)\s+(route|navigation)\b/.test(lower)) {
    return { type: 'CLEAR_ROUTE' };
  }
  if (/\b(pause|quiet|mute|stop guidance|be quiet|sleep)\b|ನಿಲ್ಲಿ/.test(lower)) {
    return { type: 'PAUSE' };
  }
  if (/\b(resume|continue|unmute|start guidance)\b|ಮುಂದುವರಿಸಿ/.test(lower)) {
    return { type: 'RESUME' };
  }
  if (/\b(repeat|say again|again)\b|ಮತ್ತೆ/.test(lower)) {
    return { type: 'REPEAT' };
  }
  if (/\b(nearest|find)\s+(hospital|pharmacy|bus stop|police|atm|metro)\b/.test(lower)) {
    const match = lower.match(/\b(hospital|pharmacy|bus stop|police|atm|metro)\b/);
    return { type: 'NAVIGATE', query: match[1] };
  }
  if (/ಆಸ್ಪತ್ರೆ/.test(text)) {
    return { type: 'NAVIGATE', query: 'hospital' };
  }
  const navMatch = lower.match(/(?:take me to|navigate to|go to|route to|directions to)\s+(.+)/);
  if (navMatch && navMatch[1]) {
    return { type: 'NAVIGATE', query: navMatch[1].trim() };
  }
  return { type: 'NAVIGATE', query: text };
}
