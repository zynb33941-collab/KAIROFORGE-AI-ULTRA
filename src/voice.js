// Microphone capture with end-of-speech detection, and reply playback.

const SILENCE_AFTER_SPEECH = 1500;
const WAIT_FOR_SPEECH = 8000;
const MAX_LENGTH = 60_000;

/**
 * Starts listening. Resolves once the microphone is open with {done, stop, cancel}.
 * done resolves to a 16 kHz mono WAV Blob, or null when nothing was said or it was cancelled.
 */
export async function listen(onLevel) {
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    throw Object.assign(new Error("unsupported"), {name:"NotSupportedError"});
  }
  const stream = await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true, noiseSuppression:true, autoGainControl:true}});
  let context;
  let recorder;
  try {
    context = new AudioContext();
    await context.resume();
    recorder = new MediaRecorder(stream);
  } catch (error) {
    stream.getTracks().forEach((track) => track.stop());
    context?.close();
    throw error;
  }
  const analyser = context.createAnalyser();
  analyser.fftSize = 1024;
  context.createMediaStreamSource(stream).connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  const chunks = [];
  const started = Date.now();
  let floor = 0.02;
  let loudFrames = 0;
  let heard = false;
  let lastVoice = started;
  let cancelled = false;

  const done = new Promise((resolve, reject) => {
    recorder.ondataavailable = (event) => event.data.size && chunks.push(event.data);
    recorder.onstop = async () => {
      clearInterval(timer);
      stream.getTracks().forEach((track) => track.stop());
      onLevel(0);
      try {
        resolve(!cancelled && heard && chunks.length ? await toWav(context, new Blob(chunks, {type:recorder.mimeType})) : null);
      } catch (error) {
        reject(error);
      } finally {
        context.close();
      }
    };
  });
  const stop = () => recorder.state !== "inactive" && recorder.stop();
  const cancel = () => { cancelled = true; stop(); };
  // Unplugged headset or a phone call taking the microphone.
  stream.getAudioTracks()[0].onended = stop;

  const timer = setInterval(() => {
    analyser.getFloatTimeDomainData(samples);
    const level = Math.sqrt(samples.reduce((sum, v) => sum + v * v, 0) / samples.length);
    onLevel(Math.min(1, level * 8));
    const now = Date.now();
    floor = Math.min(floor * 1.02 + 0.0001, Math.max(level, 0.003));
    loudFrames = level > Math.max(0.015, floor * 2.5) ? loudFrames + 1 : 0;
    if (loudFrames >= 2) { heard = true; lastVoice = now; }
    if (heard && now - lastVoice > SILENCE_AFTER_SPEECH) stop();
    else if (!heard && now - started > WAIT_FOR_SPEECH) cancel();
    else if (now - started > MAX_LENGTH) stop();
  }, 80);
  recorder.start(250);
  return {done, stop:() => (heard ? stop() : cancel()), cancel};
}

async function toWav(context, blob) {
  const decoded = await context.decodeAudioData(await blob.arrayBuffer());
  const rate = 16000;
  const offline = new OfflineAudioContext(1, Math.max(1, Math.ceil(decoded.duration * rate)), rate);
  const source = offline.createBufferSource();
  source.buffer = decoded;
  source.connect(offline.destination);
  source.start();
  const data = (await offline.startRendering()).getChannelData(0);
  const view = new DataView(new ArrayBuffer(44 + data.length * 2));
  const ascii = (at, text) => [...text].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  ascii(0, "RIFF"); view.setUint32(4, 36 + data.length * 2, true); ascii(8, "WAVEfmt ");
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  ascii(36, "data"); view.setUint32(40, data.length * 2, true);
  data.forEach((v, i) => view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, v)) * 0x7fff, true));
  return new Blob([view.buffer], {type:"audio/wav"});
}

// A single audio element, so two replies can never talk over each other.
const audio = new Audio();
let finish = null;

export function stopSpeaking() {
  audio.pause();
  window.speechSynthesis?.cancel();
  finish?.();
}

function playback(start) {
  stopSpeaking();
  return new Promise((resolve, reject) => {
    const end = (error) => {
      if (finish !== end) return;
      finish = null;
      audio.onended = audio.onerror = null;
      if (error) reject(error); else resolve();
    };
    finish = end;
    start(end);
  });
}

export async function playBlob(blob, rate) {
  const url = URL.createObjectURL(blob);
  try {
    await playback((end) => {
      audio.src = url;
      audio.defaultPlaybackRate = audio.playbackRate = rate;
      audio.onended = () => end();
      audio.onerror = () => end(new Error("playback failed"));
      audio.play().catch(end);
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Device speech, used only when the server voice fails. Android WebView has none. */
export function deviceSpeak(text, lang, rate) {
  const synth = window.speechSynthesis;
  const voice = synth?.getVoices().find((v) => v.lang.toLowerCase().startsWith(lang));
  if (!voice) return Promise.reject(new Error("no device voice"));
  return playback((end) => {
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.voice = voice;
    utterance.lang = voice.lang;
    utterance.rate = rate;
    utterance.onend = () => end();
    utterance.onerror = () => end();
    synth.speak(utterance);
  });
}
