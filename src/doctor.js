import { finding } from './config.js';
// Strict versioned interchange; never copy free-form messages, paths or other report content.
const codes = new Set(['GPU_NVIDIA','GPU_VRAM','GPU_DISPLAY_INVENTORY','GPU_DISPLAY_VENDOR',
  'GPU_DISPLAY_MEMORY','GPU_AMD_VRAM','GPU_INTEL_MEMORY','GPU_WSL_BRIDGE','MODEL_INSTALLED',
  'MODEL_RUNNING','MODEL_CONTEXT','MODEL_GPU_OFFLOAD','MODEL_TOOL_SUPPORT']);
const statuses = new Set(['pass','warn','fail','unknown','skip']);
export function doctorEvidence(result) {
  const r = result?.value;
  if (result?.kind !== 'ok' || r?.schemaVersion !== 1 || r?.product !== 'OpenClaw Doctor Pro' ||
      r?.productVersion !== '3.0.0-beta.1' || r?.mode !== 'read-only' || r?.reviewBuild !== true ||
      !['private-beta-candidate','experimental-source-beta'].includes(r?.releaseState) || !Array.isArray(r.findings) || r.findings.length > 1000) {
    return [finding('DOCTOR_REPORT','unknown','Doctor report incompatible or unreadable; no findings imported.')];
  }
  const checked = r.findings.filter(f => codes.has(f?.code) && statuses.has(f?.status));
  return [finding('DOCTOR_REPORT','pass','Compatible Doctor Pro report metadata recognized.',
    'Caller-supplied evidence only; authenticity, age, machine, and profile matching were not verified. No conclusions about this machine are inferred.'),
    ...checked.map(f => finding('DOCTOR_' + f.code,f.status,
      'Imported check status only; review original Doctor report separately.'))];
}
