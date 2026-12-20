import {
  Box3, BufferGeometry, Color, DirectionalLight, DoubleSide, Float32BufferAttribute,
  GridHelper, Group, HemisphereLight, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, OrthographicCamera,
  Raycaster, Scene, ShapeUtils, Vector2, Vector3, WebGLRenderer,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

const surfaceColors = {
  WallSurface: new Color("#e0e9f2"),
  GroundSurface: new Color("#a4b8cb"),
};
const cityToView = new Matrix4().makeRotationX(-Math.PI / 2);
const angle = new Vector3(1.05, 1.2, 1.4);
const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });

function triangulate(rings, points) {
  const clean = rings.map((ring) => ring[0] === ring.at(-1) ? ring.slice(0, -1) : ring);
  if (!clean.length || clean.some((ring) => ring.length < 3 || ring.some((index) => !points[index]))) {
    throw new Error("Tile contains an invalid model face");
  }
  const normal = new Vector3();
  const origin = points[clean[0][0]];
  for (let i = 1; i < clean[0].length - 1; i++) {
    normal.add(new Vector3().subVectors(points[clean[0][i]], origin)
      .cross(new Vector3().subVectors(points[clean[0][i + 1]], origin)));
  }
  if (normal.lengthSq() < 1e-14) return [];
  const magnitudes = normal.toArray().map(Math.abs);
  const omit = magnitudes.indexOf(Math.max(...magnitudes));
  const projection = (index) => {
    const p = points[index];
    return omit === 0 ? new Vector2(p.y, p.z)
      : omit === 1 ? new Vector2(p.x, p.z) : new Vector2(p.x, p.y);
  };
  if (clean.length === 1 && clean[0].length === 3) return clean;
  const [outside, ...holes] = clean.map((ring) => ring.map(projection));
  const ids = clean.flat();
  return ShapeUtils.triangulateShape(outside, holes).map(([a, b, c]) => {
    const triangle = [ids[a], ids[b], ids[c]];
    const [p, q, r] = triangle.map((index) => points[index]);
    if (new Vector3().subVectors(q, p).cross(new Vector3().subVectors(r, p)).dot(normal) < 0) {
      [triangle[1], triangle[2]] = [triangle[2], triangle[1]];
    }
    return triangle;
  });
}

function decodeVertex(point, { scale, translate }, origin) {
  if (!Array.isArray(point) || point.length !== 3 || !point.every(Number.isFinite)) {
    throw new Error("Invalid model coordinates");
  }
  return new Vector3(...point.map((coordinate, axis) => coordinate * scale[axis] + translate[axis] - origin[axis]));
}

function buildingMeshes(data, origin, material, palette) {
  const group = new Group();
  const { header, features } = data;
  try {
    for (const feature of features) {
      const points = feature.vertices.map((point) =>
        decodeVertex(point, header.transform, origin).applyMatrix4(cityToView));
      for (const [id, building] of Object.entries(feature.CityObjects)) {
        if (!["Building", "BuildingPart"].includes(building.type)) continue;
        const attrs = building.attributes ?? {};
        const positions = [];
        const colors = [];
        for (const geometry of (building.geometry ?? [])) {
          const solid = geometry.type === "Solid";
          if (!solid && !["MultiSurface", "CompositeSurface"].includes(geometry.type)) continue;
          const shells = solid ? geometry.boundaries : [geometry.boundaries];
          for (const [shellIndex, shell] of shells.entries()) {
            for (const [faceIndex, face] of shell.entries()) {
              const values = geometry.semantics?.values;
              const roleIndex = solid ? values?.[shellIndex]?.[faceIndex] : values?.[faceIndex];
              const role = geometry.semantics?.surfaces?.[roleIndex]?.type;
              const color = role === "RoofSurface" ? (attrs.inferred ? palette.inferred : palette.fitted)
                : surfaceColors[role] ?? surfaceColors.WallSurface;
              for (const triangle of triangulate(face, points)) {
                for (const index of triangle) {
                  positions.push(...points[index]);
                  colors.push(color.r, color.g, color.b);
                }
              }
            }
          }
        }
        if (!positions.length) continue;
        const geometry = new BufferGeometry();
        geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
        geometry.setAttribute("color", new Float32BufferAttribute(colors, 3));
        geometry.computeVertexNormals();
        const mesh = new Mesh(geometry, material);
        mesh.userData = { id, attrs, feature };
        group.add(mesh);
      }
    }
    return group;
  } catch (error) {
    for (const mesh of group.children) mesh.geometry.dispose();
    throw error;
  }
}

