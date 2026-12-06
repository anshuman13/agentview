// In the desktop window the macOS traffic lights sit inside this bar (overlay title bar, lib.rs); it drags the window.
// The browser has its own title bar, so outside Tauri there is none.
export function TitleBar({ tauri, title }: { tauri: boolean; title: string }) {
  if (!tauri) return null;
  return (
    <header className="titlebar" data-tauri-drag-region>
      <span className="titlebar-title" data-tauri-drag-region>
        {title}
      </span>
    </header>
  );
}
