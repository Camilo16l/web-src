import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const MAX_HOVER_DEG = 30;
const MAX_HOVER_RAD = THREE.MathUtils.degToRad(MAX_HOVER_DEG);
const MAX_STRETCH = 4.2;
const DEFORM_RADIUS = 2.45;
const CUTOFF_RADIUS = DEFORM_RADIUS * 2.85;
const CUTOFF_SQ = CUTOFF_RADIUS * CUTOFF_RADIUS;
const INV_TWO_SIGMA_SQ = 1 / (2 * DEFORM_RADIUS * DEFORM_RADIUS);

/**
 * Loads a texture configured for glTF UV coordinates (flipY = false).
 */
function loadGltfTexture(loader, url, { srgb = false } = {}) {
    return new Promise((resolve, reject) => {
        loader.load(
            url,
            (texture) => {
                texture.flipY = false;
                texture.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
                texture.needsUpdate = true;
                resolve(texture);
            },
            undefined,
            reject
        );
    });
}

/**
 * Initializes the interactive 3D Muñeco scene inside `#muneco3d`.
 * Handles:
 *  - Front-facing view matching `index_referencia.png`
 *  - Native GLB base colors + external material maps (`/3dmodel/materials/*`)
 *  - Hover rotation strictly inside `#muneco3d` clamped to +-30 deg
 *  - `play_gimmick` gelatinous grab/stretch/poke/spring-bounce interaction
 */
