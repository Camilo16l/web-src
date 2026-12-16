import { initMuneco3D } from './muneco3d.js';
import { initAnimations } from './animations.js';

document.addEventListener('DOMContentLoaded', () => {
    const animController = initAnimations();
    const munecoContainer = document.getElementById('muneco3d');

    initMuneco3D(munecoContainer, {
        onReady: () => {
            animController?.playMunecoEntrance?.();
        },
        onGimmickUpdate: (isActive, dx, dy) => {
            animController?.updateGimmickBar?.(isActive, dx, dy);
        }
    });
});
