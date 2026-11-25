export const PWA_VERSION = '0.1.0';

export function renderShell(container: HTMLElement): void {
  container.innerHTML = `
    <main class="shell">
      <h1>Handshake</h1>
      <p>Pairing, clipboard, transfer and commands land in later steps.</p>
    </main>`;
}
