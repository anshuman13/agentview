export const DIAGRAM_COMMAND = { name: 'diagram', description: 'Draw a process diagram' };

export const diagramPrompt = (what: string) =>
  `Draw a process diagram of ${what.trim() || 'the process we are discussing in this chat'} as one Mermaid flowchart in a \`\`\`mermaid block in your reply. Use at most about 15 nodes, with labels of a few words. Reply with the diagram and one line on what it shows.`;
