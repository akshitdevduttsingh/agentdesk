// The AI models an agent can use. `id` is the exact name the provider expects.
export const MODELS = [
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5 (fast, cheapest)" },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5 (smarter)" },
] as const;

export type ModelId = (typeof MODELS)[number]["id"];

// Type guard, same idea as isTaskStatus: is this string one of our models?
export function isModelId(value: string): value is ModelId {
  return MODELS.some((model) => model.id === value);
}