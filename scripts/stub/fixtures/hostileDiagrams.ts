// Mermaid sources with script payloads: the stub serves them as chat c6 and sanitize.e2e.ts checks the rendered svg.
export const HOSTILE_DIAGRAMS = [
  '%%{init: {"securityLevel":"loose"}}%%\nflowchart TD\n  A[Open] --> B[Next]\n  click A "javascript:alert(1)"',
  '%%{init: {"securityLevel":"loose"}}%%\nflowchart TD\n  A[Open] --> B[Next]\n  click A call alert(2)\n  click B href "javascript:alert(3)"',
  'flowchart TD\n  A["<img src=x onerror=alert(4)>"] -->|"<a href=javascript:alert(5)>edge</a>"| B["<a href=javascript:alert(6)>node</a>"]',
  'flowchart TD\n  A[Open] --> B[Next]\n  classDef bad fill:red;background-image:url(javascript:alert`7`)\n  class A bad\n  style B fill:javascript:alert`8`',
  'sequenceDiagram\n  Alice->>Bob: <img src=x onerror=alert(9)>\n  link Alice: Home @ javascript:alert(10)',
];