export function initMuneco3D(container, { onReady, onGimmickUpdate } = {}) {
    if (!container) return null;

    const renderer = new THREE.WebGLRenderer({
        alpha: true,
        antialias: true,
        powerPreference: 'high-performance'
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();

    // Subtle studio PMREM environment for realistic material response without washing out colors
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTexture = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTexture;
    scene.environmentIntensity = 0.22;

    const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 200);

    // Warm, balanced studio lighting faithful to the reference screenshot
    const hemiLight = new THREE.HemisphereLight(0xfff4dc, 0x6e4e38, 1.05);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff5e4, 1.65);
    keyLight.position.set(4, 9, 10);
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xffe2be, 0.75);
    fillLight.position.set(-7, 2, 7);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0xffd7a8, 0.45);
    rimLight.position.set(0, 6, -9);
    scene.add(rimLight);

    // Hierarchy:
    // hoverGroup (handles +-30deg hover rotation)
    //   -> jellyGroup (handles whole-body sympathetic squash/stretch)
    //     -> munecoRoot (orients Mun.glb from -Z to +Z front view)
    //       -> gltf.scene
    const hoverGroup = new THREE.Group();
    const jellyGroup = new THREE.Group();
    const munecoRoot = new THREE.Group();
    munecoRoot.rotation.y = Math.PI; // Mun.glb faces -Z natively; rotate 180deg for front view (+Z)

    hoverGroup.add(jellyGroup);
    jellyGroup.add(munecoRoot);
    scene.add(hoverGroup);

    // State
    let play_gimmick = false; // Explicitly named per spec: blocks hover rotation while active
    let targetHoverRotY = 0;
    let targetHoverRotX = 0;
    let currentHoverRotY = 0;
    let currentHoverRotX = 0;
    let isPointerInside = false;
    let idleTime = 0;

    // Whole-body gelatinous secondary bounce
    const bodyJelly = {
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        squash: 0,
        squashVel: 0
    };

    // Mesh & deformation storage
    const deformableMeshes = [];
    const pickableMeshes = [];
    let isCurrentlyDeformed = false;

    const raycaster = new THREE.Raycaster();
    const dragPlane = new THREE.Plane();
    const cameraViewDir = new THREE.Vector3();
    const startWorldPoint = new THREE.Vector3();
    const currentWorldPoint = new THREE.Vector3();
    const tempVecA = new THREE.Vector3();
    const tempVecB = new THREE.Vector3();
    const tempMat = new THREE.Matrix4();
    const rootWorldInverse = new THREE.Matrix4();

    let activeDeform = null;
    let activePointerId = null;
    const releasingDeforms = [];

    function resizeRenderer() {
        const canvas = renderer.domElement;
        const width = Math.max(1, Math.round(canvas.clientWidth));
        const height = Math.max(1, Math.round(canvas.clientHeight));
        if (canvas.width !== width || canvas.height !== height) {
            renderer.setSize(width, height, false);
            camera.aspect = width / height;
            camera.updateProjectionMatrix();
        }
    }

    const resizeObserver = new ResizeObserver(resizeRenderer);
    resizeObserver.observe(container);
    resizeRenderer();

    // Load textures & Mun.glb concurrently
    const textureLoader = new THREE.TextureLoader();
    const gltfLoader = new GLTFLoader();

    Promise.all([
        new Promise((resolve, reject) => {
            gltfLoader.load('3dmodel/Mun.glb', resolve, undefined, reject);
        }),
        loadGltfTexture(textureLoader, '3dmodel/materials/Gorra/Gorra_Base_Color.png', { srgb: true }),
        loadGltfTexture(textureLoader, '3dmodel/materials/Gorra/Gorra_Height.png'),
        loadGltfTexture(textureLoader, '3dmodel/materials/Gorra/Gorra_Roughness.png'),
        loadGltfTexture(textureLoader, '3dmodel/materials/Hoodie/Hoddie_Normal.png'),
        loadGltfTexture(textureLoader, '3dmodel/materials/Hoodie/Hoodie-Height.png'),
        loadGltfTexture(textureLoader, '3dmodel/materials/Pantalones/Pantalones_Normal.png')
    ])
        .then(([
            gltf,
            gorraBaseColor,
            gorraHeight,
            gorraRoughness,
            hoodieNormal,
            hoodieHeight,
            pantalonesNormal
        ]) => {
            munecoRoot.add(gltf.scene);
            munecoRoot.updateMatrixWorld(true);

            // Center Muneco cleanly around origin
            const box = new THREE.Box3().setFromObject(munecoRoot);
            const size = box.getSize(new THREE.Vector3());
            const center = box.getCenter(new THREE.Vector3());

            gltf.scene.position.x -= center.x;
            gltf.scene.position.y -= center.y;
            gltf.scene.position.z -= center.z;

            munecoRoot.updateMatrixWorld(true);

            // Frame front camera so the Muneco fills the #muneco3d box (inner ~52.6% of oversized 190% canvas)
            const fovRad = THREE.MathUtils.degToRad(camera.fov);
            const desiredFillFraction = 0.51;
            const distance = (size.y / desiredFillFraction) / (2 * Math.tan(fovRad / 2));
            camera.position.set(0, 0.15, distance);
            camera.lookAt(0, 0, 0);

            // Configure materials using native GLB base colors + /3dmodel/materials maps
            gltf.scene.traverse((child) => {
                if (!child.isMesh) return;

                const meshName = child.name || '';
                const matName = child.material?.name || '';
                const nativeColor = child.material?.color
                    ? child.material.color.clone()
                    : new THREE.Color(0xffffff);

                let customMat;

                if (meshName.includes('Cube.007') || matName.includes('Gorra')) {
                    // Gorra: uses Gorra_Base_Color.png + Gorra_Roughness.png + Gorra_Height.png
                    customMat = new THREE.MeshStandardMaterial({
                        name: 'GorraMaterial',
                        color: 0xffffff,
                        map: gorraBaseColor,
                        roughnessMap: gorraRoughness,
                        roughness: 0.95,
                        metalness: 0.0,
                        displacementMap: gorraHeight,
                        displacementScale: 0.015,
                        displacementBias: -0.0075,
                        side: THREE.DoubleSide
                    });
                } else if (meshName.includes('Cube.005') || matName.includes('Bake')) {
                    // Hoodie: native GLB orange base color + Hoddie_Normal.png + Hoodie-Height.png
                    customMat = new THREE.MeshStandardMaterial({
                        name: 'HoodieMaterial',
                        color: nativeColor,
                        normalMap: hoodieNormal,
                        normalScale: new THREE.Vector2(1.0, 1.0),
                        displacementMap: hoodieHeight,
                        displacementScale: 0.02,
                        displacementBias: -0.01,
                        roughness: 0.88,
                        metalness: 0.12,
                        side: THREE.DoubleSide
                    });
                } else if (meshName.includes('Cube.002') || matName.includes('Normal')) {
                    // Pantalones: native GLB navy base color + Pantalones_Normal.png
                    customMat = new THREE.MeshStandardMaterial({
                        name: 'PantalonesMaterial',
                        color: nativeColor,
                        normalMap: pantalonesNormal,
                        normalScale: new THREE.Vector2(1.0, 1.0),
                        roughness: 0.86,
                        metalness: 0.12,
                        side: THREE.DoubleSide
                    });
                } else if (meshName.includes('Plane.005') || meshName.includes('Plane.004') || matName.includes('Zapatos')) {
                    // Zapatos: native GLB base color with deep maroon-leather response matching reference
                    customMat = new THREE.MeshStandardMaterial({
                        name: 'ZapatosMaterial',
                        color: nativeColor,
                        roughness: 0.72,
                        metalness: 0.82,
                        envMapIntensity: 0.14,
                        side: THREE.DoubleSide
                    });
                } else {
                    // Body.001 (face & hands): native GLB warm skin base color
                    customMat = new THREE.MeshStandardMaterial({
                        name: 'BodyMaterial',
                        color: nativeColor,
                        roughness: 0.58,
                        metalness: 0.0,
                        side: THREE.DoubleSide
                    });
                }

                child.material = customMat;

                // Clone geometry if shared so each mesh has independent deformable vertices
                child.geometry = child.geometry.clone();
                const posAttr = child.geometry.attributes.position;
                const restPos = new Float32Array(posAttr.array);

                // Precompute transform between munecoRoot and this mesh's local space
                const rootToMeshLocal = new THREE.Matrix4()
                    .copy(child.matrixWorld)
                    .invert()
                    .multiply(munecoRoot.matrixWorld);

                deformableMeshes.push({
                    mesh: child,
                    geometry: child.geometry,
                    posAttr,
                    restPos,
                    vertexCount: posAttr.count,
                    recomputeNormals: posAttr.count < 30000,
                    rootToMeshLocal,
                    localCenter: new THREE.Vector3(),
                    localDisp: new THREE.Vector3(),
                    localNormal: new THREE.Vector3()
                });

                pickableMeshes.push(child);
            });

            if (typeof onReady === 'function') {
                onReady();
            }
        })
        .catch((err) => {
            console.error('Error cargando Mun.glb o sus materiales:', err);
        });

    // ---------- Pointer Helpers ----------
    function getCanvasNDC(clientX, clientY) {
        const rect = renderer.domElement.getBoundingClientRect();
        return {
            x: ((clientX - rect.left) / rect.width) * 2 - 1,
            y: -((clientY - rect.top) / rect.height) * 2 + 1
        };
    }

    function updateHoverFromPointer(clientX, clientY) {
        // Strictly block hover rotation during play_gimmick
        if (play_gimmick) return;

        const rect = container.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return;

        const nx = THREE.MathUtils.clamp(((clientX - rect.left) / rect.width) * 2 - 1, -1, 1);
        const ny = THREE.MathUtils.clamp(((clientY - rect.top) / rect.height) * 2 - 1, -1, 1);

        // Rotate up to +-30deg horizontally, subtle +-12deg vertically
        targetHoverRotY = nx * MAX_HOVER_RAD;
        targetHoverRotX = ny * (MAX_HOVER_RAD * 0.4);
    }

    // ---------- Hover Events (ONLY on #muneco3d) ----------
    container.addEventListener('pointerenter', (e) => {
        isPointerInside = true;
        updateHoverFromPointer(e.clientX, e.clientY);
    });

    container.addEventListener('pointermove', (e) => {
        if (!play_gimmick && isPointerInside) {
            updateHoverFromPointer(e.clientX, e.clientY);
            return;
        }

        // Handle active play_gimmick drag
        if (play_gimmick && activeDeform && e.pointerId === activePointerId) {
            const ndc = getCanvasNDC(e.clientX, e.clientY);
            raycaster.setFromCamera(ndc, camera);

            if (raycaster.ray.intersectPlane(dragPlane, currentWorldPoint)) {
                munecoRoot.updateMatrixWorld(true);
                rootWorldInverse.copy(munecoRoot.matrixWorld).invert();

                tempVecA.copy(startWorldPoint).applyMatrix4(rootWorldInverse);
                tempVecB.copy(currentWorldPoint).applyMatrix4(rootWorldInverse);
                tempVecB.sub(tempVecA); // raw delta in munecoRoot space

                const rawLen = tempVecB.length();
                if (rawLen > 0.0001) {
                    const stretchedLen = MAX_STRETCH * Math.tanh(rawLen / MAX_STRETCH);
                    tempVecB.multiplyScalar(stretchedLen / rawLen);
                    // Slight forward pop in 3D when pulling sideways/vertically
                    tempVecB.z -= Math.min(stretchedLen * 0.14, 0.55);
                }

                activeDeform.targetDisp.copy(tempVecB);
            }
        }
    });

    container.addEventListener('pointerleave', () => {
        isPointerInside = false;
        if (!play_gimmick) {
            targetHoverRotY = 0;
            targetHoverRotX = 0;
        }
    });

    // ---------- play_gimmick Click / Grab / Stretch / Poke ----------
    container.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 && e.pointerType === 'mouse') return;
        if (pickableMeshes.length === 0) return;

        const ndc = getCanvasNDC(e.clientX, e.clientY);
        raycaster.setFromCamera(ndc, camera);
        const hits = raycaster.intersectObjects(pickableMeshes, false);

        if (hits.length === 0) return;

        const hit = hits[0];

        // Enter play_gimmick mode: lock hover rotation
        play_gimmick = true;
        activePointerId = e.pointerId;
        container.classList.add('is-gimmick-active');
        try {
            container.setPointerCapture(e.pointerId);
        } catch (_) {
            // Ignore capture errors on synthetic events
        }

        munecoRoot.updateMatrixWorld(true);
        rootWorldInverse.copy(munecoRoot.matrixWorld).invert();

        const hitLocal = hit.point.clone().applyMatrix4(rootWorldInverse);

        // Face normal into munecoRoot space
        const worldNormal = hit.face
            ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld)
            : new THREE.Vector3(0, 0, 1);
        const hitNormalLocal = worldNormal.transformDirection(rootWorldInverse).normalize();

        // Build camera-facing drag plane at hit point
        camera.getWorldDirection(cameraViewDir);
        dragPlane.setFromNormalAndCoplanarPoint(cameraViewDir.clone().negate(), hit.point);
        startWorldPoint.copy(hit.point);

        // Create gelatinous deform impulse with immediate inward poke ("pinchar")
        activeDeform = {
            center: hitLocal,
            normal: hitNormalLocal,
            disp: new THREE.Vector3(),
            targetDisp: new THREE.Vector3(),
            vel: new THREE.Vector3(),
            pokeOffset: -0.48,
            pokeVel: -2.4,
            wobblePhase: 0,
            wobbleAmp: 1.0,
            age: 0,
            isActive: true
        };

        // Sympathetic whole-body squash impulse
        bodyJelly.squashVel -= 2.6;
        bodyJelly.vel.addScaledVector(hitNormalLocal, -1.2);
    });

    function endPlayGimmick(e) {
        if (!play_gimmick) return;
        if (activePointerId !== null && e && e.pointerId !== undefined && e.pointerId !== activePointerId) {
            return;
        }

        play_gimmick = false;
        container.classList.remove('is-gimmick-active');

        if (activePointerId !== null) {
            try {
                if (container.hasPointerCapture(activePointerId)) {
                    container.releasePointerCapture(activePointerId);
                }
            } catch (_) {
                // Ignore
            }
            activePointerId = null;
        }

        if (activeDeform) {
            activeDeform.isActive = false;
            // Impart rebound velocity proportional to stretch for snappy gelatinous bounce
            activeDeform.vel.addScaledVector(activeDeform.disp, -6.5);
            activeDeform.wobbleAmp = Math.max(0.65, Math.min(1.45, activeDeform.disp.length() * 0.45 + 0.55));
            releasingDeforms.push(activeDeform);
            if (releasingDeforms.length > 5) {
                releasingDeforms.shift();
            }

            // Whole-body rebound counter-sway
            bodyJelly.vel.addScaledVector(activeDeform.disp, -3.2);
            bodyJelly.squashVel += 3.0;
            activeDeform = null;
        }

        if (!isPointerInside) {
            targetHoverRotY = 0;
            targetHoverRotX = 0;
        } else if (e && typeof e.clientX === 'number') {
            updateHoverFromPointer(e.clientX, e.clientY);
        }

        if (typeof onGimmickUpdate === 'function') {
            onGimmickUpdate(false, 0, 0);
        }
    }

    container.addEventListener('pointerup', endPlayGimmick);
    container.addEventListener('pointercancel', endPlayGimmick);
    window.addEventListener('blur', () => endPlayGimmick());

    // ---------- Gelatinous Physics & Vertex Deformation Loop ----------
    function stepPhysics(dt) {
        idleTime += dt;

        // 1. Hover rotation (strictly locked when play_gimmick is true)
        if (!play_gimmick) {
            const damp = 1 - Math.exp(-8.5 * dt);
            currentHoverRotY = THREE.MathUtils.clamp(
                THREE.MathUtils.lerp(currentHoverRotY, targetHoverRotY, damp),
                -MAX_HOVER_RAD,
                MAX_HOVER_RAD
            );
            currentHoverRotX = THREE.MathUtils.clamp(
                THREE.MathUtils.lerp(currentHoverRotX, targetHoverRotX, damp),
                -MAX_HOVER_RAD * 0.5,
                MAX_HOVER_RAD * 0.5
            );
        }

        // Subtle breathing float when idle and not stretching
        const idleBob = play_gimmick ? 0 : Math.sin(idleTime * 2.1) * 0.08;
        const idleBreath = play_gimmick ? 0 : Math.sin(idleTime * 2.1) * 0.008;

        hoverGroup.rotation.y = currentHoverRotY;
        hoverGroup.rotation.x = currentHoverRotX;

        // 2. Whole-body gelatinous spring-damper
        const bodyStiffness = 180;
        const bodyDamping = 7.5;
        bodyJelly.vel.addScaledVector(bodyJelly.pos, -bodyStiffness * dt);
        bodyJelly.vel.multiplyScalar(Math.exp(-bodyDamping * dt));
        bodyJelly.pos.addScaledVector(bodyJelly.vel, dt);

        bodyJelly.squashVel += (-bodyStiffness * bodyJelly.squash) * dt;
        bodyJelly.squashVel *= Math.exp(-bodyDamping * dt);
        bodyJelly.squash += bodyJelly.squashVel * dt;

        const sq = THREE.MathUtils.clamp(bodyJelly.squash * 0.08, -0.18, 0.22);
        jellyGroup.scale.set(
            1 - sq * 0.65 + idleBreath,
            1 + sq + idleBreath,
            1 - sq * 0.65 + idleBreath
        );
        jellyGroup.position.set(
            bodyJelly.pos.x * 0.12,
            bodyJelly.pos.y * 0.12 + idleBob,
            bodyJelly.pos.z * 0.12
        );

        // 3. Active drag deform
        if (activeDeform) {
            activeDeform.age += dt;
            activeDeform.wobblePhase += dt * 20;

            // Spring poke back smoothly even while holding
            activeDeform.pokeVel += (-260 * activeDeform.pokeOffset) * dt;
            activeDeform.pokeVel *= Math.exp(-8.5 * dt);
            activeDeform.pokeOffset += activeDeform.pokeVel * dt;

            // Elastic tracking toward cursor
            tempVecA.copy(activeDeform.targetDisp).sub(activeDeform.disp);
            activeDeform.vel.copy(tempVecA).multiplyScalar(14);
            activeDeform.disp.addScaledVector(tempVecA, 1 - Math.exp(-22 * dt));

            if (typeof onGimmickUpdate === 'function') {
                onGimmickUpdate(true, activeDeform.disp.x, activeDeform.disp.y);
            }
        }

        // 4. Releasing elastic rebound deforms (damped harmonic oscillator -> bouncy jelly!)
        const springK = 240;
        const springDamping = 6.2;

        for (let i = releasingDeforms.length - 1; i >= 0; i--) {
            const d = releasingDeforms[i];
            d.age += dt;
            d.wobblePhase += dt * 26;
            d.wobbleAmp *= Math.exp(-4.2 * dt);

            // Spring for main displacement
            d.vel.addScaledVector(d.disp, -springK * dt);
            d.vel.multiplyScalar(Math.exp(-springDamping * dt));
            d.disp.addScaledVector(d.vel, dt);

            // Spring for poke offset
            d.pokeVel += (-springK * d.pokeOffset) * dt;
            d.pokeVel *= Math.exp(-springDamping * dt);
            d.pokeOffset += d.pokeVel * dt;

            const energy =
                d.disp.lengthSq() +
                d.vel.lengthSq() * 0.01 +
                Math.abs(d.pokeOffset) +
                Math.abs(d.pokeVel) * 0.01;

            if (energy < 0.0005 && d.age > 0.35) {
                releasingDeforms.splice(i, 1);
            }
        }

        // 5. Apply combined spatial deformation field across all Muneco meshes
        const allDeforms = activeDeform ? [activeDeform, ...releasingDeforms] : releasingDeforms;
        applyDeformations(allDeforms);
    }

    function applyDeformations(deforms) {
        if (deforms.length === 0) {
            if (isCurrentlyDeformed) {
                for (let m = 0; m < deformableMeshes.length; m++) {
                    const entry = deformableMeshes[m];
                    entry.posAttr.array.set(entry.restPos);
                    entry.posAttr.needsUpdate = true;
                    if (entry.recomputeNormals) {
                        entry.geometry.computeVertexNormals();
                    }
                }
                isCurrentlyDeformed = false;
            }
            return;
        }

        isCurrentlyDeformed = true;

        for (let m = 0; m < deformableMeshes.length; m++) {
            const entry = deformableMeshes[m];
            const arr = entry.posAttr.array;
            const rest = entry.restPos;
            const vCount = entry.vertexCount;
            const rootToLocal = entry.rootToMeshLocal;

            // Start from rest positions cleanly
            arr.set(rest);

            let meshTouched = false;

            for (let dIdx = 0; dIdx < deforms.length; dIdx++) {
                const d = deforms[dIdx];

                // Transform center & displacement from munecoRoot into this mesh's local space
                entry.localCenter.copy(d.center).applyMatrix4(rootToLocal);

                // Combine drag displacement + inward poke along surface normal
                tempVecA.copy(d.disp).addScaledVector(d.normal, d.pokeOffset);
                // Add gelatinous secondary jiggle oscillation perpendicular to pull
                const jiggle = Math.sin(d.wobblePhase) * d.wobbleAmp * (d.isActive ? 0.06 : 0.14);
                tempVecA.x += jiggle * 0.6;
                tempVecA.y += Math.cos(d.wobblePhase * 1.15) * d.wobbleAmp * (d.isActive ? 0.04 : 0.12);

                // Transform displacement direction/scale into mesh local space (extract 3x3 rotation/scale)
                tempMat.copy(rootToLocal);
                tempMat.setPosition(0, 0, 0);
                entry.localDisp.copy(tempVecA).applyMatrix4(tempMat);

                const cx = entry.localCenter.x;
                const cy = entry.localCenter.y;
                const cz = entry.localCenter.z;

                const ldx = entry.localDisp.x;
                const ldy = entry.localDisp.y;
                const ldz = entry.localDisp.z;

                const dispLen = Math.hypot(ldx, ldy, ldz);
                if (dispLen < 0.0005 && Math.abs(d.pokeOffset) < 0.0005) continue;

                const invLen = dispLen > 0.0001 ? 1 / dispLen : 0;
                const ux = ldx * invLen;
                const uy = ldy * invLen;
                const uz = ldz * invLen;

                // Volume-preserving taffy thin/bulge coefficient
                const stretchAmount = Math.min(dispLen / 2.6, 1.0);
                const pinchSign = d.pokeOffset < -0.05 && d.disp.lengthSq() < 0.15 ? 0.24 : -0.20;
                const wobblePhase = d.wobblePhase;
                const wobbleAmp = d.isActive ? 0.05 : 0.12 * d.wobbleAmp;

                for (let i = 0; i < vCount; i++) {
                    const idx = i * 3;
                    const rx = rest[idx];
                    const ry = rest[idx + 1];
                    const rz = rest[idx + 2];

                    const dx = rx - cx;
                    const dy = ry - cy;
                    const dz = rz - cz;
                    const d2 = dx * dx + dy * dy + dz * dz;

                    if (d2 < CUTOFF_SQ) {
                        meshTouched = true;
                        const w = Math.exp(-d2 * INV_TWO_SIGMA_SQ);
                        const dist = Math.sqrt(d2);
                        const ripple = 1 + wobbleAmp * Math.sin(wobblePhase - dist * 1.6);

                        let ox = ldx * w * ripple;
                        let oy = ldy * w * ripple;
                        let oz = ldz * w * ripple;

                        if (invLen > 0) {
                            const dot = dx * ux + dy * uy + dz * uz;
                            const px = dx - dot * ux;
                            const py = dy - dot * uy;
                            const pz = dz - dot * uz;
                            const radialScale = pinchSign * w * stretchAmount;

                            ox += px * radialScale;
                            oy += py * radialScale;
                            oz += pz * radialScale;
                        }

                        arr[idx] += ox;
                        arr[idx + 1] += oy;
                        arr[idx + 2] += oz;
                    }
                }
            }

            if (meshTouched) {
                entry.posAttr.needsUpdate = true;
                if (entry.recomputeNormals) {
                    entry.geometry.computeVertexNormals();
                }
            }
        }
    }

    // ---------- Animation Loop ----------
    let lastTime = performance.now();
    let rafId = 0;

    function animate(now) {
        rafId = requestAnimationFrame(animate);
        const dt = Math.min((now - lastTime) / 1000, 0.05);
        lastTime = now;

        stepPhysics(dt);
        renderer.render(scene, camera);
    }

    rafId = requestAnimationFrame(animate);

    return {
        get play_gimmick() {
            return play_gimmick;
        },
        dispose() {
            cancelAnimationFrame(rafId);
            resizeObserver.disconnect();
            renderer.dispose();
            pmremGenerator.dispose();
            envTexture.dispose();
        }
    };
}
