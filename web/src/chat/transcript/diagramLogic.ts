export const diagramKey = (src: string, theme: string) => `${theme}\n${src}`;

export const firstLine = (e: unknown) => (e instanceof Error ? e.message : String(e)).trim().split('\n')[0];
