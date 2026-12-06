import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { COMPANY_NAME, DRONES, FLIGHT_SECONDS, LEAD_ENDPOINT, MODEL_YAW } from "./config.js";

const SPAWN_DISTANCE = 1.2;
const SPAWN_DROP = 0.34;
const MOVE_SPEED = 1.35;
const STRAFE_SPEED = 1.15;
const CLIMB_SPEED = 0.9;
const YAW_SPEED = 1.75;
const ROOM_RADIUS = 6;

const view = document.querySelector("#view");
const video = document.querySelector("#camera");
const startButton = document.querySelector("#start");
const statusEl = document.querySelector("#status");
const timerEl = document.querySelector("#timer");
const finishButton = document.querySelector("#finish");
const sensorNote = document.querySelector("#sensor-note");
const cameraNote = document.querySelector("#camera-note");
const enableCameraButton = document.querySelector("#enable-camera");
const modal = document.querySelector("#modal");
const form = document.querySelector("#lead-form");
const formError = document.querySelector("#form-error");
const leadFields = document.querySelector("#lead-fields");
const leadCopy = document.querySelector("#lead-copy");
const keepFlying = document.querySelector("#keep-flying");
const congrats = document.querySelector("#congrats");
const congratsCopy = document.querySelector("#congrats-copy");
const chooser = document.querySelector("#chooser");
const pickStatus = document.querySelector("#pick-status");
const homeButton = document.querySelector("#home-flight");
const endButton = document.querySelector("#end-flight");
const recenterButton = document.querySelector("#recenter");

const renderer = new THREE.WebGLRenderer({
  canvas: view,
  alpha: true,
  antialias: true,
  premultipliedAlpha: false,
  powerPreference: "high-performance",
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
renderer.setClearColor(0x000000, 0);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(68, 1, 0.05, 40);
camera.position.set(0.15, 0.48, 1.35);

const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
pmrem.dispose();

scene.add(new THREE.HemisphereLight(0xd7ecff, 0x3a3228, 1.15));
const sun = new THREE.DirectionalLight(0xfff4e0, 2.4);
sun.position.set(2.5, 4.5, 2);
scene.add(sun);
const fill = new THREE.DirectionalLight(0x9ecbff, 0.7);
fill.position.set(-3, 1.5, -2);
scene.add(fill);

const rig = new THREE.Group();
const bob = new THREE.Group();
const bank = new THREE.Group();
rig.add(bob);
bob.add(bank);
scene.add(rig);

const sticks = { left: { x: 0, y: 0 }, right: { x: 0, y: 0 } };
const keys = new Set();
const velocity = new THREE.Vector3();
const forward = new THREE.Vector3();
const right = new THREE.Vector3();
const desired = new THREE.Vector3();
const up = new THREE.Vector3(0, 1, 0);
let rotorAnimator = null;

video.muted = true;
video.defaultMuted = true;
video.autoplay = true;
video.playsInline = true;
video.setAttribute("playsinline", "true");
video.setAttribute("webkit-playsinline", "true");

let mode = "pick";
let modelReady = false;
let modelRoot = null;
let selectedDrone = null;
let leadRole = "Client";
let choosing = false;
let startingFlight = false;
let listeningForOrientation = false;
let joysticks = null;
let remaining = FLIGHT_SECONDS;
let leadOpened = false;
let yawRate = 0;
let clock = new THREE.Clock();
let cameraStream = null;
let motionGranted = false;
let calibrateNext = false;
const orientationRef = new THREE.Quaternion();
const orientationNow = new THREE.Quaternion();

const _euler = new THREE.Euler();
const _q0 = new THREE.Quaternion();
const _q1 = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5));
const _zee = new THREE.Vector3(0, 0, 1);

function resize() {
  const width = window.innerWidth;
  const height = window.innerHeight;
  camera.aspect = width / Math.max(height, 1);
  camera.updateProjectionMatrix();
  renderer.setSize(width, height, false);
}

function setStatus(text) {
  statusEl.textContent = text;
}

