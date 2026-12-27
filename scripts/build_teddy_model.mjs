// One-off authoring step: writes the Hero HQ teddy (public/models/littleheroes/teddy.glb) from plain round shapes.
// Not part of the app or the build. Usage: node scripts/build_teddy_model.mjs
import fs from 'node:fs';
import * as THREE from 'three';

const COLORS = { fur: '#b5763f', cream: '#f2d3a2', dark: '#2b1c14', scarf: '#2ecc71' };
// [color, x, y, z, radius x, radius y, radius z, tilt around z]
const BALLS = [
  ['fur', 0, 0.34, 0, 0.3, 0.33, 0.26], ['cream', 0, 0.32, 0.13, 0.2, 0.23, 0.16],
  ['fur', 0, 0.86, 0.02, 0.29, 0.26, 0.25], ['cream', 0, 0.79, 0.23, 0.13, 0.1, 0.09],
  ['fur', -0.23, 1.07, 0, 0.1, 0.1, 0.06], ['fur', 0.23, 1.07, 0, 0.1, 0.1, 0.06],
  ['cream', -0.23, 1.065, 0.04, 0.06, 0.06, 0.035], ['cream', 0.23, 1.065, 0.04, 0.06, 0.06, 0.035],
  ['dark', -0.1, 0.92, 0.245, 0.032, 0.04, 0.02], ['dark', 0.1, 0.92, 0.245, 0.032, 0.04, 0.02],
  ['dark', 0, 0.835, 0.315, 0.042, 0.03, 0.02],
  ['fur', -0.31, 0.42, 0.08, 0.1, 0.2, 0.1, -0.6], ['fur', 0.31, 0.42, 0.08, 0.1, 0.2, 0.1, 0.6],
  ['fur', -0.21, 0.13, 0.27, 0.13, 0.13, 0.2], ['fur', 0.21, 0.13, 0.27, 0.13, 0.13, 0.2],
  ['cream', -0.21, 0.13, 0.455, 0.085, 0.085, 0.025], ['cream', 0.21, 0.13, 0.455, 0.085, 0.085, 0.025],
  ['scarf', -0.085, 0.63, 0.25, 0.085, 0.055, 0.035, 0.3], ['scarf', 0.085, 0.63, 0.25, 0.085, 0.055, 0.035, -0.3],
  ['scarf', 0, 0.63, 0.27, 0.035, 0.04, 0.035]
];

const parts = Object.fromEntries(Object.keys(COLORS).map((k) => [k, { pos: [], nor: [], idx: [] }]));
function add(color, geometry, matrix) {
  geometry.applyMatrix4(matrix);
  const p = parts[color];
  const base = p.pos.length / 3;
  p.pos.push(...geometry.attributes.position.array);
  p.nor.push(...geometry.attributes.normal.array);
  p.idx.push(...Array.from(geometry.index.array, (i) => i + base));
}
for (const [color, x, y, z, rx, ry, rz, tilt = 0] of BALLS) {
  const small = Math.max(rx, ry, rz) < 0.12;
  add(color, new THREE.SphereGeometry(1, small ? 10 : 18, small ? 8 : 14), new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, tilt)), new THREE.Vector3(rx, ry, rz)
  ));
}
add('scarf', new THREE.TorusGeometry(0.2, 0.035, 8, 20), new THREE.Matrix4().makeRotationX(Math.PI / 2).setPosition(0, 0.63, 0.03));

const chunks = [];
let length = 0;
const gltf = {
  asset: { version: '2.0', generator: 'Little Heroes build_teddy_model.mjs' },
  scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: 'teddy', mesh: 0, scale: [0.4, 0.4, 0.4] }],
  meshes: [{ primitives: [] }], materials: [], accessors: [], bufferViews: [], buffers: []
};
function accessor(array, type, target, extra = {}) {
  const buf = Buffer.from(array.buffer);
  gltf.bufferViews.push({ buffer: 0, byteOffset: length, byteLength: buf.length, target });
  const pad = Buffer.alloc((4 - (buf.length % 4)) % 4);
  chunks.push(buf, pad);
  length += buf.length + pad.length;
  gltf.accessors.push({
    bufferView: gltf.bufferViews.length - 1, componentType: array instanceof Uint16Array ? 5123 : 5126,
    count: type === 'VEC3' ? array.length / 3 : array.length, type, ...extra
  });
  return gltf.accessors.length - 1;
}
for (const [name, p] of Object.entries(parts)) {
  const pos = new Float32Array(p.pos);
  const axis = (fn) => [0, 1, 2].map((a) => pos.reduce((m, v, i) => (i % 3 === a ? fn(m, v) : m), fn === Math.min ? Infinity : -Infinity));
  const { r, g, b } = new THREE.Color(COLORS[name]);
  gltf.materials.push({ name, pbrMetallicRoughness: { baseColorFactor: [r, g, b, 1], metallicFactor: 0, roughnessFactor: 0.9 } });
  gltf.meshes[0].primitives.push({
    attributes: {
      POSITION: accessor(pos, 'VEC3', 34962, { min: axis(Math.min), max: axis(Math.max) }),
      NORMAL: accessor(new Float32Array(p.nor), 'VEC3', 34962)
    },
    indices: accessor(new Uint16Array(p.idx), 'SCALAR', 34963),
    material: gltf.materials.length - 1
  });
}
gltf.buffers.push({ byteLength: length });
let json = Buffer.from(JSON.stringify(gltf));
json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
const header = Buffer.alloc(20);
header.write('glTF', 0);
[2, 28 + json.length + length, json.length, 0x4e4f534a].forEach((v, i) => header.writeUInt32LE(v, 4 + i * 4));
const binHeader = Buffer.alloc(8);
binHeader.writeUInt32LE(length, 0);
binHeader.writeUInt32LE(0x004e4942, 4);
fs.mkdirSync('public/models/littleheroes', { recursive: true });
fs.writeFileSync('public/models/littleheroes/teddy.glb', Buffer.concat([header, json, binHeader, ...chunks]));
