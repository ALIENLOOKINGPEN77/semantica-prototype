// Stub for onnxruntime-node in browser environments.
// @xenova/transformers imports both onnxruntime-node and onnxruntime-web
// and selects the right one at runtime. This stub prevents the browser
// from trying to load the native Node.js addon.
const stub = {};
export default stub;
export const InferenceSession = undefined;