function formatTime(seconds) {
  const safe = Math.max(0, Math.ceil(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function clusterHubs(rest, count, u, v) {
  const sample = [];
  const step = Math.max(1, Math.floor(count / 800));
  for (let i = 0; i < count; i += step) {
    sample.push({ u: rest[i * 3 + u], v: rest[i * 3 + v] });
  }
  const centers = [{ ...sample[0] }];
  const limit = Math.min(4, sample.length);
  while (centers.length < limit) {
    let best = sample[0];
    let bestDistance = -1;
    for (const point of sample) {
      let nearest = Infinity;
      for (const center of centers) {
        const du = point.u - center.u;
        const dv = point.v - center.v;
        nearest = Math.min(nearest, du * du + dv * dv);
      }
      if (nearest > bestDistance) {
        bestDistance = nearest;
        best = point;
      }
    }
    centers.push({ u: best.u, v: best.v });
  }
  for (let iteration = 0; iteration < 12; iteration += 1) {
    const bins = centers.map(() => ({ u: 0, v: 0, n: 0 }));
    for (const point of sample) {
      let best = 0;
      let bestDistance = Infinity;
      for (let c = 0; c < centers.length; c += 1) {
        const du = point.u - centers[c].u;
        const dv = point.v - centers[c].v;
        const distance = du * du + dv * dv;
        if (distance < bestDistance) {
          bestDistance = distance;
          best = c;
        }
      }
      bins[best].u += point.u;
      bins[best].v += point.v;
      bins[best].n += 1;
    }
    for (let c = 0; c < centers.length; c += 1) {
      if (!bins[c].n) continue;
      centers[c].u = bins[c].u / bins[c].n;
      centers[c].v = bins[c].v / bins[c].n;
    }
  }
  let maxSep = 0;
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (let i = 0; i < count; i += step) {
    const pu = rest[i * 3 + u];
    const pv = rest[i * 3 + v];
    minU = Math.min(minU, pu);
    maxU = Math.max(maxU, pu);
    minV = Math.min(minV, pv);
    maxV = Math.max(maxV, pv);
  }
  for (let a = 0; a < centers.length; a += 1) {
    for (let b = a + 1; b < centers.length; b += 1) {
      maxSep = Math.max(maxSep, Math.hypot(centers[a].u - centers[b].u, centers[a].v - centers[b].v));
    }
  }
  const span = Math.max(maxU - minU, maxV - minV);
  if (maxSep < span * 0.35) {
    return [{ u: (minU + maxU) / 2, v: (minV + maxV) / 2, direction: 1 }];
  }
  const midU = centers.reduce((sum, center) => sum + center.u, 0) / centers.length;
  const midV = centers.reduce((sum, center) => sum + center.v, 0) / centers.length;
  centers.forEach((center) => {
    center.angle = Math.atan2(center.v - midV, center.u - midU);
  });
  centers.sort((a, b) => a.angle - b.angle);
  centers.forEach((center, index) => {
    center.direction = index % 2 === 0 ? 1 : -1;
  });
  return centers;
}

function createRotorAnimator(root) {
  const props = [];
  const spinAxis = [
    new THREE.Vector3(1, 0, 0),
    new THREE.Vector3(0, 1, 0),
    new THREE.Vector3(0, 0, 1),
  ];
  root.traverse((mesh) => {
    if (!mesh.isMesh || !isRotorMesh(mesh) || !mesh.geometry?.getIndex?.()) return;
    const geometry = mesh.geometry;
    const axisName = thinAxis(geometry);
    const axis = axisName === "x" ? 0 : axisName === "y" ? 1 : 2;
    const split = kmeansGroups(geometry, 4);
    const size = geometry.boundingBox.getSize(new THREE.Vector3());
    const span = Math.max(size.x, size.y, size.z);
    const groups = split.maxSeparation > span * 0.28 && split.buckets.length >= 2
      ? split.buckets
      : [Array.from({ length: geometry.getIndex().count / 3 }, (_, index) => index)];
    const centers = groups.map((group) => groupBounds(geometry, group).getCenter(new THREE.Vector3()));
    const midpoint = centers.reduce((sum, center) => sum.add(center), new THREE.Vector3()).multiplyScalar(1 / Math.max(centers.length, 1));
    const planar = [0, 1, 2].filter((index) => index !== axis);
    const ordered = groups.map((group, index) => ({
      group,
      angle: Math.atan2(
        centers[index].getComponent(planar[1]) - midpoint.getComponent(planar[1]),
        centers[index].getComponent(planar[0]) - midpoint.getComponent(planar[0]),
      ),
    }));
    ordered.sort((a, b) => a.angle - b.angle);
    mesh.updateMatrix();
    const holder = new THREE.Group();
    holder.matrix.copy(mesh.matrix);
    holder.matrix.decompose(holder.position, holder.quaternion, holder.scale);
    holder.matrixAutoUpdate = true;
    mesh.parent.add(holder);
    const generated = isMotorRotor(mesh);
    const sourceMaterial = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    const material = generated
      ? new THREE.MeshStandardMaterial({
        color: 0x2c3036,
        metalness: 0.35,
        roughness: 0.42,
        side: THREE.DoubleSide,
      })
      : sourceMaterial.clone();
    material.side = THREE.DoubleSide;
    ordered.forEach((entry, index) => {
      const box = groupBounds(geometry, entry.group);
      const origin = box.getCenter(new THREE.Vector3());
      const propSize = box.getSize(new THREE.Vector3());
      const propAxis = thinAxisFromSize(propSize);
      const pivot = new THREE.Group();
      pivot.position.copy(origin);
      const propGeometry = generated
        ? makeThreeBladeGeometry(Math.max(propSize.x, propSize.y, propSize.z) * 0.5, propAxis)
        : buildPropGeometry(geometry, entry.group, origin);
      const blades = new THREE.Mesh(propGeometry, material);
      blades.frustumCulled = false;
      blades.castShadow = false;
      pivot.add(blades);
      holder.add(pivot);
      props.push({ pivot, axis: propAxis, direction: index % 2 === 0 ? 1 : -1 });
    });
    if (ordered.length) mesh.visible = false;
  });
  return {
    count: props.length,
    update(elapsed, boost) {
      const angle = (36 + boost) * elapsed;
      for (const prop of props) {
        prop.pivot.quaternion.setFromAxisAngle(spinAxis[prop.axis], prop.direction * angle);
      }
    },
  };
}

function thinAxisFromSize(size) {
  if (size.x <= size.y && size.x <= size.z) return 0;
  if (size.y <= size.x && size.y <= size.z) return 1;
  return 2;
}

function thinAxis(geometry) {
  geometry.computeBoundingBox();
  const index = thinAxisFromSize(geometry.boundingBox.getSize(new THREE.Vector3()));
  return index === 0 ? "x" : index === 1 ? "y" : "z";
}

function findRoot(parent, index) {
  while (parent[index] !== index) {
    parent[index] = parent[parent[index]];
    index = parent[index];
  }
  return index;
}

function connectedTriangleGroups(geometry) {
  const index = geometry.getIndex();
  const triCount = index.count / 3;
  const parent = new Int32Array(triCount);
  for (let i = 0; i < triCount; i += 1) parent[i] = i;
  const firstTri = new Map();
  for (let tri = 0; tri < triCount; tri += 1) {
    for (let corner = 0; corner < 3; corner += 1) {
      const vertex = index.getX(tri * 3 + corner);
      const known = firstTri.get(vertex);
      if (known === undefined) {
        firstTri.set(vertex, tri);
      } else {
        const a = findRoot(parent, tri);
        const b = findRoot(parent, known);
        if (a !== b) parent[b] = a;
      }
    }
  }
  const groups = new Map();
  for (let tri = 0; tri < triCount; tri += 1) {
    const root = findRoot(parent, tri);
    let list = groups.get(root);
    if (!list) {
      list = [];
      groups.set(root, list);
    }
    list.push(tri);
  }
  return [...groups.values()];
}

function groupBounds(geometry, triangles) {
  const index = geometry.getIndex();
  const position = geometry.getAttribute("position");
  const box = new THREE.Box3();
  const vertex = new THREE.Vector3();
  for (const tri of triangles) {
    for (let corner = 0; corner < 3; corner += 1) {
      vertex.fromBufferAttribute(position, index.getX(tri * 3 + corner));
      box.expandByPoint(vertex);
    }
  }
  return box;
}

function buildPropGeometry(geometry, triangles, origin) {
  const index = geometry.getIndex();
  const used = new Map();
  const order = [];
  const nextIndex = [];
  const take = (oldIndex) => {
    let mapped = used.get(oldIndex);
    if (mapped === undefined) {
      mapped = order.length;
      used.set(oldIndex, mapped);
      order.push(oldIndex);
    }
    return mapped;
  };
  for (const tri of triangles) {
    for (let corner = 0; corner < 3; corner += 1) {
      nextIndex.push(take(index.getX(tri * 3 + corner)));
    }
  }
  const prop = new THREE.BufferGeometry();
  for (const name of Object.keys(geometry.attributes)) {
    const source = geometry.getAttribute(name);
    const itemSize = source.itemSize;
    const array = new Float32Array(order.length * itemSize);
    for (let i = 0; i < order.length; i += 1) {
      for (let component = 0; component < itemSize; component += 1) {
        array[i * itemSize + component] = source.getComponent(order[i], component);
      }
    }
    if (name === "position") {
      for (let i = 0; i < order.length; i += 1) {
        array[i * itemSize] -= origin.x;
        array[i * itemSize + 1] -= origin.y;
        array[i * itemSize + 2] -= origin.z;
      }
    }
    prop.setAttribute(name, new THREE.BufferAttribute(array, itemSize, source.normalized));
  }
  prop.setIndex(nextIndex);
  prop.computeBoundingSphere();
  return prop;
}

function kmeansGroups(geometry, k) {
  const index = geometry.getIndex();
  const position = geometry.getAttribute("position");
  const axis = thinAxis(geometry);
  const axes = ["x", "y", "z"].filter((name) => name !== axis);
  const samples = [];
  const triCount = index.count / 3;
  const step = Math.max(1, Math.floor(triCount / 1200));
  for (let tri = 0; tri < triCount; tri += step) {
    let x = 0;
    let y = 0;
    let z = 0;
    for (let corner = 0; corner < 3; corner += 1) {
      const vertex = index.getX(tri * 3 + corner);
      x += position.getX(vertex);
      y += position.getY(vertex);
      z += position.getZ(vertex);
    }
    const point = { x: x / 3, y: y / 3, z: z / 3, tri };
    samples.push(point);
  }
  const centers = [];
  centers.push({ ...samples[0] });
  while (centers.length < k) {
    let best = samples[0];
    let bestDistance = -1;
    for (const sample of samples) {
      let nearest = Infinity;
      for (const center of centers) {
        const dx = sample[axes[0]] - center[axes[0]];
        const dy = sample[axes[1]] - center[axes[1]];
        nearest = Math.min(nearest, dx * dx + dy * dy);
      }
      if (nearest > bestDistance) {
        bestDistance = nearest;
        best = sample;
      }
    }
    centers.push({ ...best });
  }
  const assign = new Array(samples.length).fill(0);
  for (let iteration = 0; iteration < 14; iteration += 1) {
    for (let i = 0; i < samples.length; i += 1) {
      let best = 0;
      let bestDistance = Infinity;
      for (let c = 0; c < centers.length; c += 1) {
        const dx = samples[i][axes[0]] - centers[c][axes[0]];
        const dy = samples[i][axes[1]] - centers[c][axes[1]];
        const distance = dx * dx + dy * dy;
        if (distance < bestDistance) {
          bestDistance = distance;
          best = c;
        }
      }
      assign[i] = best;
    }
    const next = centers.map(() => ({ x: 0, y: 0, z: 0, n: 0 }));
    for (let i = 0; i < samples.length; i += 1) {
      const bin = next[assign[i]];
      bin.x += samples[i].x;
      bin.y += samples[i].y;
      bin.z += samples[i].z;
      bin.n += 1;
    }
    for (let c = 0; c < centers.length; c += 1) {
      if (!next[c].n) continue;
      centers[c].x = next[c].x / next[c].n;
      centers[c].y = next[c].y / next[c].n;
      centers[c].z = next[c].z / next[c].n;
    }
  }
  let maxSeparation = 0;
  for (let a = 0; a < centers.length; a += 1) {
    for (let b = a + 1; b < centers.length; b += 1) {
      maxSeparation = Math.max(maxSeparation, centers[a].x - centers[b].x, centers[b].x - centers[a].x);
      const dx = centers[a][axes[0]] - centers[b][axes[0]];
      const dy = centers[a][axes[1]] - centers[b][axes[1]];
      maxSeparation = Math.max(maxSeparation, Math.hypot(dx, dy));
    }
  }
  const buckets = centers.map(() => []);
  for (let tri = 0; tri < triCount; tri += 1) {
    let x = 0;
    let y = 0;
    let z = 0;
    for (let corner = 0; corner < 3; corner += 1) {
      const vertex = index.getX(tri * 3 + corner);
      x += position.getX(vertex);
      y += position.getY(vertex);
      z += position.getZ(vertex);
    }
    const point = { x: x / 3, y: y / 3, z: z / 3 };
    let best = 0;
    let bestDistance = Infinity;
    for (let c = 0; c < centers.length; c += 1) {
      const dx = point[axes[0]] - centers[c][axes[0]];
      const dy = point[axes[1]] - centers[c][axes[1]];
      const distance = dx * dx + dy * dy;
      if (distance < bestDistance) {
        bestDistance = distance;
        best = c;
      }
    }
    buckets[best].push(tri);
  }
  return { buckets: buckets.filter((bucket) => bucket.length > 0), maxSeparation };
}

function isMotorRotor(mesh) {
  let node = mesh;
  for (let depth = 0; depth < 4 && node; depth += 1) {
    if (/motor_rotor/i.test(node.name || "")) return true;
    node = node.parent;
  }
  return false;
}

function makeThreeBladeGeometry(radius, axis) {
  const positions = [];
  const normals = [];
  const indices = [];
  const length = radius * 0.98;
  const root = radius * 0.16;
  const width = radius * 0.22;
  const thickness = radius * 0.045;
  const axisNormal = axis === 0 ? [1, 0, 0] : axis === 1 ? [0, 1, 0] : [0, 0, 1];
  const place = (along, across, lift) => {
    if (axis === 2) return [along, across, lift];
    if (axis === 1) return [along, lift, across];
    return [lift, along, across];
  };
  const addFace = (corners, flip) => {
    const base = positions.length / 3;
    corners.forEach(([along, across, lift]) => {
      const point = place(along, across, lift);
      positions.push(point[0], point[1], point[2]);
      normals.push(
        axisNormal[0] * (flip ? -1 : 1),
        axisNormal[1] * (flip ? -1 : 1),
        axisNormal[2] * (flip ? -1 : 1),
      );
    });
    indices.push(base, base + (flip ? 2 : 1), base + (flip ? 1 : 2), base, base + (flip ? 3 : 2), base + (flip ? 2 : 3));
  };
  for (let blade = 0; blade < 3; blade += 1) {
    const angle = (blade * Math.PI * 2) / 3;
    const turn = (along, across) => [
      along * Math.cos(angle) - across * Math.sin(angle),
      along * Math.sin(angle) + across * Math.cos(angle),
    ];
    const corners = [
      [radius * 0.08, width * 0.28],
      [length, width * 0.62],
      [length * 0.96, -width * 0.08],
      [radius * 0.08, -width * 0.42],
    ].map(([along, across]) => turn(along, across));
    addFace(corners.map(([along, across]) => [along, across, thickness]), false);
    addFace(corners.map(([along, across]) => [along, across, -thickness]), true);
  }
  const hubSteps = 10;
  for (let side = -1; side <= 1; side += 2) {
    const base = positions.length / 3;
    const lift = side * thickness * 1.4;
    const center = place(0, 0, lift);
    positions.push(center[0], center[1], center[2]);
    normals.push(axisNormal[0] * side, axisNormal[1] * side, axisNormal[2] * side);
    for (let step = 0; step < hubSteps; step += 1) {
      const angle = (step / hubSteps) * Math.PI * 2;
      const point = place(Math.cos(angle) * root, Math.sin(angle) * root, lift);
      positions.push(point[0], point[1], point[2]);
      normals.push(axisNormal[0] * side, axisNormal[1] * side, axisNormal[2] * side);
    }
    for (let step = 0; step < hubSteps; step += 1) {
      const next = (step + 1) % hubSteps;
      if (side > 0) indices.push(base, base + 1 + step, base + 1 + next);
      else indices.push(base, base + 1 + next, base + 1 + step);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  return geometry;
}

function isRotorMesh(mesh) {
  let node = mesh;
  for (let depth = 0; depth < 4 && node; depth += 1) {
    const materials = Array.isArray(node.material) ? node.material : [node.material];
    const named = [node.name || ""].concat(materials.map((material) => material?.name || ""));
    if (named.some((name) => /rotor|propeller|blade/i.test(name))) return true;
    node = node.parent;
  }
  return false;
}

function addSpinner(mesh, triangles, direction, axis) {
  if (!triangles.length) return;
  const box = groupBounds(mesh.geometry, triangles);
  const origin = box.getCenter(new THREE.Vector3());
  const holder = new THREE.Group();
  holder.position.copy(mesh.position);
  holder.quaternion.copy(mesh.quaternion);
  holder.scale.copy(mesh.scale);
  const pivot = new THREE.Group();
  pivot.position.copy(origin);
  const prop = new THREE.Mesh(buildPropGeometry(mesh.geometry, triangles, origin), mesh.material);
  prop.frustumCulled = false;
  pivot.add(prop);
  holder.add(pivot);
  mesh.parent.add(holder);
  spinners.push({ pivot, axis, direction });
}

function separateRotors(root) {
  rotorAnimator = createRotorAnimator(root);
  return;
  void root;
  root.traverse((object) => {
    if (!object.isMesh || !isRotorMesh(object) || !object.geometry.getIndex()) return;
    const geometry = object.geometry;
    const axis = thinAxis(geometry);
    let groups = connectedTriangleGroups(geometry).filter((group) => group.length > 12);
    groups.sort((a, b) => b.length - a.length);
    const largest = groups[0]?.length || 0;
    const substantial = groups.filter((group) => group.length >= Math.max(24, largest * 0.08));
    if (substantial.length < 2) {
      const split = kmeansGroups(geometry, 4);
      const size = geometry.boundingBox.getSize(new THREE.Vector3());
      const span = Math.max(size.x, size.y, size.z);
      if (split.maxSeparation > span * 0.28 && split.buckets.length >= 2) {
        groups = split.buckets;
      } else {
        groups = [Array.from({ length: geometry.getIndex().count / 3 }, (_, index) => index)];
      }
    } else {
      const tiny = groups.filter((group) => group.length < Math.max(24, largest * 0.08));
      groups = substantial;
      if (tiny.length) {
        const centers = groups.map((group) => groupBounds(geometry, group).getCenter(new THREE.Vector3()));
        for (const fragment of tiny) {
          const center = groupBounds(geometry, fragment).getCenter(new THREE.Vector3());
          let best = 0;
          let bestDistance = Infinity;
          centers.forEach((candidate, index) => {
            const distance = candidate.distanceToSquared(center);
            if (distance < bestDistance) {
              bestDistance = distance;
              best = index;
            }
          });
          groups[best] = groups[best].concat(fragment);
        }
      }
    }
    const centers = groups.map((group) => groupBounds(geometry, group).getCenter(new THREE.Vector3()));
    const midpoint = centers.reduce((sum, center) => sum.add(center), new THREE.Vector3()).multiplyScalar(1 / centers.length);
    const planar = ["x", "y", "z"].filter((name) => name !== axis);
    const ordered = groups.map((group, index) => ({
      group,
      angle: Math.atan2(centers[index][planar[1]] - midpoint[planar[1]], centers[index][planar[0]] - midpoint[planar[0]]),
    }));
    ordered.sort((a, b) => a.angle - b.angle);
    ordered.forEach((entry, index) => {
      addSpinner(object, entry.group, index % 2 === 0 ? 1 : -1, axis);
    });
    object.visible = false;
  });
}

function prepareModel(gltf) {
  if (modelRoot) {
    bank.remove(modelRoot);
    modelRoot = null;
  }
  rotorAnimator = null;
  separateRotors(gltf.scene);
  gltf.scene.traverse((object) => {
    if (!object.isMesh) return;
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    materials.forEach((material) => {
      if (!material) return;
      material.envMapIntensity = 1.15;
      material.needsUpdate = true;
    });
  });
  const box = new THREE.Box3().setFromObject(gltf.scene);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const span = Math.max(size.x, size.y, size.z);
  const scale = 0.74 / span;
  gltf.scene.scale.setScalar(scale);
  gltf.scene.position.copy(center).multiplyScalar(-scale);
  const oriented = new THREE.Group();
  oriented.rotation.y = MODEL_YAW;
  oriented.add(gltf.scene);
  bank.add(oriented);
  modelRoot = oriented;
}

async function loadModel(files) {
  if (location.protocol === "file:") {
    setStatus("Open this folder through a local server or GitHub Pages. A file:// link blocks the model and the camera.");
    return false;
  }
  const loader = new GLTFLoader();
  let lastError = null;
  for (const file of files) {
    try {
      const gltf = await loader.loadAsync(encodeURI(file), (event) => {
        if (!event.total) return;
        setStatus(`Loading ${selectedDrone?.label || "drone"} ${Math.round((event.loaded / event.total) * 100)}%`);
      });
      prepareModel(gltf);
      modelReady = true;
      if (mode !== "flying") mode = "ready";
      startButton.disabled = false;
      homeButton.disabled = false;
      console.info(`Rotor groups: ${rotorAnimator?.count || 0}`);
      setStatus(window.isSecureContext
        ? "Tap Home, then choose Allow for the rear camera."
        : "A phone blocks the camera on this http page. Open the secure link, then choose Allow.");
      return true;
    } catch (error) {
      lastError = error;
    }
  }
  console.error(lastError);
  setStatus("Could not load the drone model.");
  return false;
}

function stickFromKeys() {
  const left = { x: 0, y: 0 };
  const right = { x: 0, y: 0 };
  if (keys.has("q")) left.x -= 1;
  if (keys.has("e")) left.x += 1;
  if (keys.has("r")) left.y += 1;
  if (keys.has("f")) left.y -= 1;
  if (keys.has("a")) right.x -= 1;
  if (keys.has("d")) right.x += 1;
  if (keys.has("w")) right.y += 1;
  if (keys.has("s")) right.y -= 1;
  return { left, right };
}

function readSticks() {
  const keyboard = stickFromKeys();
  return {
    left: {
      x: THREE.MathUtils.clamp(sticks.left.x + keyboard.left.x, -1, 1),
      y: THREE.MathUtils.clamp(sticks.left.y + keyboard.left.y, -1, 1),
    },
    right: {
      x: THREE.MathUtils.clamp(sticks.right.x + keyboard.right.x, -1, 1),
      y: THREE.MathUtils.clamp(sticks.right.y + keyboard.right.y, -1, 1),
    },
  };
}

function createJoysticks() {
  if (joysticks || typeof window.nipplejs === "undefined") return;
  const options = {
    mode: "static",
    position: { left: "50%", top: "50%" },
    color: "#f0b429",
    size: Math.round(Math.min(window.innerWidth * 0.34, 150)),
    restOpacity: 0.55,
    fadeTime: 80,
  };
  const left = window.nipplejs.create({ ...options, zone: document.querySelector("#stick-left") });
  const right = window.nipplejs.create({ ...options, zone: document.querySelector("#stick-right") });
  const bind = (manager, target) => {
    manager.on("move", (_event, data) => {
      const cap = (data.instance?.options?.size || 120) / 2;
      const magnitude = Math.min((data.distance || 0) / cap, 1);
      const angle = data.angle?.radian || 0;
      target.x = Math.cos(angle) * magnitude;
      target.y = Math.sin(angle) * magnitude;
    });
    manager.on("end", () => {
      target.x = 0;
      target.y = 0;
    });
  };
  bind(left, sticks.left);
  bind(right, sticks.right);
  joysticks = { left, right };
}

function deviceQuaternion(event) {
  const alpha = THREE.MathUtils.degToRad(event.alpha || 0);
  const beta = THREE.MathUtils.degToRad(event.beta || 0);
  const gamma = THREE.MathUtils.degToRad(event.gamma || 0);
  const screenAngle = window.screen?.orientation?.angle ?? window.orientation ?? 0;
  const orient = THREE.MathUtils.degToRad(screenAngle || 0);
  _euler.set(beta, alpha, -gamma, "YXZ");
  orientationNow.setFromEuler(_euler);
  orientationNow.multiply(_q1);
  orientationNow.multiply(_q0.setFromAxisAngle(_zee, -orient));
  return orientationNow;
}

function onDeviceOrientation(event) {
  if (mode !== "flying") return;
  if (event.alpha == null && event.beta == null && event.gamma == null) return;
  const current = deviceQuaternion(event).clone();
  if (calibrateNext) {
    orientationRef.copy(current);
    calibrateNext = false;
  }
  camera.quaternion.copy(current).multiply(orientationRef.clone().invert());
}

async function requestMotion() {
  try {
    const Orientation = window.DeviceOrientationEvent;
    if (Orientation && typeof Orientation.requestPermission === "function") {
      const result = await Orientation.requestPermission();
      motionGranted = result === "granted";
    } else {
      motionGranted = true;
    }
  } catch {
    motionGranted = false;
  }
  if (motionGranted && !listeningForOrientation) {
    listeningForOrientation = true;
    window.addEventListener("deviceorientation", onDeviceOrientation, true);
  }
  sensorNote.classList.toggle("hidden", motionGranted);
}

function cameraMessage(error) {
  const name = error?.name || "";
  if (!window.isSecureContext || name === "insecure") {
    return "The rear camera needs HTTPS. Open the secure link on your phone, then tap Allow.";
  }
  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return "Camera blocked. Tap Allow back camera, then choose Allow.";
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") {
    return "No rear camera was found on this phone.";
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return "The camera is in use by another app. Close it, then tap Allow back camera.";
  }
  return "Could not open the rear camera. Tap Allow back camera, then choose Allow.";
}

function showCamera(stream) {
  if (cameraStream && cameraStream !== stream) {
    cameraStream.getTracks().forEach((track) => track.stop());
  }
  cameraStream = stream;
  video.srcObject = stream;
  const play = video.play();
  if (play && typeof play.catch === "function") play.catch(() => {});
  enableCameraButton.classList.add("hidden");
  cameraNote.classList.add("hidden");
  document.body.classList.add("has-camera");
}

async function preferRear(stream) {
  const track = stream.getVideoTracks()[0];
  if (!track) return stream;
  const settings = () => track.getSettings?.() || {};
  if (settings().facingMode === "environment") return stream;
  try {
    await track.applyConstraints({ facingMode: "environment" });
    if (settings().facingMode === "environment") return stream;
  } catch (error) {
    console.warn(error);
  }
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const videos = devices.filter((device) => device.kind === "videoinput");
    const currentId = settings().deviceId;
    const rear = videos.find((device) => /back|rear|environment|world/i.test(device.label))
      || (settings().facingMode === "user"
        ? videos.find((device) => device.deviceId && device.deviceId !== currentId)
        : null);
    if (!rear || rear.deviceId === currentId) return stream;
    const next = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { deviceId: { exact: rear.deviceId } },
    });
    stream.getTracks().forEach((item) => item.stop());
    return next;
  } catch (error) {
    console.warn(error);
    return stream;
  }
}

async function requestRearCamera() {
  if (!window.isSecureContext) {
    const error = new Error("insecure");
    error.name = "insecure";
    throw error;
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    const error = new Error("unsupported");
    error.name = "unsupported";
    throw error;
  }
  const attempts = [
    { audio: false, video: { facingMode: { exact: "environment" } } },
    { audio: false, video: { facingMode: "environment" } },
    { audio: false, video: true },
  ];
  let lastError = null;
  for (const constraints of attempts) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      return preferRear(stream);
    } catch (error) {
      lastError = error;
      if (error.name === "NotAllowedError" || error.name === "PermissionDeniedError") throw error;
    }
  }
  throw lastError || new Error("camera");
}

