import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Camera, ChevronDown, ChevronUp, RotateCw, Eye, Layers } from 'lucide-react';
import type { Atom3D, Bond3D } from '../types/apotheca.ts';
import { reportClientError, safeImageSrc } from '../utils/safeUrl.ts';

interface Molecule3DViewportProps {
  compoundName: string;
  atoms: Atom3D[];
  bonds: Bond3D[];
  coordinateDimension: '3D' | '2D' | 'none';
  unavailableReason?: string;
  structureImageUrl?: string | null;
  onSnapshotCaptured?: (dataUrl: string) => void;
}

type RepresentationMode = 'ball-stick' | 'space-fill' | 'scaffold';
type CameraPreset = 'iso' | 'front' | 'top';

const ELEMENT_COLORS: Record<string, number> = {
  C: 0x334155,
  H: 0xf1f5f9,
  N: 0x2563eb,
  O: 0xdc2626,
  S: 0xeab308,
  P: 0xf97316,
  F: 0x10b981,
  Cl: 0x16a34a,
  Br: 0x991b1b,
  I: 0x6d28d9,
  Na: 0x7c3aed,
  K: 0x9333ea,
  Ca: 0x14b8a6,
  Fe: 0xb45309,
  Zn: 0x64748b,
};

const ELEMENT_RADII: Record<string, number> = {
  H: 0.24,
  C: 0.38,
  N: 0.37,
  O: 0.36,
  F: 0.34,
  P: 0.46,
  S: 0.45,
  Cl: 0.44,
  Br: 0.48,
  I: 0.52,
};

const ELEMENT_NAMES: Record<string, string> = {
  H: 'Hydrogen',
  C: 'Carbon',
  N: 'Nitrogen',
  O: 'Oxygen',
  F: 'Fluorine',
  P: 'Phosphorus',
  S: 'Sulfur',
  Cl: 'Chlorine',
  Br: 'Bromine',
  I: 'Iodine',
  Na: 'Sodium',
  K: 'Potassium',
  Ca: 'Calcium',
  Fe: 'Iron',
  Zn: 'Zinc',
};

// Pre-allocated scratch objects to guarantee zero GC inside rAF and rebuild loops
const _vecA = new THREE.Vector3();
const _vecB = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _dirNorm = new THREE.Vector3();
const _mid = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _origin = new THREE.Vector3(0, 0, 0);
const _quat = new THREE.Quaternion();
const _collarQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 3, 0, 0));
const _scale = new THREE.Vector3();
const _pos = new THREE.Vector3();
const _mat4 = new THREE.Matrix4();
const _offset = new THREE.Vector3();
const _color = new THREE.Color();
const _camTargetPos = new THREE.Vector3();

function createLabGridTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, size, size);

    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1;
    const step = 32;
    for (let i = 0; i <= size; i += step) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, size);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(size, i);
      ctx.stroke();
    }

    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 2;
    for (let i = 0; i <= size; i += step * 4) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, size);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(size, i);
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 4);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(
      size / 2,
      size / 2,
      4,
      size / 2,
      size / 2,
      size / 2
    );
    grad.addColorStop(0, 'rgba(15, 23, 42, 0.34)');
    grad.addColorStop(0.55, 'rgba(15, 23, 42, 0.12)');
    grad.addColorStop(1, 'rgba(15, 23, 42, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function Molecule3DViewport({
  compoundName,
  atoms,
  bonds,
  coordinateDimension,
  unavailableReason,
  structureImageUrl,
  onSnapshotCaptured,
}: Molecule3DViewportProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [repMode, setRepMode] = useState<RepresentationMode>('ball-stick');
  const [explodeFactor, setExplodeFactor] = useState(1.0);
  const [showHydrogens, setShowHydrogens] = useState(true);
  const [autoRotate, setAutoRotate] = useState(false);
  const [dockExpanded, setDockExpanded] = useState(true);
  const [selectedAtom, setSelectedAtom] = useState<Atom3D | null>(null);
  const [snapshotNotice, setSnapshotNotice] = useState<string | null>(null);
  const [contextLost, setContextLost] = useState(false);

  const stateRef = useRef({
    repMode,
    explodeFactor,
    showHydrogens,
    autoRotate,
    targetExplode: explodeFactor,
    targetPreset: null as CameraPreset | null,
    moleculeRadius: 6,
  });

  stateRef.current.repMode = repMode;
  stateRef.current.targetExplode = explodeFactor;
  stateRef.current.showHydrogens = showHydrogens;
  stateRef.current.autoRotate = autoRotate;

  const sceneApiRef = useRef<{
    rebuildGeometry: () => void;
    triggerPreset: (p: CameraPreset) => void;
    capturePng: () => string | null;
    requestRender: () => void;
  } | null>(null);

  useEffect(() => {
    setSelectedAtom(null);
  }, [compoundName, atoms]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container || atoms.length === 0) return;

    const isSoftwareGl = (() => {
      try {
        const probe = document.createElement('canvas');
        const gl = probe.getContext('webgl2') || probe.getContext('webgl');
        if (!gl) return true;
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
        const gpu = String(gl.getParameter(param));
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      } catch {
        return true;
      }
    })();

    const width = container.clientWidth || 800;
    const height = container.clientHeight || 480;

    // Compute molecule centroid & bounding radius first so camera, fog, shadows & stage scale cleanly
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (const a of atoms) {
      cx += a.x;
      cy += a.y;
      cz += a.z;
    }
    cx /= atoms.length;
    cy /= atoms.length;
    cz /= atoms.length;

    let maxDist = 2.5;
    for (const a of atoms) {
      const dist = Math.hypot(a.x - cx, a.y - cy, a.z - cz);
      if (dist > maxDist) maxDist = dist;
    }
    stateRef.current.moleculeRadius = maxDist;

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const bgColor = new THREE.Color(0xf1f5f9);
    scene.background = bgColor;
    scene.fog = new THREE.Fog(
      bgColor.getHex(),
      Math.max(18, maxDist * 2.8),
      Math.max(60, maxDist * 8.0)
    );

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTex = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(
      42,
      width / height,
      0.1,
      Math.max(120, maxDist * 14)
    );

    // 3-point clinical laboratory lighting rig scaled to molecule extent
    const keyLight = new THREE.DirectionalLight(0xfff7ed, 2.0);
    keyLight.position.set(maxDist * 1.4, maxDist * 2.2, maxDist * 1.6);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 0.5;
    keyLight.shadow.camera.far = Math.max(40, maxDist * 6);
    const shadowHalf = Math.max(10, maxDist * 1.65);
    keyLight.shadow.camera.left = -shadowHalf;
    keyLight.shadow.camera.right = shadowHalf;
    keyLight.shadow.camera.top = shadowHalf;
    keyLight.shadow.camera.bottom = -shadowHalf;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const hemiFill = new THREE.HemisphereLight(0xdbeafe, 0x475569, 0.95);
    scene.add(hemiFill);

    const rimLight = new THREE.DirectionalLight(0xe0f2fe, 0.85);
    rimLight.position.set(-maxDist * 1.6, maxDist * 1.0, -maxDist * 1.4);
    scene.add(rimLight);

    // Ground stage + procedural grid + radial contact shadow
    const gridTex = createLabGridTexture();
    gridTex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    const stageGeo = new THREE.CircleGeometry(maxDist * 2.8, 64);
    const stageMat = new THREE.MeshStandardMaterial({
      map: gridTex,
      roughness: 0.85,
      metalness: 0.05,
    });
    const stageMesh = new THREE.Mesh(stageGeo, stageMat);
    stageMesh.rotation.x = -Math.PI / 2;
    stageMesh.position.y = -maxDist - 1.3;
    stageMesh.receiveShadow = true;
    scene.add(stageMesh);

    const shadowTex = createContactShadowTexture();
    const shadowGeo = new THREE.PlaneGeometry(maxDist * 2.1, maxDist * 2.1);
    const shadowPlaneMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.55,
    });
    const shadowPlane = new THREE.Mesh(shadowGeo, shadowPlaneMat);
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = -maxDist - 1.27;
    scene.add(shadowPlane);

    // Pedestal calibration ring
    const ringGeo = new THREE.TorusGeometry(
      maxDist * 1.15,
      Math.max(0.035, maxDist * 0.0045),
      12,
      64
    );
    const ringMat = new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      metalness: 0.75,
      roughness: 0.25,
    });
    const calibrationRing = new THREE.Mesh(ringGeo, ringMat);
    calibrationRing.rotation.x = Math.PI / 2;
    calibrationRing.position.y = -maxDist - 1.24;
    scene.add(calibrationRing);

    const moleculeGroup = new THREE.Group();
    scene.add(moleculeGroup);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.07;
    controls.minDistance = Math.max(1.8, maxDist * 0.22);
    controls.maxDistance = Math.max(25, maxDist * 6.5);
    controls.target.set(0, 0, 0);

    camera.position.set(maxDist * 1.55, maxDist * 0.95, maxDist * 1.85);
    controls.update();

    const atomPosByAid = new Map<number, THREE.Vector3>();
    const atomByAid = new Map<number, Atom3D>();
    for (const a of atoms) {
      atomByAid.set(a.aid, a);
      atomPosByAid.set(a.aid, new THREE.Vector3(a.x - cx, a.y - cy, a.z - cz));
    }

    const isLargeMolecule = atoms.length > 140;
    const sharedSphereGeo = new THREE.SphereGeometry(
      1,
      isLargeMolecule ? 16 : 26,
      isLargeMolecule ? 12 : 20
    );
    const sharedCollarGeo = new THREE.TorusGeometry(1.16, 0.07, 8, isLargeMolecule ? 16 : 24);
    const sharedBondGeo = new THREE.CylinderGeometry(1, 1, 1, isLargeMolecule ? 10 : 14);
    const sharedCapGeo = new THREE.CylinderGeometry(1.18, 1.18, 0.08, isLargeMolecule ? 10 : 14);

    // Instanced materials (white base on atoms so per-instance colors tint faithfully)
    const atomMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.32,
      metalness: 0.18,
      clearcoat: 0.55,
      clearcoatRoughness: 0.18,
    });
    const bondMat = new THREE.MeshStandardMaterial({
      color: 0xcbd5e1,
      roughness: 0.35,
      metalness: 0.55,
    });
    const collarMat = new THREE.MeshStandardMaterial({
      color: 0x0e7490,
      roughness: 0.2,
      metalness: 0.82,
    });
    const capMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.3,
      metalness: 0.78,
    });

    // Pre-allocated InstancedMeshes (maximum 4 draw calls regardless of atom/bond count!)
    const maxAtoms = atoms.length;
    const maxHetero = atoms.filter((a) => a.element !== 'C' && a.element !== 'H').length;
    const maxBondCyls = bonds.reduce(
      (sum, b) => sum + (b.order >= 3 ? 3 : b.order === 2 ? 2 : 1),
      0
    );
    const maxCaps = bonds.length * 2;

    const atomInstancedMesh = new THREE.InstancedMesh(sharedSphereGeo, atomMat, maxAtoms);
    atomInstancedMesh.castShadow = !isSoftwareGl;
    atomInstancedMesh.receiveShadow = true;
    atomInstancedMesh.layers.enable(1);
    atomInstancedMesh.frustumCulled = false;
    moleculeGroup.add(atomInstancedMesh);

    const collarInstancedMesh =
      maxHetero > 0 ? new THREE.InstancedMesh(sharedCollarGeo, collarMat, maxHetero) : null;
    if (collarInstancedMesh) {
      collarInstancedMesh.frustumCulled = false;
      moleculeGroup.add(collarInstancedMesh);
    }

    const bondInstancedMesh =
      maxBondCyls > 0 ? new THREE.InstancedMesh(sharedBondGeo, bondMat, maxBondCyls) : null;
    if (bondInstancedMesh) {
      bondInstancedMesh.castShadow = !isSoftwareGl;
      bondInstancedMesh.frustumCulled = false;
      moleculeGroup.add(bondInstancedMesh);
    }

    const capInstancedMesh =
      maxCaps > 0 ? new THREE.InstancedMesh(sharedCapGeo, capMat, maxCaps) : null;
    if (capInstancedMesh) {
      capInstancedMesh.frustumCulled = false;
      moleculeGroup.add(capInstancedMesh);
    }

    const visibleAtoms: Atom3D[] = [];
    let currentExplode = stateRef.current.targetExplode;

    const rebuildMolecule = (scaleFactor: number) => {
      visibleAtoms.length = 0;

      const mode = stateRef.current.repMode;
      const showH = stateRef.current.showHydrogens;

      let atomCount = 0;
      let collarCount = 0;

      for (const atom of atoms) {
        if (!showH && atom.element === 'H') continue;
        const basePos = atomPosByAid.get(atom.aid);
        if (!basePos) continue;

        const baseR = ELEMENT_RADII[atom.element] ?? 0.38;
        const radius =
          mode === 'space-fill'
            ? baseR * 2.15
            : mode === 'scaffold'
              ? baseR * 0.45
              : baseR;

        _pos.copy(basePos).multiplyScalar(scaleFactor);
        _scale.setScalar(radius);
        _quat.identity();
        _mat4.compose(_pos, _quat, _scale);

        atomInstancedMesh.setMatrixAt(atomCount, _mat4);
        atomInstancedMesh.setColorAt(
          atomCount,
          _color.setHex(ELEMENT_COLORS[atom.element] ?? 0x64748b)
        );
        visibleAtoms.push(atom);
        atomCount++;

        if (
          collarInstancedMesh &&
          atom.element !== 'C' &&
          atom.element !== 'H' &&
          mode !== 'space-fill'
        ) {
          _mat4.compose(_pos, _collarQuat, _scale);
          collarInstancedMesh.setMatrixAt(collarCount, _mat4);
          collarCount++;
        }
      }

      atomInstancedMesh.count = atomCount;
      atomInstancedMesh.instanceMatrix.needsUpdate = true;
      if (atomInstancedMesh.instanceColor) atomInstancedMesh.instanceColor.needsUpdate = true;
      atomInstancedMesh.computeBoundingSphere();

      if (collarInstancedMesh) {
        collarInstancedMesh.count = collarCount;
        collarInstancedMesh.instanceMatrix.needsUpdate = true;
        collarInstancedMesh.computeBoundingSphere();
      }

      let bondCylCount = 0;
      let capCount = 0;

      if (mode !== 'space-fill' && (bondInstancedMesh || capInstancedMesh)) {
        const bondRadius = mode === 'scaffold' ? 0.055 : 0.085;
        for (const bond of bonds) {
          const a1 = atomByAid.get(bond.aid1);
          const a2 = atomByAid.get(bond.aid2);
          if (!a1 || !a2) continue;
          if (!showH && (a1.element === 'H' || a2.element === 'H')) continue;

          const p1 = atomPosByAid.get(bond.aid1);
          const p2 = atomPosByAid.get(bond.aid2);
          if (!p1 || !p2) continue;

          _vecA.copy(p1).multiplyScalar(scaleFactor);
          _vecB.copy(p2).multiplyScalar(scaleFactor);
          _dir.subVectors(_vecB, _vecA);
          const len = _dir.length();
          if (len < 0.01) continue;

          _mid.addVectors(_vecA, _vecB).multiplyScalar(0.5);
          _dirNorm.copy(_dir).divideScalar(len);
          _quat.setFromUnitVectors(_up, _dirNorm);

          const orderCount = bond.order >= 3 ? 3 : bond.order === 2 ? 2 : 1;
          const offsetStep = bondRadius * 1.45;
          const cylRadius = orderCount > 1 ? bondRadius * 0.65 : bondRadius;

          if (bondInstancedMesh) {
            for (let k = 0; k < orderCount; k++) {
              _offset.set(0, 0, 0);
              if (orderCount === 2) {
                _offset.x = k === 0 ? -offsetStep : offsetStep;
              } else if (orderCount === 3) {
                const ang = (k * Math.PI * 2) / 3;
                _offset.set(Math.cos(ang) * offsetStep, 0, Math.sin(ang) * offsetStep);
              }
              _offset.applyQuaternion(_quat);
              _pos.addVectors(_mid, _offset);
              _scale.set(cylRadius, len * 0.88, cylRadius);
              _mat4.compose(_pos, _quat, _scale);
              bondInstancedMesh.setMatrixAt(bondCylCount, _mat4);
              bondCylCount++;
            }
          }

          if (capInstancedMesh) {
            _scale.set(bondRadius * 1.15, 1, bondRadius * 1.15);

            _offset.set(0, len * 0.28, 0).applyQuaternion(_quat);
            _pos.addVectors(_mid, _offset);
            _mat4.compose(_pos, _quat, _scale);
            capInstancedMesh.setMatrixAt(capCount++, _mat4);

            _offset.set(0, -len * 0.28, 0).applyQuaternion(_quat);
            _pos.addVectors(_mid, _offset);
            _mat4.compose(_pos, _quat, _scale);
            capInstancedMesh.setMatrixAt(capCount++, _mat4);
          }
        }
      }

      if (bondInstancedMesh) {
        bondInstancedMesh.count = bondCylCount;
        bondInstancedMesh.visible = bondCylCount > 0;
        bondInstancedMesh.instanceMatrix.needsUpdate = true;
        bondInstancedMesh.computeBoundingSphere();
      }
      if (capInstancedMesh) {
        capInstancedMesh.count = capCount;
        capInstancedMesh.visible = capCount > 0;
        capInstancedMesh.instanceMatrix.needsUpdate = true;
        capInstancedMesh.computeBoundingSphere();
      }
    };

    rebuildMolecule(currentExplode);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    let rafId = 0;
    let timerId = 0;
    let disposed = false;
    let renderBusy = false;
    let renderDirty = false;
    let lastTime = performance.now();

    function afterDraw(cb: () => void) {
      if (disposed) return;
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (!gl.fenceSync) {
        timerId = window.setTimeout(() => {
          if (!disposed) cb();
        }, 80);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          timerId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          timerId = window.setTimeout(() => {
            if (!disposed) cb();
          }, 80);
        }
      };
      timerId = window.setTimeout(poll, 5);
    }

    const requestRender = () => {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      rafId = requestAnimationFrame(() => {
        if (disposed) return;
        renderDirty = false;
        const now = performance.now();
        const dt = Math.min((now - lastTime) / 1000, 0.1);
        lastTime = now;

        let needsMore = false;

        // Smooth exponential damping for explode factor
        if (Math.abs(currentExplode - stateRef.current.targetExplode) > 0.002) {
          currentExplode = THREE.MathUtils.damp(
            currentExplode,
            stateRef.current.targetExplode,
            10,
            dt
          );
          rebuildMolecule(currentExplode);
          needsMore = true;
        }

        // Smooth camera preset transition
        const preset = stateRef.current.targetPreset;
        if (preset) {
          const r = stateRef.current.moleculeRadius;
          if (preset === 'front') _camTargetPos.set(0, 0.2, r * 2.4);
          else if (preset === 'top') _camTargetPos.set(0, r * 2.5, 0.01);
          else _camTargetPos.set(r * 1.55, r * 0.95, r * 1.85);

          const alpha = 1 - Math.exp(-8 * dt);
          camera.position.lerp(_camTargetPos, alpha);
          controls.target.lerp(_origin, alpha);
          if (camera.position.distanceTo(_camTargetPos) < 0.05) {
            camera.position.copy(_camTargetPos);
            stateRef.current.targetPreset = null;
          } else {
            needsMore = true;
          }
        }

        if (stateRef.current.autoRotate && !isSoftwareGl) {
          moleculeGroup.rotation.y += dt * 0.45;
          needsMore = true;
        }

        const ctrlChanged = controls.update();
        if (ctrlChanged) needsMore = true;

        renderer.render(scene, camera);

        const done = () => {
          renderBusy = false;
          if (!disposed && (renderDirty || needsMore)) requestRender();
        };
        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    };

    const onContextLost = (e: Event) => {
      e.preventDefault();
      renderBusy = false;
      setContextLost(true);
      reportClientError('Molecule3DViewport.webglcontextlost', 'WebGL context lost');
    };
    const onContextRestored = () => {
      setContextLost(false);
      requestRender();
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost, false);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored, false);
    setContextLost(false);

    const onControlStart = () => {
      stateRef.current.targetPreset = null;
    };
    const onControlChange = () => {
      requestRender();
    };
    controls.addEventListener('start', onControlStart);
    controls.addEventListener('change', onControlChange);

    // Raycasting for atom inspection across InstancedMesh
    const raycaster = new THREE.Raycaster();
    raycaster.layers.set(1);
    const pointer = new THREE.Vector2();
    let pointerDownPos = { x: 0, y: 0 };

    const onPointerDown = (e: PointerEvent) => {
      pointerDownPos = { x: e.clientX, y: e.clientY };
    };
    const onPointerUp = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y) > 5) return;
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObject(atomInstancedMesh, false);
      if (hits.length > 0 && hits[0].instanceId !== undefined) {
        const atom = visibleAtoms[hits[0].instanceId];
        if (atom) setSelectedAtom(atom);
      } else {
        setSelectedAtom(null);
      }
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    const resizeObserver = new ResizeObserver(() => {
      if (disposed) return;
      const w = container.clientWidth || 800;
      const h = container.clientHeight || 480;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    });
    resizeObserver.observe(container);

    sceneApiRef.current = {
      rebuildGeometry: () => {
        if (disposed) return;
        rebuildMolecule(currentExplode);
        requestRender();
      },
      triggerPreset: (p: CameraPreset) => {
        if (disposed) return;
        stateRef.current.targetPreset = p;
        requestRender();
      },
      capturePng: () => {
        if (disposed) return null;
        renderer.render(scene, camera);
        return renderer.domElement.toDataURL('image/png');
      },
      requestRender,
    };

    requestRender();

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      clearTimeout(timerId);
      resizeObserver.disconnect();
      controls.removeEventListener('start', onControlStart);
      controls.removeEventListener('change', onControlChange);
      controls.dispose();
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost, false);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored, false);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);

      atomInstancedMesh.dispose();
      collarInstancedMesh?.dispose();
      bondInstancedMesh?.dispose();
      capInstancedMesh?.dispose();
      sharedSphereGeo.dispose();
      sharedCollarGeo.dispose();
      sharedBondGeo.dispose();
      sharedCapGeo.dispose();
      stageGeo.dispose();
      stageMat.dispose();
      gridTex.dispose();
      shadowGeo.dispose();
      shadowPlaneMat.dispose();
      shadowTex.dispose();
      ringGeo.dispose();
      ringMat.dispose();
      atomMat.dispose();
      bondMat.dispose();
      collarMat.dispose();
      capMat.dispose();
      envTex.dispose();
      renderer.dispose();
      sceneApiRef.current = null;
    };
  }, [atoms, bonds]);

  useEffect(() => {
    sceneApiRef.current?.rebuildGeometry();
  }, [repMode, showHydrogens]);

  useEffect(() => {
    sceneApiRef.current?.requestRender();
  }, [explodeFactor, autoRotate]);

  const handleCapture = () => {
    const dataUrl = sceneApiRef.current?.capturePng();
    if (dataUrl) {
      onSnapshotCaptured?.(dataUrl);
      setSnapshotNotice('3D molecular snapshot saved for report export');
      setTimeout(() => setSnapshotNotice(null), 3200);
    }
  };

  const safeStructureImg = safeImageSrc(structureImageUrl);

  if (atoms.length === 0) {
    return (
      <div className="relative flex min-h-[420px] flex-col items-center justify-center rounded-2xl border border-[#DCE3ED] bg-[#F5F7FA] p-6 text-center dark:border-[#233552] dark:bg-[#15233A]">
        {safeStructureImg ? (
          <div className="flex flex-col items-center gap-4">
            <img
              src={safeStructureImg}
              alt={`${compoundName} verified PubChem structure`}
              referrerPolicy="no-referrer"
              className="h-56 w-56 rounded-xl border border-[#DCE3ED] bg-white object-contain p-3 dark:border-[#233552]"
            />
            <p className="max-w-md text-xs text-[#4B5B73] dark:text-[#AAB5C4]">
              {unavailableReason || '3D coordinate conformer unavailable; showing PubChem 2D structure.'}
            </p>
          </div>
        ) : (
          <div className="max-w-md space-y-2">
            <Layers className="mx-auto h-8 w-8 text-[#6C7D96] dark:text-[#AAB5C4]" />
            <p className="text-sm font-medium text-[#101B2D] dark:text-[#F5F7FA]">
              3D Molecular Coordinates Unavailable
            </p>
            <p className="text-xs leading-relaxed text-[#4B5B73] dark:text-[#AAB5C4]">
              {unavailableReason ||
                'PubChem does not provide verified 3D atomic coordinates for this entity (such as large biologics, peptides, or mixtures). Apotheca Intelligence never fabricates molecular geometries.'}
            </p>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="relative h-[480px] w-full overflow-hidden rounded-2xl border border-[#DCE3ED] bg-[#F5F7FA] dark:border-[#233552] dark:bg-[#15233A]">
      {/* Dedicated stable WebGL mount container */}
      <div ref={mountRef} className="h-full w-full cursor-crosshair" />

      {contextLost && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#101B2D]/80 p-4 text-center text-xs text-[#F5F7FA]">
          <p className="font-semibold">3D WebGL context interrupted by the browser.</p>
          <p className="mt-1 text-[#CBD5E1]">
            Waiting for automatic graphics restoration, or switch compounds to reinitialize.
          </p>
        </div>
      )}

      {/* Top-Left minimal static specimen telemetry */}
      <div className="pointer-events-none absolute top-3 left-3 flex flex-col gap-1 rounded-xl border border-[#DCE3ED] bg-white/95 px-3 py-2 text-xs text-[#101B2D] shadow-sm dark:border-[#233552] dark:bg-[#15233A]/95 dark:text-[#CBD5E1]">
        <div className="font-semibold text-[#101B2D] dark:text-[#F5F7FA]">{compoundName}</div>
        <div className="font-mono text-[11px] tabular-nums text-[#6C7D96] dark:text-[#AAB5C4]">
          {coordinateDimension} PubChem Conformer · {atoms.length} atoms · {bonds.length} bonds
        </div>
      </div>

      {/* Selected Atom Inspector (top-right, appears only on user click) */}
      {selectedAtom && (
        <div className="absolute top-3 right-3 rounded-xl border border-[#DCE3ED] bg-white/95 px-3 py-2 text-xs shadow-sm dark:border-[#233552] dark:bg-[#15233A]/95">
          <div className="flex items-center justify-between gap-4">
            <span className="font-semibold text-[#101B2D] dark:text-[#F5F7FA]">
              Atom #{selectedAtom.aid} · {ELEMENT_NAMES[selectedAtom.element] || selectedAtom.element} ({selectedAtom.element})
            </span>
            <button
              type="button"
              onClick={() => setSelectedAtom(null)}
              className="text-[#6C7D96] hover:text-[#101B2D] dark:text-[#AAB5C4] dark:hover:text-[#F5F7FA]"
            >
              Close
            </button>
          </div>
          <div className="mt-1 font-mono text-[11px] tabular-nums text-[#4B5B73] dark:text-[#AAB5C4]">
            Charge: {selectedAtom.charge} · ({selectedAtom.x.toFixed(2)}, {selectedAtom.y.toFixed(2)},{' '}
            {selectedAtom.z.toFixed(2)}) Å
          </div>
        </div>
      )}

      {snapshotNotice && (
        <div className="absolute top-14 right-3 rounded-xl border border-[#20B78A]/40 bg-[#20B78A]/10 px-3 py-1.5 text-xs font-medium text-[#138563] shadow-sm dark:bg-[#15233A] dark:text-[#20B78A]">
          {snapshotNotice}
        </div>
      )}

      {/* Unified Collapsible Bottom Control Dock (solid/rgba surface, zero backdrop-filter over WebGL) */}
      <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 flex-col items-center">
        <button
          type="button"
          onClick={() => setDockExpanded((v) => !v)}
          className="mb-1 flex items-center gap-1.5 rounded-t-xl border border-b-0 border-[#DCE3ED] bg-white/95 px-3 py-1 text-[11px] font-medium text-[#4B5B73] hover:text-[#101B2D] dark:border-[#233552] dark:bg-[#15233A]/95 dark:text-[#CBD5E1] dark:hover:text-[#F5F7FA]"
        >
          {dockExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
          <span>{dockExpanded ? 'Hide Controls' : 'Show Controls'}</span>
        </button>

        {dockExpanded && (
          <div className="flex flex-wrap items-center justify-center gap-2 rounded-xl border border-[#DCE3ED] bg-white/95 px-3 py-2 text-xs shadow-sm dark:border-[#233552] dark:bg-[#15233A]/95">
            <div className="flex items-center gap-1 rounded-lg bg-[#EEF2F7] p-0.5 dark:bg-[#0D1625]">
              {(
                [
                  ['ball-stick', 'Ball & Stick'],
                  ['space-fill', 'Space-Fill'],
                  ['scaffold', 'Scaffold'],
                ] as Array<[RepresentationMode, string]>
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setRepMode(mode)}
                  className={`whitespace-nowrap rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    repMode === mode
                      ? 'bg-white text-[#247BFA] shadow-xs dark:bg-[#15233A] dark:text-[#60A5FA]'
                      : 'text-[#4B5B73] hover:text-[#101B2D] dark:text-[#AAB5C4] dark:hover:text-[#F5F7FA]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <label className="flex items-center gap-1.5 px-1 text-[11px] text-[#4B5B73] dark:text-[#CBD5E1]">
              <span>Spread</span>
              <input
                type="range"
                min={0.85}
                max={1.65}
                step={0.05}
                value={explodeFactor}
                onChange={(e) => setExplodeFactor(parseFloat(e.target.value))}
                className="w-16 accent-[#247BFA]"
              />
            </label>

            <button
              type="button"
              onClick={() => setShowHydrogens((v) => !v)}
              className={`flex items-center gap-1 whitespace-nowrap rounded-lg border px-2 py-1 text-[11px] font-medium ${
                showHydrogens
                  ? 'border-[#247BFA]/40 bg-[#247BFA]/10 text-[#247BFA] dark:border-[#247BFA]/50 dark:bg-[#247BFA]/20 dark:text-[#60A5FA]'
                  : 'border-[#DCE3ED] text-[#4B5B73] dark:border-[#233552] dark:text-[#AAB5C4]'
              }`}
            >
              <Eye className="h-3 w-3" />
              <span>H-Atoms</span>
            </button>

            <button
              type="button"
              onClick={() => setAutoRotate((v) => !v)}
              className={`flex items-center gap-1 whitespace-nowrap rounded-lg border px-2 py-1 text-[11px] font-medium ${
                autoRotate
                  ? 'border-[#247BFA]/40 bg-[#247BFA]/10 text-[#247BFA] dark:border-[#247BFA]/50 dark:bg-[#247BFA]/20 dark:text-[#60A5FA]'
                  : 'border-[#DCE3ED] text-[#4B5B73] dark:border-[#233552] dark:text-[#AAB5C4]'
              }`}
            >
              <RotateCw className="h-3 w-3" />
              <span>Spin</span>
            </button>

            <div className="flex items-center gap-1 border-l border-[#DCE3ED] pl-2 dark:border-[#233552]">
              {(['iso', 'front', 'top'] as CameraPreset[]).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => sceneApiRef.current?.triggerPreset(p)}
                  className="whitespace-nowrap rounded-lg px-2 py-1 text-[11px] font-medium capitalize text-[#4B5B73] hover:bg-[#EEF2F7] hover:text-[#101B2D] dark:text-[#AAB5C4] dark:hover:bg-[#1C2D4A] dark:hover:text-[#F5F7FA]"
                >
                  {p}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={handleCapture}
              className="flex items-center gap-1 whitespace-nowrap rounded-lg bg-[#247BFA] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#1A68DE]"
            >
              <Camera className="h-3 w-3" />
              <span>Snapshot</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
