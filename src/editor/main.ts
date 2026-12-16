/**
 * Temporary Wave 1 stub entry for Super Mango Whimsy Studio (`/editor/`).
 * Wave 2 replaces this module with the full 3D Diorama Level Editor shell.
 */
const root = document.getElementById('editor-root');
if (root) {
  const placeholder = document.createElement('div');
  placeholder.id = 'editor-stub-ready';
  placeholder.dataset.studioReady = 'stub';
  placeholder.textContent = 'Super Mango Whimsy Studio — Ready';
  root.appendChild(placeholder);
}