function placeDroneInFront() {
  calibrateNext = true;
  camera.position.set(0, 0, 0);
  camera.quaternion.identity();
  rig.position.set(0, -0.06, -SPAWN_DISTANCE);
  rig.rotation.set(0, 0, 0);
  bank.rotation.set(0, 0, 0);
  velocity.set(0, 0, 0);
  yawRate = 0;
}

function updateTimerLabel() {
  timerEl.textContent = formatTime(remaining);
  timerEl.classList.toggle("is-low", remaining <= 5);
}

function openLead() {
  if (leadOpened) return;
  leadOpened = true;
  form.classList.remove("hidden");
  congrats.classList.add("hidden");
  modal.classList.remove("hidden");
  document.body.classList.add("is-modal");
  document.querySelector("#lead-name").focus();
}

function backToDroneChoices() {
  closeLead();
  form.classList.remove("hidden");
  congrats.classList.add("hidden");
  if (remaining <= 0) remaining = FLIGHT_SECONDS;
  leadOpened = false;
  updateTimerLabel();
  showDroneChoices();
}

function closeLead() {
  modal.classList.add("hidden");
  document.body.classList.remove("is-modal");
}

async function enterFlight() {
  if (!modelReady || mode === "flying" || startingFlight) return;
  startingFlight = true;
  startButton.disabled = true;
  setStatus("Choose Allow when your phone asks for the rear camera.");
  const cameraPromise = requestRearCamera();
  let hasCamera = false;
  try {
    showCamera(await cameraPromise);
    hasCamera = true;
  } catch (error) {
    console.warn(error);
    cameraNote.textContent = cameraMessage(error);
  }
  requestMotion();
  document.body.classList.add("is-flying");
  mode = "flying";
  remaining = FLIGHT_SECONDS;
  leadOpened = false;
  updateTimerLabel();
  camera.position.set(0, 0, 0);
  camera.quaternion.identity();
  calibrateNext = true;
  placeDroneInFront();
  requestAnimationFrame(() => createJoysticks());
  if (!hasCamera) {
    enableCameraButton.classList.remove("hidden");
    cameraNote.classList.remove("hidden");
  }
}

