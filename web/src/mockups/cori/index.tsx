// Cori, the in-app helper (renamable; Sparkles). The shell renders <CoriTrigger />
// in the header and <CoriPanel /> once; Settings → Cori renders <CoriSettings />.
// State lives in ./store (localStorage `corev-cori`), so all three stay in step.
export { CoriPanel, CoriTrigger } from "./panel";
export { CoriSettings } from "./settings";
