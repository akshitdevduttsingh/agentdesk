// The AI models an agent can use. `id` is the exact name the provider expects.
export const MODELS = [
  { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite (fast, free tier)" },
  { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash (smarter, free tier)" },
] as const;

export type ModelId = (typeof MODELS)[number]["id"];

// Type guard, same idea as isTaskStatus: is this string one of our models?
export function isModelId(value: string): value is ModelId {
  return MODELS.some((model) => model.id === value);
}