// Privacy-First Wake-Phrase Gate & On-Device Web Speech API Capability Probe
// Ordinary speech without the chosen nickname at the beginning is ignored and discarded.

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

function phoneticKey(word) {
  return word
    .toLowerCase()
    .replace(/[^a-z0-9\u0C80-\u0CFF]/g, '')
    .replace(/ee/g, 'i')
    .replace(/oo/g, 'u')
    .replace(/ph/g, 'f')
    .replace(/y/g, 'i');
}

function isCloseWakeWord(heardWord, targetNick) {
  const a = phoneticKey(heardWord);
  const b = phoneticKey(targetNick);
  if (!a || !b) return false;
  if (a === b) return true;
  // Allow 1-character ASR phonetic drift (e.g. "Mylo"/"Meelo"/"Nilo" for "Milo") on >=3 char names
  if (b.length >= 3 && Math.abs(a.length - b.length) <= 1) {
    return levenshtein(a, b) <= 1;
  }
  return false;
}

/**
 * Checks whether the utterance begins with the user's chosen nickname.
 * Allows natural polite lead-ins like "Hey Milo, ..." or "Hey, Milo, ...",
 * and tolerates minor 1-letter ASR spelling variations at the start of the phrase,
 * while strictly rejecting utterances where the nickname is absent or buried in casual speech.
 * Returns { activated: boolean, commandText: string }.
 */
export function extractWakeCommand(rawTranscript, nickname) {
  const text = String(rawTranscript || '').trim();
  const nick = String(nickname || '').trim();
  if (!text || !nick) {
    return { activated: false, commandText: '' };
  }

  // Strip optional polite wake lead-in ("Hey, ...", "Okay ...", "Hi, ...")
  const trimmed = text.replace(/^(?:hey|hi|ok|okay)(?:[,.:;!\s]+)+/i, '').trim();
  const nickWords = nick.split(/\s+/).filter(Boolean);

  // 1. Exact regex match at beginning (supports multi-word nicknames)
  const nickPattern = escapeRegex(nick);
  const exactRegex = new RegExp(`^${nickPattern}(?:[,.:;!?\\s]+(.*))?$`, 'i');
  const exactMatch = trimmed.match(exactRegex);
  if (exactMatch) {
    const commandText = (exactMatch[1] || '').trim().replace(/^(?:please|can you|could you|kindly)\s+/i, '').trim();
    return { activated: true, commandText };
  }

  // 2. Fuzzy 1-word ASR tolerance ONLY at the very start of the utterance
  if (nickWords.length === 1) {
    const tokens = trimmed.split(/\s+/);
    if (tokens.length > 0 && isCloseWakeWord(tokens[0], nickWords[0])) {
      let commandText = tokens.slice(1).join(' ').replace(/^[,.:;!?]+\s*/, '').trim();
      commandText = commandText.replace(/^(?:please|can you|could you|kindly)\s+/i, '').trim();
      return { activated: true, commandText };
    }
    // Also handle ASR splitting a short name into 2 tiny words like "My lo" -> "mylo"
    if (tokens.length >= 2) {
      const merged = `${tokens[0]}${tokens[1]}`.replace(/[^a-z0-9]/gi, '');
      if (merged.length <= nickWords[0].length + 2 && isCloseWakeWord(merged, nickWords[0])) {
        let commandText = tokens.slice(2).join(' ').replace(/^[,.:;!?]+\s*/, '').trim();
        commandText = commandText.replace(/^(?:please|can you|could you|kindly)\s+/i, '').trim();
        return { activated: true, commandText };
      }
    }
  }

  return { activated: false, commandText: '' };
}

/**
 * Extracts a clean nickname from first-time setup speech like:
 * "Milo" or "Call you Milo" or "Your name is Nova".
 */
export function extractNicknameCandidate(rawTranscript) {
  let text = String(rawTranscript || '').trim();
  text = text.replace(/^(?:call you|your name is|i will call you|name is|my name is|be|use|choose)\s+/i, '');
  text = text.replace(/[.!?,]+$/g, '').trim();
  if (!text) return '';
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length > 2) {
    return words[0];
  }
  return words.join(' ');
}

/**
 * Investigates whether the current browser supports on-device Web Speech recognition
 * (`recognition.processLocally = true` and `SpeechRecognition.available(...)`).
 */
export async function checkLocalSpeechSupport(lang = 'en-US') {
  const SpeechRec = typeof window !== 'undefined'
    ? (window.SpeechRecognition || window.webkitSpeechRecognition)
    : null;

  if (!SpeechRec) {
    return {
      apiSupported: false,
      localSupported: false,
      availability: 'unsupported',
      canInstallPack: false,
      reason: 'Speech recognition is not supported in this browser.'
    };
  }

  const hasProcessLocally = 'processLocally' in SpeechRec.prototype;
  const hasAvailableFn = typeof SpeechRec.available === 'function';

  if (hasProcessLocally && hasAvailableFn) {
    try {
      const availability = await SpeechRec.available({
        langs: [lang],
        processLocally: true
      });
      return {
        apiSupported: true,
        localSupported: availability === 'available',
        availability: String(availability || 'unavailable'),
        canInstallPack: availability === 'downloadable' && typeof SpeechRec.install === 'function',
        reason:
          availability === 'available'
            ? `On-device speech recognition is available for ${lang}.`
            : `On-device language pack status for ${lang}: ${availability}.`
      };
    } catch (_err) {
      return {
        apiSupported: true,
        localSupported: false,
        availability: 'unavailable',
        canInstallPack: false,
        reason: 'Browser reported on-device speech availability check failed; online speech service may be required.'
      };
    }
  }

  return {
    apiSupported: true,
    localSupported: false,
    availability: 'online-only',
    canInstallPack: false,
    reason:
      'This browser does not expose on-device Web Speech recognition (processLocally). Voice recognition uses the browser speech service when online.'
  };
}

export async function installLocalSpeechPack(lang = 'en-US') {
  const SpeechRec = typeof window !== 'undefined'
    ? (window.SpeechRecognition || window.webkitSpeechRecognition)
    : null;
  if (!SpeechRec || typeof SpeechRec.install !== 'function') {
    return false;
  }
  try {
    return await SpeechRec.install({ langs: [lang] });
  } catch (_err) {
    return false;
  }
}
