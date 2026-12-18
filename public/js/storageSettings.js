// Local-Only User Settings, Personal Nickname & Emergency Contact Storage
// Privacy Rule: Nickname, emergency contact, and preferences are stored strictly in browser localStorage.
// Never sent to backend, never logs microphone audio or ordinary conversation transcripts.

const STORAGE_KEY = 'smartguide.settings.v2';

const DEFAULT_SETTINGS = {
  setupCompleted: false,
  nickname: '',
  language: 'en-US',
  soundCuesEnabled: true,
  vibrationEnabled: true,
  speechEnabled: true,
  speechRate: 1.0,
  allowOnlineSpeech: null, // null = not yet decided, true = user consented, false = local-only/manual
  segmentationEnabled: true,
  theme: 'dark',
  emergencyContactName: '',
  emergencyContactPhone: '',
  allowEmergencyCall: false
};

export function sanitizePhoneNumber(raw) {
  const str = String(raw || '').trim();
  if (!str) return '';
  const hasPlus = str.startsWith('+');
  const digits = str.replace(/\D/g, '').slice(0, 18);
  if (digits.length < 3) return '';
  return `${hasPlus ? '+' : ''}${digits}`;
}

export function sanitizeContactName(raw) {
  return String(raw || '')
    .trim()
    .replace(/[^\p{L}\p{N}\s.'-]/gu, '')
    .replace(/\s+/g, ' ')
    .slice(0, 32);
}

export function loadSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      nickname: sanitizeNickname(parsed.nickname || ''),
      emergencyContactName: sanitizeContactName(parsed.emergencyContactName || ''),
      emergencyContactPhone: sanitizePhoneNumber(parsed.emergencyContactPhone || ''),
      allowEmergencyCall: Boolean(parsed.allowEmergencyCall)
    };
  } catch (_err) {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(partial) {
  const next = {
    ...loadSettings(),
    ...partial
  };
  if (typeof next.nickname === 'string') {
    next.nickname = sanitizeNickname(next.nickname);
  }
  if (typeof next.emergencyContactName === 'string') {
    next.emergencyContactName = sanitizeContactName(next.emergencyContactName);
  }
  if (typeof next.emergencyContactPhone === 'string') {
    next.emergencyContactPhone = sanitizePhoneNumber(next.emergencyContactPhone);
  }
  next.allowEmergencyCall = Boolean(next.allowEmergencyCall) && Boolean(next.emergencyContactPhone);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch (_err) {
    // Ignore storage quota errors
  }
  return next;
}

export function clearNicknameSetup() {
  return saveSettings({ setupCompleted: false, nickname: '' });
}

export function sanitizeNickname(raw) {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9\u0C80-\u0CFF\s-]/g, '')
    .replace(/\s+/g, ' ');
  // Keep single or short 2-word wake name
  const parts = cleaned.split(' ').filter(Boolean);
  if (parts.length === 0) return '';
  const candidate = parts.slice(0, 2).join(' ');
  return candidate.charAt(0).toUpperCase() + candidate.slice(1);
}
