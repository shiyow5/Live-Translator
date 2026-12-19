/** sampleRate を 16kHz などに下げる(区間ごとの平均) */
export function downsample(input: Float32Array, fromRate: number, toRate = 16000): Float32Array {
  if (fromRate === toRate) return input;
  const ratio = fromRate / toRate;
  const out = new Float32Array(Math.floor(input.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = start; j < end; j++) sum += input[j];
    out[i] = sum / (end - start);
  }
  return out;
}

/** -1〜1 の音声を 16bit リトルエンディアンの PCM にして base64 で返す */
export function toBase64Pcm(samples: Float32Array): string {
  const view = new DataView(new ArrayBuffer(samples.length * 2));
  samples.forEach((v, i) => {
    const c = Math.max(-1, Math.min(1, v));
    view.setInt16(i * 2, c < 0 ? c * 0x8000 : c * 0x7fff, true);
  });
  const bytes = new Uint8Array(view.buffer);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

const CHUNK_SECONDS = 0.1;

/** マイクの音を 16kHz PCM(base64)の小片にして onChunk に渡し続ける */
export async function startCapture(onChunk: (base64: string) => void): Promise<{ stop(): void }> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
  const ctx = new AudioContext();
  try {
    // CSP の script-src 'self' に収まるよう、同じオリジンの静的ファイルから読む
    await ctx.audioWorklet.addModule(new URL('pcm-worklet.js', document.baseURI).href);
  } catch (e) {
    stream.getTracks().forEach((t) => t.stop());
    void ctx.close();
    throw e;
  }
  const source = ctx.createMediaStreamSource(stream);
  const node = new AudioWorkletNode(ctx, 'pcm-capture');
  let pending: Float32Array[] = [];
  let length = 0;
  node.port.onmessage = (e: MessageEvent<Float32Array>) => {
    pending = [...pending, e.data];
    length += e.data.length;
    if (length < ctx.sampleRate * CHUNK_SECONDS) return;
    const merged = new Float32Array(length);
    pending.reduce((offset, part) => (merged.set(part, offset), offset + part.length), 0);
    pending = [];
    length = 0;
    onChunk(toBase64Pcm(downsample(merged, ctx.sampleRate)));
  };
  source.connect(node);
  node.connect(ctx.destination); // 出力は無音。つながっていないと処理されないブラウザがある
  return {
    stop() {
      node.port.onmessage = null;
      node.disconnect();
      source.disconnect();
      stream.getTracks().forEach((t) => t.stop());
      void ctx.close();
    },
  };
}