function backupLead(data) {
  const key = "fpv-leads";
  const rows = JSON.parse(localStorage.getItem(key) || "[]");
  rows.push({ ...data, at: new Date().toISOString() });
  localStorage.setItem(key, JSON.stringify(rows));
}

function contactError(value) {
  const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
  const digits = (value.match(/\d/g) || []).length;
  if (!email && digits < 7) return "Enter a valid email or phone number.";
  return "";
}

function callbackLabel(value) {
  const when = new Date(value);
  if (Number.isNaN(when.getTime())) return value;
  return when.toLocaleString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

function sheetRequest(payload) {
  const url = String(LEAD_ENDPOINT || "").trim();
  if (!url) return Promise.reject(new Error("The Google Sheet link is missing."));
  return new Promise((resolve, reject) => {
    const callback = `amosLead_${Date.now()}_${Math.floor(Math.random() * 100000)}`;
    const script = document.createElement("script");
    let settled = false;
    const timer = window.setTimeout(() => finish(new Error("The Google Sheet did not answer.")), 20000);
    const finish = (error, data) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      try { delete window[callback]; } catch { window[callback] = undefined; }
      script.remove();
      if (error) reject(error);
      else resolve(data);
    };
    window[callback] = (data) => finish(null, data);
    const params = new URLSearchParams();
    params.set("callback", callback);
    params.set("action", "saveFlightLead");
    params.set("payload", JSON.stringify({ action: "saveFlightLead", ...payload }));
    script.onerror = () => finish(new Error("Could not reach the Google Sheet."));
    script.src = `${url}${url.includes("?") ? "&" : "?"}${params.toString()}`;
    document.head.appendChild(script);
  });
}

