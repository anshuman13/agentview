// OpenRouter models stand in for Claude's model names: a slot is the Claude alias the CLI asks for, the id is the OpenRouter model behind it.
export const MODEL_SLOTS = ['opus', 'sonnet', 'haiku', 'fable'] as const;
export type ModelSlot = (typeof MODEL_SLOTS)[number];

export const OPENROUTER_PREFIX = 'openrouter:';

export type OpenRouterModels = Partial<Record<ModelSlot, string>>;

// What the Models settings show: the key is never sent back.
export type OpenRouterView = { hasKey: boolean; maskedKey: string; default: ModelSlot; models: OpenRouterModels };

export const maskKey = (key: string) => (key ? '********' : '');

export type RouterChoice = { id: string; billing: 'free' | 'paid' | 'manual' };
export type RouterModel = {
  id: string;
  billing: 'free' | 'paid' | 'unknown';
  context: number | null;
  tools: boolean;
  pricing: Record<string, unknown>;
};
export type RouterCatalog = { fetchedAt: number | null; stale: boolean; models: RouterModel[] };
export type RouterSettings = { hasKey: boolean; favorites: string[]; selection: RouterChoice | null };

export function routerDetail(billing: string, tools: boolean, context: number | null) {
  const manual = billing === 'unknown';
  return [
    manual ? 'Unverified, charges possible' : billing === 'paid' ? 'Paid' : 'Free',
    !manual && tools ? 'Tools' : 'Chat only',
    `Context ${context ?? 'unknown'}`,
  ].join(' · ');
}
