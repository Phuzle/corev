export { cn } from "cn"

/** An error message as a sentence ("corev" keeps its small c). */
export const sentence = (s: string) => `${s.startsWith("corev") ? "c" : s.slice(0, 1).toUpperCase()}${s.slice(1)}${/[.!?…]$/.test(s) ? "" : "."}`;