async function submitLead(event) {
  event.preventDefault();
  const data = {
    role: leadRole,
    name: document.querySelector("#lead-name").value.trim(),
    phone: document.querySelector("#lead-phone").value.trim(),
    company: document.querySelector("#lead-company").value.trim(),
    callback: callbackLabel(document.querySelector("#lead-when").value),
    when: document.querySelector("#lead-when").value,
    drone: selectedDrone?.label || "",
  };
  if (data.name.length < 2) {
    formError.textContent = "Enter your name.";
    return;
  }
  const problem = contactError(data.phone);
  if (problem) {
    formError.textContent = "Enter a phone number the team can call.";
    return;
  }
  if (!data.when) {
    formError.textContent = "Choose a callback time.";
    return;
  }
  formError.textContent = "";
  const submit = document.querySelector("#submit-lead");
  submit.disabled = true;
  submit.textContent = "Sending…";
  backupLead(data);
  try {
    const result = await sheetRequest(data);
    if (!result?.ok) throw new Error(result?.error || "The sheet did not save this.");
  } catch (error) {
    console.error(error);
    const message = error.message || "";
    formError.textContent = /sign in|unknown action/i.test(message)
      ? "Google is still running the old web app. Deploy a new version of the same web app, then tap Submit."
      : (message || "Could not save to the sheet.");
    submit.disabled = false;
    submit.textContent = "Submit";
    return;
  }
  form.reset();
  leadRole = "Client";
  document.querySelectorAll(".role").forEach((item) => {
    item.classList.toggle("is-on", item.dataset.role === "Client");
  });
  submit.disabled = false;
  submit.textContent = "Submit";
  congratsCopy.textContent = `Thank you, ${data.name}. You flew with ${COMPANY_NAME}, and your details are saved. We would like you to enroll with Amos.`;
  form.classList.add("hidden");
  congrats.classList.remove("hidden");
}

