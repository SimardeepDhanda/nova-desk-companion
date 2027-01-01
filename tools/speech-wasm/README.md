# Rebuilding the speech engine

`src/voice/vendor` holds a WebAssembly build of [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) (Apache-2.0),
commit `22dbc2a3728837a5880203d713cdfa122dd39f75` (v2.0.4). The official web packages contain either the wake word
engine or the recogniser. Nova needs both in one file, plus the voice detector and speech output (KittenTTS), to save memory. `nova.patch` adds that. This version of sherpa-onnx no longer contains espeak-ng, so nothing here is under the GPL.

1. Install emsdk 4.0.23 and run `source emsdk_env.sh`.
2. Clone sherpa-onnx at the commit above and run `git apply nova.patch`.
3. Copy `build-nova.sh` into the clone and run it.
4. From `build-nova-tts/install/bin/wasm`, copy the `.wasm` file to `sherpa.wasm`, and the `.js` file to `sherpa-wasm.js` with
   `export default SherpaOnnx;` at the end. `sherpa-api.js` joins the project's own small JavaScript helpers for the
   keyword spotter, offline recogniser, voice detector and speech output, and exports them. From the last one, the
   language lookup, `save` and the default model settings are left out.
5. Run `npm test`. The speech tests use the real engine.
