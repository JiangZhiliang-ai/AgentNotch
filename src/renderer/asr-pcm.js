'use strict';
// AudioContext handles resampling and mono mixing. The output stays silent.
class PCMRecorder extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = new Int16Array(1600);
    this.count = 0;
    this.port.onmessage = () => {
      this.flush();
      this.done = true;
      this.port.postMessage(null);
    };
  }
  flush() {
    if (this.count) this.port.postMessage(new Uint8Array(this.buffer.buffer,0,this.count*2));
    this.count = 0;
  }
  process(inputs) {
    if (this.done) return false;
    const channel = inputs[0][0];
    if (channel) for (const sample of channel) {
      this.buffer[this.count++] = Math.min(32767,Math.max(-32768,Math.round(sample * 32768)));
      if (this.count === this.buffer.length) this.flush();
    }
    return true;
  }
}
registerProcessor('asr-pcm',PCMRecorder);
