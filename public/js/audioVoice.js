// Voice Input (ASR), Priority TTS Guidance, Proximity Beeps & Haptics

export class AudioVoiceManager {
  constructor({ onTranscript, onLog }) {
    this.onTranscript = onTranscript;
    this.onLog = onLog || (() => {});
    this.audioEnabled = true;
    this.beepsEnabled = true;
    this.language = 'en-US';
    this.lastSpokenText = '';
    this.lastSpokenAt = 0;
    this.lastBeepAt = 0;
    this.alertCount = 0;
    this.audioCtx = null;
    this.recognition = null;
    this.isListening = false;
  }

  setLanguage(lang) {
    this.language = lang;
  }

  setAudioEnabled(enabled) {
    this.audioEnabled = enabled;
    if (!enabled && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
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
    return this.audioCtx;
  }

  playProximityTone(severity, distanceMeters) {
    if (!this.audioEnabled || !this.beepsEnabled) return;
    const now = performance.now();
    const interval = severity === 'danger' ? 420 : 950;
    if (now - this.lastBeepAt < interval) return;
    this.lastBeepAt = now;

    // Vibrate on supported Android browsers
    if (navigator.vibrate) {
      if (severity === 'danger') navigator.vibrate([120, 60, 120]);
      else if (severity === 'caution') navigator.vibrate(70);
    }

    const ctx = this.ensureAudioContext();
    if (!ctx) return;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = severity === 'danger' ? 'square' : 'sine';
    const freq = severity === 'danger' ? 880 : Math.max(360, 700 - (distanceMeters || 2) * 80);
    osc.frequency.setValueAtTime(freq, ctx.currentTime);

    gain.gain.setValueAtTime(0.07, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.11);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.12);
  }

  speak(text, { priority = 'normal', minIntervalMs = 2600, force = false } = {}) {
    if (!text) return false;
    const now = performance.now();
    const sameText = text === this.lastSpokenText;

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

    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = this.language;
    utter.rate = priority === 'emergency' ? 1.1 : 1.0;
    utter.pitch = priority === 'emergency' ? 1.08 : 1.0;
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

  startVoiceRecognition() {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      this.onLog('SpeechRecognition API unavailable in this browser. Use the destination box.');
      this.speak('Voice recognition is not supported in this browser. Please type your destination.', { force: true });
      return false;
    }

    if (this.isListening && this.recognition) {
      this.recognition.stop();
      return false;
    }

    this.recognition = new SpeechRec();
    this.recognition.lang = this.language;
    this.recognition.interimResults = false;
    this.recognition.maxAlternatives = 1;

    this.recognition.onstart = () => {
      this.isListening = true;
      this.onLog(`Listening (${this.language})...`);
    };

    this.recognition.onresult = (event) => {
      const transcript = event.results[0]?.[0]?.transcript?.trim() || '';
      if (transcript) {
        this.onLog(`Voice Input: "${transcript}"`);
        this.onTranscript(transcript);
      }
    };

    this.recognition.onerror = (event) => {
      this.onLog(`Voice recognition error: ${event.error}`);
    };

    this.recognition.onend = () => {
      this.isListening = false;
    };

    this.recognition.start();
    return true;
  }
}

export function parseVoiceIntent(rawText) {
  const text = rawText.trim();
  const lower = text.toLowerCase();

  if (/\b(stop|pause|halt)\b|ನಿಲ್ಲಿ/.test(lower)) {
    return { type: 'PAUSE' };
  }
  if (/\b(resume|continue|start)\b|ಮುಂದುವರಿಸಿ/.test(lower)) {
    return { type: 'RESUME' };
  }
  if (/\b(repeat|again)\b|ಮತ್ತೆ/.test(lower)) {
    return { type: 'REPEAT' };
  }
  if (/\b(clear|cancel) route\b/.test(lower)) {
    return { type: 'CLEAR_ROUTE' };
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
