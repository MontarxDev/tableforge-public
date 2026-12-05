export function applyTheme(root: HTMLElement, tokens: Record<string, string>): void {
  for (const [k, v] of Object.entries(tokens)) root.style.setProperty(k, v);
}