function updateFlight(dt, elapsed) {
  const input = mode === "flying" && !modal.classList.contains("hidden")
    ? { left: { x: 0, y: 0 }, right: { x: 0, y: 0 } }
    : readSticks();
  const yaw = rig.rotation.y;
  forward.set(-Math.sin(yaw), 0, -Math.cos(yaw));
  right.set(Math.cos(yaw), 0, -Math.sin(yaw));
  if (mode === "flying") {
    desired
      .copy(forward)
      .multiplyScalar(input.right.y * MOVE_SPEED)
      .addScaledVector(right, input.right.x * STRAFE_SPEED)
      .addScaledVector(up, input.left.y * CLIMB_SPEED);
    const blend = 1 - Math.exp(-dt * 3.6);
    velocity.lerp(desired, blend);
    const targetYawRate = -input.left.x * YAW_SPEED;
    yawRate = THREE.MathUtils.lerp(yawRate, targetYawRate, blend);
    rig.position.addScaledVector(velocity, dt);
    rig.rotation.y += yawRate * dt;
    const flat = Math.hypot(rig.position.x, rig.position.z);
    if (flat > ROOM_RADIUS) {
      rig.position.x *= ROOM_RADIUS / flat;
      rig.position.z *= ROOM_RADIUS / flat;
    }
    rig.position.y = THREE.MathUtils.clamp(rig.position.y, -1.25, 2.1);
    remaining = Math.max(0, remaining - dt);
    updateTimerLabel();
    if (remaining <= 0) openLead();
  }
  bob.position.y = Math.sin(elapsed * 2.15) * 0.02;
  const forwardSpeed = velocity.dot(forward);
  const strafeSpeed = velocity.dot(right);
  const tiltBlend = 1 - Math.exp(-dt * 6);
  const targetPitch = THREE.MathUtils.clamp(-forwardSpeed * 0.3, -0.42, 0.42);
  const targetRoll = THREE.MathUtils.clamp(strafeSpeed * 0.34, -0.4, 0.4);
  bank.rotation.x = THREE.MathUtils.lerp(bank.rotation.x, targetPitch, tiltBlend);
  bank.rotation.z = THREE.MathUtils.lerp(bank.rotation.z, targetRoll + Math.sin(elapsed * 1.2) * 0.012, tiltBlend);
}

