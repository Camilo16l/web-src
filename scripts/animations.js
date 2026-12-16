/**
 * Orchestrates GSAP entrance/micro-interactions and Flubber SVG path morphing,
 * strictly preserving the visual aesthetic of `index_referencia.png`.
 */
export function initAnimations() {
    const gsap = window.gsap;
    const flubber = window.flubber;

    if (!gsap) {
        console.warn('GSAP no está disponible.');
        return { updateGimmickBar: () => {} };
    }

    // ---------- 1. Flubber Morph Definitions ----------
    let barPullTween = null;
    let barDipInterpolator = null;
    const indexBarPathEl = document.getElementById('indexbar-path');

    if (flubber && indexBarPathEl) {
        const restBarPath = indexBarPathEl.getAttribute('d');
        const flatBarPath = 'M0,2.5 L511.5,2.5 L555,4.2 L605,2.5 L1120.77,2.5 L1120.77,4.9 L605,4.9 L555,6.4 L511.5,4.9 L0,4.9 Z';
        const stretchedBarPath = 'M0,2.5C.94,2.67,498,-0.45,499,0.06c0,0,7,2.4,7,2.4l.8,.3.5,.6,44,44-.8-.6c7,2.1,14,1.8,21-.1,0,0-.8.6-.8.6l42-43.2.5-.5.6-.3,8-3.1c1.3-.8,498,2.7,499,2.4.2-.2,-501,3.0,-497,2.4,0,0,-8,3.1,-8,3.1,0,0,1-.7,1-.7l-42,43.2c-7.5,6.5,-20.5,6.3,-28,.2,0,0,-44-44,-44-44l1.1.7-7-2.4C501,5.4,-0.95,2.35,0,2.5H0Z';

        const entranceInterp = flubber.interpolate(flatBarPath, restBarPath, { maxSegmentLength: 10 });
        barDipInterpolator = flubber.interpolate(restBarPath, stretchedBarPath, { maxSegmentLength: 10 });

        const morphObj = { t: 0 };
        indexBarPathEl.setAttribute('d', entranceInterp(0));
        gsap.to(morphObj, {
            t: 1,
            duration: 0.85,
            delay: 0.15,
            ease: 'elastic.out(1, 0.55)',
            onUpdate: () => {
                indexBarPathEl.setAttribute('d', entranceInterp(morphObj.t));
            }
        });
    }

    // Button holders Flubber hover morphs (curved connectors)
    const holderConfigs = [
        {
            pathId: 'bh1-path',
            buttonSelector: '.barte3d',
            activePath: 'M0,54.65 Q65,42 115,16 Q142,2 175,2 L355.48,2 L355.48,4.2 L175,4.2 Q145,4.2 120,19 Q68,46 0,54.65 Z'
        },
        {
            pathId: 'bh2-path',
            buttonSelector: '.bdisenou',
            activePath: 'M355.48,54.65 Q290,42 240,16 Q213,2 180,2 L0,2 L0,4.2 L180,4.2 Q210,4.2 235,19 Q287,46 355.48,54.65 Z'
        },
        {
            pathId: 'bh3-path',
            buttonSelector: '.bdisenog',
            activePath: 'M355.48,54.65 Q290,42 240,16 Q213,2 180,2 L0,2 L0,4.2 L180,4.2 Q210,4.2 235,19 Q287,46 355.48,54.65 Z'
        }
    ];

    holderConfigs.forEach(({ pathId, buttonSelector, activePath }) => {
        const pathEl = document.getElementById(pathId);
        const btnEl = document.querySelector(buttonSelector);
        if (!pathEl || !btnEl) return;

        let interp = null;
        if (flubber) {
            const restPath = pathEl.getAttribute('d');
            interp = flubber.interpolate(restPath, activePath, { maxSegmentLength: 8 });
        }
        const state = { t: 0 };

        btnEl.addEventListener('mouseenter', () => {
            gsap.to(btnEl, {
                scale: 1.07,
                y: -3,
                duration: 0.28,
                ease: 'back.out(2)'
            });
            if (interp) {
                gsap.to(state, {
                    t: 1,
                    duration: 0.35,
                    ease: 'power2.out',
                    onUpdate: () => pathEl.setAttribute('d', interp(state.t))
                });
            }
        });

        btnEl.addEventListener('mouseleave', () => {
            gsap.to(btnEl, {
                scale: 1,
                y: 0,
                duration: 0.35,
                ease: 'elastic.out(1, 0.5)'
            });
            if (interp) {
                gsap.to(state, {
                    t: 0,
                    duration: 0.45,
                    ease: 'elastic.out(1, 0.45)',
                    onUpdate: () => pathEl.setAttribute('d', interp(state.t))
                });
            }
        });
    });

    // Portafolio button Flubber backing morph (rectangle -> subtle trapezoid on hover)
    const portBtn = document.querySelector('.botonport');
    const portBgPath = document.getElementById('portafolio-bg-path');
    if (portBtn && portBgPath) {
        let portInterp = null;
        if (flubber) {
            const restPortPath = portBgPath.getAttribute('d');
            const hoverPortPath = 'M0,5.5 L252.46,0 L252.46,83.59 L0,78.5 Z';
            portInterp = flubber.interpolate(restPortPath, hoverPortPath, { maxSegmentLength: 12 });
        }
        const portState = { t: 0 };

        portBtn.addEventListener('mouseenter', () => {
            gsap.to(portBtn, { scale: 1.06, duration: 0.25, ease: 'back.out(2)' });
            if (portInterp) {
                gsap.to(portState, {
                    t: 1,
                    duration: 0.28,
                    ease: 'power2.out',
                    onUpdate: () => portBgPath.setAttribute('d', portInterp(portState.t))
                });
            }
        });

        portBtn.addEventListener('mouseleave', () => {
            gsap.to(portBtn, { scale: 1, duration: 0.35, ease: 'elastic.out(1, 0.5)' });
            if (portInterp) {
                gsap.to(portState, {
                    t: 0,
                    duration: 0.4,
                    ease: 'elastic.out(1, 0.5)',
                    onUpdate: () => portBgPath.setAttribute('d', portInterp(portState.t))
                });
            }
        });
    }

    // Subtle hover micro-interactions on Inicio & social buttons
    document.querySelectorAll('.botonindex, .social-link').forEach((el) => {
        el.addEventListener('mouseenter', () => {
            gsap.to(el, { scale: 1.08, duration: 0.24, ease: 'back.out(2)' });
        });
        el.addEventListener('mouseleave', () => {
            gsap.to(el, { scale: 1, duration: 0.32, ease: 'elastic.out(1, 0.5)' });
        });
    });

    // ---------- 2. Choreographed Entrance Timeline ----------
    const tl = gsap.timeline({ defaults: { ease: 'power3.out' } });

    tl.from('.framesvg', { opacity: 0, duration: 0.45 })
        .from(['.botonindex', '.botonport'], {
            y: -14,
            opacity: 0,
            stagger: 0.08,
            duration: 0.45,
            ease: 'back.out(1.6)'
        }, '-=0.25')
        .from('.fondo3d', {
            opacity: 0,
            scale: 0.97,
            duration: 0.55
        }, '-=0.25')
        .from('.bh_svg', {
            opacity: 0,
            stagger: 0.07,
            duration: 0.4
        }, '-=0.35')
        .from('.nav-callout', {
            opacity: 0,
            y: 10,
            stagger: 0.08,
            duration: 0.45,
            ease: 'back.out(1.5)'
        }, '-=0.3')
        .from('.nombre', {
            opacity: 0,
            y: 12,
            duration: 0.45
        }, '-=0.25')
        .from('.social-link', {
            opacity: 0,
            scale: 0.75,
            stagger: 0.08,
            duration: 0.4,
            ease: 'back.out(1.8)'
        }, '-=0.25');

    // ---------- 3. Reactive Header Dip for play_gimmick ----------
    const barGimmickState = { t: 0 };
    let lastActive = false;

    function updateGimmickBar(isActive, dx, dy) {
        if (!barDipInterpolator || !indexBarPathEl) return;

        if (isActive) {
            lastActive = true;
            if (barPullTween) {
                barPullTween.kill();
                barPullTween = null;
            }
            const pull = Math.min(Math.hypot(dx, dy) / 3.5, 1);
            barGimmickState.t = pull;
            indexBarPathEl.setAttribute('d', barDipInterpolator(pull));
        } else if (lastActive) {
            lastActive = false;
            barPullTween = gsap.to(barGimmickState, {
                t: 0,
                duration: 0.65,
                ease: 'elastic.out(1.3, 0.35)',
                onUpdate: () => {
                    indexBarPathEl.setAttribute('d', barDipInterpolator(barGimmickState.t));
                }
            });
        }
    }

    return {
        updateGimmickBar,
        playMunecoEntrance() {
            const munecoEl = document.getElementById('muneco3d');
            if (!munecoEl) return;
            gsap.fromTo(
                munecoEl,
                { opacity: 0, scale: 0.86, y: -12 },
                { opacity: 1, scale: 1, y: 0, duration: 0.65, ease: 'elastic.out(1.1, 0.55)' }
            );
        }
    };
}