function templateGeometry(template, points) {
  if (template?.type !== "Solid") throw new Error("Unsupported tree geometry template");
  const positions = [];
  for (const shell of template.boundaries) {
    for (const face of shell) {
      for (const triangle of triangulate(face, points)) {
        for (const index of triangle) positions.push(...points[index]);
      }
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return geometry;
}

function disposeVegetation(group) {
  for (const mesh of group?.children ?? []) {
    mesh.dispose();
    mesh.geometry.dispose();
    mesh.material.dispose();
  }
}

function vegetationMeshes({ header, features }, origin, palette) {
  const definitions = header["geometry-templates"];
  if (!definitions?.templates?.length || !Array.isArray(definitions["vertices-templates"])) {
    throw new Error("The vegetation tile has no tree templates");
  }

  const points = definitions["vertices-templates"].map((point) => new Vector3(...point));
  const instances = new Map();
  let count = 0;
  for (const feature of features) {
    for (const tree of Object.values(feature.CityObjects)) {
      if (tree.type !== "SolitaryVegetationObject") continue;
      let added = false;
      for (const part of tree.geometry ?? []) {
        if (part.type !== "GeometryInstance") continue;
        const values = part.transformationMatrix;
        if (!Array.isArray(values) || values.length !== 16 || !values.every(Number.isFinite)
            || !definitions.templates[part.template]) throw new Error("Invalid tree instance");
        const anchor = decodeVertex(feature.vertices[part.boundaries[0]], header.transform, origin);
        // CityJSON stores the instance matrix in row order. Its anchor is decoded separately.
        const transform = new Matrix4().set(...values);
        transform.elements[12] += anchor.x;
        transform.elements[13] += anchor.y;
        transform.elements[14] += anchor.z;
        if (!instances.has(part.template)) instances.set(part.template, []);
        instances.get(part.template).push(transform.premultiply(cityToView));
        added = true;
      }
      if (added) count++;
    }
  }

  const group = new Group();
  try {
    for (const [template, transforms] of instances) {
      const geometry = templateGeometry(definitions.templates[template], points);
      // The Ithaca3d catalogue uses template 0 for crowns and template 1 for trunks.
      const material = new MeshStandardMaterial({ color: template === 0 ? palette.crown : palette.trunk,
        side: DoubleSide, roughness: 1 });
      const mesh = new InstancedMesh(geometry, material, transforms.length);
      group.add(mesh);
      transforms.forEach((transform, index) => mesh.setMatrixAt(index, transform));
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingBox();
      mesh.computeBoundingSphere();
    }
  } catch (error) {
    disposeVegetation(group);
    throw error;
  }
  return { group, count };
}

function inspect(panel, mesh, header) {
  panel.replaceChildren();
  if (!mesh) {
    panel.textContent = "Select a building to see roof-fit details and download its CityJSON.";
    return;
  }
  const { attrs, id, feature } = mesh.userData;
  const list = document.createElement("dl");
  const values = [["Building", attrs.ubid || id],
    ["Roof", attrs.inferred === true ? "Inferred" : attrs.inferred === false ? "LiDAR-fitted" : null],
    ["P90 roof error", Number.isFinite(attrs.p90Error) ? `${number.format(attrs.p90Error)} m` : null],
    ["Roof returns", Number.isFinite(attrs.samples) ? number.format(attrs.samples) : null]];
  for (const [label, value] of values) {
    if (value === null) continue;
    const term = document.createElement("dt");
    const detail = document.createElement("dd");
    term.textContent = label;
    detail.textContent = value;
    list.append(term, detail);
  }
  const download = document.createElement("button");
  download.type = "button";
  download.className = "download";
  download.textContent = "Download building CityJSON";
  download.addEventListener("click", () => {
    const model = {
      type: "CityJSON", version: header.version, transform: header.transform,
      metadata: { referenceSystem: header.metadata.referenceSystem },
      CityObjects: feature.CityObjects, vertices: feature.vertices,
    };
    const blob = new Blob([JSON.stringify(model)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = id.replace(/[^\w.-]/g, "_") + ".city.json";
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  panel.append(list, download);
}

export function previewTile({ host, picker, detail, reset, plan }, data, tile, forest, treesVisible) {
  const { header } = data;
  const origin = [tile.east + tile.size / 2, tile.north + tile.size / 2,
    header.metadata.geographicalExtent?.[2] ?? 0];
  const theme = getComputedStyle(host);
  const color = (property) => new Color(theme.getPropertyValue(property).trim());
  const palette = { fitted: color("--roof-fitted"), inferred: color("--roof-inferred"),
    crown: color("--tree-crown"), trunk: color("--tree-trunk") };
  const material = new MeshStandardMaterial({ vertexColors: true, side: DoubleSide, roughness: .88 });
  const selectedMaterial = material.clone();
  selectedMaterial.emissive.copy(color("--building-highlight"));
  selectedMaterial.emissiveIntensity = .55;
  let group;
  let vegetation;
  let vegetationError;
  let renderer;
  try {
    group = buildingMeshes(data, origin, material, palette);
    if (!group.children.length) throw new Error("This tile contains no renderable building meshes");
    if (forest) {
      try {
        vegetation = vegetationMeshes(forest, origin, palette);
        vegetation.group.visible = treesVisible;
      } catch (error) {
        vegetationError = error;
      }
    }
    renderer = new WebGLRenderer({ antialias: true });
  } catch (error) {
    for (const mesh of group?.children ?? []) mesh.geometry.dispose();
    disposeVegetation(vegetation?.group);
    material.dispose();
    selectedMaterial.dispose();
    throw error;
  }

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor("#edf6fd");
  renderer.domElement.tabIndex = 0;
  renderer.domElement.setAttribute("aria-label", "Interactive 3D tile. Use the building list to inspect a model.");
  host.replaceChildren(renderer.domElement);
  const scene = new Scene();
  const sunlight = new DirectionalLight("#fff", 2);
  sunlight.position.set(-1, 2, 1);
  scene.add(group, new HemisphereLight("#fff", "#a9bad0", 2), sunlight);
  const bounds = new Box3().setFromObject(group);
  if (vegetation) {
    scene.add(vegetation.group);
    bounds.union(new Box3().setFromObject(vegetation.group));
  }
  const center = bounds.getCenter(new Vector3());
  const span = Math.max(bounds.getSize(new Vector3()).length(), 45);
  const grid = new GridHelper(tile.size, Math.max(1, Math.round(tile.size / 50)), "#a8bfd1", "#d0e0ec");
  grid.position.y = bounds.min.y - .1;
  scene.add(grid);

  const camera = new OrthographicCamera();
  camera.near = .1;
  camera.far = span * 9;
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.minZoom = .5;
  controls.maxZoom = 22;
  const render = () => renderer.render(scene, camera);
  const fit = () => {
    const width = Math.max(1, host.clientWidth);
    const height = Math.max(1, host.clientHeight);
    const aspect = width / height;
    const half = span * .57 / Math.min(aspect, 1);
    camera.left = -half * aspect;
    camera.right = half * aspect;
    camera.top = half;
    camera.bottom = -half;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    render();
  };
  const setView = (direction) => {
    controls.target.copy(center);
    camera.position.copy(center).addScaledVector(direction, span * 1.75);
    camera.zoom = 1;
    camera.updateProjectionMatrix();
    controls.update();
    render();
  };
  const resetView = () => setView(angle);
  const planView = () => setView(new Vector3(0, 1.85, .00001));
  reset.addEventListener("click", resetView);
  plan.addEventListener("click", planView);
  controls.addEventListener("change", render);
  resetView();
  fit();
  const resize = new ResizeObserver(fit);
  resize.observe(host);

  const byId = new Map(group.children.map((mesh) => [mesh.userData.id, mesh]));
  picker.replaceChildren(new Option("Select a building", ""));
  for (const [id, mesh] of byId) picker.add(new Option(mesh.userData.attrs.ubid || id, id));
  let selection;
  function select(mesh) {
    if (selection) selection.material = material;
    selection = mesh;
    if (selection) selection.material = selectedMaterial;
    picker.value = mesh?.userData.id ?? "";
    inspect(detail, mesh, header);
    render();
  }
  const choose = () => select(byId.get(picker.value));
  picker.addEventListener("change", choose);
  inspect(detail, null, header);
  const pointer = new Vector2();
  const ray = new Raycaster();
  let press;
  renderer.domElement.addEventListener("pointerdown", (event) => {
    press = event.button === 0 ? [event.clientX, event.clientY] : null;
  });
  renderer.domElement.addEventListener("pointerup", (event) => {
    if (!press || Math.hypot(event.clientX - press[0], event.clientY - press[1]) > 5) return;
    const box = renderer.domElement.getBoundingClientRect();
    pointer.set((event.clientX - box.left) * 2 / box.width - 1,
      1 - (event.clientY - box.top) * 2 / box.height);
    ray.setFromCamera(pointer, camera);
    select(ray.intersectObjects(group.children, false)[0]?.object);
  });

  return {
    count: byId.size,
    treeCount: vegetation?.count ?? 0,
    vegetationError,
    showTrees(visible) {
      if (!vegetation) return;
      vegetation.group.visible = visible;
      render();
    },
    dispose() {
      resize.disconnect();
      reset.removeEventListener("click", resetView);
      plan.removeEventListener("click", planView);
      picker.removeEventListener("change", choose);
      controls.dispose();
      for (const mesh of group.children) mesh.geometry.dispose();
      disposeVegetation(vegetation?.group);
      grid.geometry.dispose();
      grid.material.dispose();
      material.dispose();
      selectedMaterial.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    },
  };
}