function updateAttract(dt, elapsed) {
  rig.position.set(0, 0.78, 0);
  rig.rotation.y = elapsed * 0.35;
  bank.rotation.x = THREE.MathUtils.lerp(bank.rotation.x, -0.22, 0.08);
  bank.rotation.z = Math.sin(elapsed * 0.8) * 0.05;
  bob.position.y = Math.sin(elapsed * 2.15) * 0.02;
  camera.position.set(0.5, 0.05, 1.45);
  camera.lookAt(0, 0.22, 0);
}

function frame() {
  const dt = Math.min(clock.getDelta(), 0.05);
  const elapsed = clock.elapsedTime;
  if (mode === "flying") updateFlight(dt, elapsed);
  else if (modelReady) updateAttract(dt, elapsed);
  if (mode !== "pick") {
    const throttle = mode === "flying" ? Math.abs(readSticks().left.y) : 0;
    rotorAnimator?.update(elapsed, throttle * 34 + velocity.length() * 10);
    renderer.render(scene, camera);
  }
  requestAnimationFrame(frame);
}

function recenterDrone() {
  velocity.set(0, 0, 0);
  yawRate = 0;
  if (mode === "flying") {
    placeDroneInFront();
    return;
  }
  rig.position.set(0, 0.78, 0);
  rig.rotation.set(0, 0, 0);
  bank.rotation.set(-0.22, 0, 0);
}

