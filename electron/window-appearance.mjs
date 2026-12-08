import { parseAppearance, windowLayers } from '../dist-server/src/data/appearance.js';

export const windowAppearanceOptions = process.platform === 'darwin'
  ? { transparent: true, backgroundColor: '#00000000', visualEffectState: 'active' }
  : { backgroundColor: '#08090c' };

export function installWindowAppearance(win, origin) {
  if (process.platform !== 'darwin') return;
  let frosted = false;
  win.webContents.ipc.on('agy:window-appearance', ({ senderFrame }, opacity, blur) => {
    if (!senderFrame || senderFrame !== win.webContents.mainFrame || senderFrame.origin !== origin) return;
    const { interfaceOpacity, backdropBlur } = parseAppearance({ interfaceOpacity: opacity, backdropBlur: blur });
    if (interfaceOpacity === undefined || backdropBlur === undefined) return;
    const nextFrosted = interfaceOpacity < 100 && backdropBlur > 0;
    if (nextFrosted !== frosted) {
      win.setVibrancy(nextFrosted ? 'under-window' : null);
      frosted = nextFrosted;
    }
    win.setOpacity(windowLayers(interfaceOpacity, backdropBlur).nativeOpacity);
  });
}
