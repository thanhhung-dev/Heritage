export type FireworkCue = "launch" | "burst";

// Hai mẫu mono ngắn, tạo một lần ở 24 kHz và dùng lại với cao độ khác nhau.
export function fireworkSamples(cue: FireworkCue) {
  const launch = cue === "launch";
  const samples = new Float32Array(launch ? 28800 : 50400);
  let low = 0, mid = 0, crackle = 0;
  for (let i = 0; i < samples.length; i++) {
    const t = i / 24000;
    const noise = Math.random() * 2 - 1;
    low += 0.035 * (noise - low);
    mid += 0.28 * (noise - mid);
    if (launch) {
      const whistle = Math.sin(2 * Math.PI * (410 * t + 280 * t * t));
      samples[i] = 0.65 * low * Math.exp(-13 * t)
        + (0.17 * mid + 0.028 * whistle) * Math.sin(Math.PI * t / 1.2);
    } else {
      if (t > 0.23 && Math.random() < 0.001) crackle = Math.random() * 0.34;
      crackle *= 0.991;
      const thump = Math.sin(2 * Math.PI * (53 * t + 4.5 * (1 - Math.exp(-13 * t))));
      const impulse = (0.48 * thump + 0.8 * mid) * Math.exp(-11 * t);
      const echo = 1.15 * low * Math.exp(-2.8 * t);
      samples[i] = Math.tanh(impulse + echo + crackle * noise * Math.exp(-t)) * Math.min(1, t * 800);
    }
  }
  return samples;
}

export function createFireworkAudio() {
  if (typeof window === "undefined" || !window.AudioContext) return null;
  let context: AudioContext;
  try {
    context = new window.AudioContext();
  } catch {
    // Thiết bị có thể giới hạn số AudioContext. Vẫn chạy phần hình.
    return null;
  }
  const output = context.createGain();
  output.gain.value = 0;
  output.connect(context.destination);
  const buffers = new Map<FireworkCue, AudioBuffer>();
  const voices = new Set<AudioBufferSourceNode>();
  const stop = () => {
    for (const voice of voices) voice.stop();
    voices.clear();
  };
  const visibility = () => { if (document.hidden) stop(); };
  const resume = () => {
    if (context.state === "suspended" && !document.hidden) void context.resume().catch(() => {});
  };
  window.addEventListener("pointerdown", resume);
  window.addEventListener("keydown", resume);
  document.addEventListener("visibilitychange", visibility);
  resume();
  return {
    setVolume(volume: number) {
      if (!volume) stop();
      output.gain.setTargetAtTime(volume, context.currentTime, 0.025);
    },
    play(cue: FireworkCue, pitch: number) {
      if (document.hidden || context.state !== "running") return;
      let buffer = buffers.get(cue);
      if (!buffer) {
        const samples = fireworkSamples(cue);
        buffer = context.createBuffer(1, samples.length, 24000);
        buffer.copyToChannel(samples, 0);
        buffers.set(cue, buffer);
      }
      const voice = context.createBufferSource();
      voice.buffer = buffer;
      voice.playbackRate.value = pitch;
      voice.connect(output);
      voices.add(voice);
      voice.onended = () => { voices.delete(voice); voice.disconnect(); };
      voice.start();
    },
    stop,
    dispose() {
      window.removeEventListener("pointerdown", resume);
      window.removeEventListener("keydown", resume);
      document.removeEventListener("visibilitychange", visibility);
      stop();
      output.disconnect();
      void context.close();
    },
  };
}