function showDroneChoices() {
  chooser.classList.remove("hidden");
  pickStatus.textContent = mode === "flying" ? "Choose a drone. The flight keeps going." : "";
}

async function chooseDrone(id) {
  if (choosing) return;
  const drone = DRONES[id];
  if (!drone) return;
  if (selectedDrone?.id === id && modelReady) {
    chooser.classList.add("hidden");
    if (mode === "flying") placeDroneInFront();
    return;
  }
  const wasFlying = mode === "flying";
  const previous = selectedDrone;
  choosing = true;
  selectedDrone = drone;
  document.body.classList.add("is-chosen");
  pickStatus.textContent = `Loading ${drone.label}…`;
  if (!wasFlying) {
    chooser.classList.add("hidden");
    sheet.classList.remove("hidden");
    startButton.disabled = true;
    homeButton.disabled = true;
  }
  const loaded = await loadModel(drone.files);
  choosing = false;
  if (!loaded) {
    selectedDrone = wasFlying ? previous : null;
    if (!wasFlying) {
      modelReady = false;
      document.body.classList.remove("is-chosen");
      sheet.classList.add("hidden");
    }
    chooser.classList.remove("hidden");
    pickStatus.textContent = "That drone could not load. Try the other one.";
    return;
  }
  chooser.classList.add("hidden");
  pickStatus.textContent = "";
  if (wasFlying) {
    mode = "flying";
    document.body.classList.add("is-flying");
    sheet.classList.add("hidden");
    placeDroneInFront();
  }
}

document.querySelectorAll(".choice").forEach((button) => {
  button.addEventListener("click", () => {
    chooseDrone(button.dataset.drone).catch((error) => {
      console.error(error);
      choosing = false;
      pickStatus.textContent = "That drone could not load. Try the other one.";
    });
  });
});
document.querySelectorAll(".role").forEach((button) => {
  button.addEventListener("click", () => {
    leadRole = button.dataset.role || "Client";
    document.querySelectorAll(".role").forEach((item) => {
      item.classList.toggle("is-on", item === button);
    });
  });
});
homeButton.addEventListener("click", () => {
  if (!modelReady) return;
  if (mode !== "flying") {
    enterFlight().catch((error) => {
      console.error(error);
      setStatus("Could not start the flight.");
      startButton.disabled = false;
      homeButton.disabled = false;
      startingFlight = false;
    });
    return;
  }
  recenterDrone();
});
endButton.addEventListener("click", openLead);
recenterButton.addEventListener("click", () => {
  if (mode === "flying") placeDroneInFront();
  else recenterDrone();
});
document.querySelector("#switch-drone").addEventListener("click", showDroneChoices);

window.addEventListener("resize", resize);
window.addEventListener("keydown", (event) => {
  keys.add(event.key.toLowerCase());
  if (event.key === "Escape") closeLead();
});
window.addEventListener("keyup", (event) => keys.delete(event.key.toLowerCase()));
startButton.addEventListener("click", () => {
  enterFlight().catch((error) => {
    console.error(error);
    setStatus("Could not start the flight.");
    startButton.disabled = false;
    startingFlight = false;
  });
});
enableCameraButton.addEventListener("click", () => {
  const pending = requestRearCamera();
  pending.then(showCamera).catch((error) => {
    cameraNote.textContent = cameraMessage(error);
    cameraNote.classList.remove("hidden");
  });
});
finishButton.addEventListener("click", openLead);
keepFlying.addEventListener("click", backToDroneChoices);
document.querySelector("#congrats-choose").addEventListener("click", backToDroneChoices);
form.addEventListener("submit", (event) => {
  submitLead(event).catch((error) => {
    console.error(error);
    formError.textContent = "Could not send right now. Try again.";
  });
});

resize();
updateTimerLabel();
requestAnimationFrame(frame);
