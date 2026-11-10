import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

var ZONE = {
  you: { o: [0.42, 0.38, 0.22], r: 0.26 },
  apps: { o: [0.38, -0.12, 0.28], r: 0.28 },
  routines: { o: [0, 0.52, 0.05], r: 0.3 },
  walk: { o: [0.06, 0.08, 0], r: 0.32 },
  skills: { o: [-0.42, 0.32, -0.08], r: 0.24 },
  memory: { o: [0.12, -0.32, 0.18], r: 0.22 },
  building: { o: [0, -0.58, -0.06], r: 0.14 }
};

function hex(c) {
  return new THREE.Color(c);
}

function headPoint(theta, phi) {
  var x = 1.15 * Math.sin(phi) * Math.sin(theta) + 0.04;
  var y = 1.32 * Math.cos(phi) + 0.06;
  var z = 0.95 * Math.sin(phi) * Math.cos(theta);
  if (y < -0.4) {
    var t = Math.min(1, Math.max(0, (-0.4 - y) / 0.62));
    x *= 1 - t * 0.42;
    z *= 1 - t * 0.48;
    y -= t * 0.22;
  }
  return new THREE.Vector3(x, y, z);
}

export function mountLab(canvas) {
  var reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.setClearColor(0x070d18, 1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;

  var scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x070d18, 0.14);

  var camera = new THREE.PerspectiveCamera(42, 1, 0.08, 40);
  var homePos = new THREE.Vector3(0.1, 0.15, 3.35);
  var homeTarget = new THREE.Vector3(0, 0.05, 0);
  camera.position.copy(homePos);
  camera.lookAt(homeTarget);

  var controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  controls.minDistance = 1.35;
  controls.maxDistance = 6.2;
  controls.target.copy(homeTarget);
  controls.enablePan = true;
  controls.panSpeed = 0.55;

  scene.add(new THREE.AmbientLight(0x334155, 0.55));
  var key = new THREE.DirectionalLight(0xbae6fd, 1.1);
  key.position.set(2.4, 3.2, 2.8);
  scene.add(key);
  var rim = new THREE.DirectionalLight(0xf9a8d4, 0.65);
  rim.position.set(-2.8, 1.2, -2.2);
  scene.add(rim);
  var fill = new THREE.PointLight(0x22d3ee, 0.9, 12);
  fill.position.set(0, -0.5, 2.5);
  scene.add(fill);

  var lab = new THREE.Group();
  var grid = new THREE.GridHelper(5.2, 22, 0x22d3ee, 0x1e293b);
  grid.position.y = -1.05;
  grid.material.opacity = 0.35;
  grid.material.transparent = true;
  lab.add(grid);
  var pedestal = new THREE.Mesh(
    new THREE.CylinderGeometry(0.08, 0.12, 0.55, 24),
    new THREE.MeshStandardMaterial({ color: 0x64748b, metalness: 0.35, roughness: 0.55 })
  );
  pedestal.position.set(0, -0.78, 0);
  lab.add(pedestal);
  var plate = new THREE.Mesh(
    new THREE.CylinderGeometry(0.55, 0.62, 0.06, 32),
    new THREE.MeshStandardMaterial({ color: 0x0f172a, metalness: 0.5, roughness: 0.4 })
  );
  plate.position.y = -1.02;
  lab.add(plate);
  scene.add(lab);

  var subject = new THREE.Group();
  scene.add(subject);

  var headGroup = new THREE.Group();
  subject.add(headGroup);
  var connectomePts = [];
  var cols = 26, rows = 16;
  for (var r = 0; r < rows; r++) {
    for (var c = 0; c < cols; c++) {
      var u = c / (cols - 1);
      var v = r / (rows - 1);
      var theta = -Math.PI * 0.62 + u * Math.PI * 1.18;
      var phi = 0.28 + v * 1.22;
      connectomePts.push(headPoint(theta, phi));
    }
  }
  var linePos = [];
  function link(a, b) {
    linePos.push(connectomePts[a].x, connectomePts[a].y, connectomePts[a].z);
    linePos.push(connectomePts[b].x, connectomePts[b].y, connectomePts[b].z);
  }
  for (var r = 0; r < rows; r++) {
    for (var c = 0; c < cols; c++) {
      var i = r * cols + c;
      if (c < cols - 1) link(i, i + 1);
      if (r < rows - 1) link(i, i + cols);
      if (r < rows - 1 && c < cols - 1) link(i, i + cols + 1);
    }
  }
  for (var n = 0; n < 55; n++) {
    var a = (Math.random() * connectomePts.length) | 0;
    var b = (Math.random() * connectomePts.length) | 0;
    if (connectomePts[a].distanceTo(connectomePts[b]) < 0.85) link(a, b);
  }
  var headLines = new THREE.BufferGeometry();
  headLines.setAttribute("position", new THREE.Float32BufferAttribute(linePos, 3));
  var headWire = new THREE.LineSegments(
    headLines,
    new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.32 })
  );
  headGroup.add(headWire);
  var headDotPos = new Float32Array(connectomePts.length * 3);
  for (var i = 0; i < connectomePts.length; i++) {
    headDotPos[i * 3] = connectomePts[i].x;
    headDotPos[i * 3 + 1] = connectomePts[i].y;
    headDotPos[i * 3 + 2] = connectomePts[i].z;
  }
  var headDots = new THREE.Points(
    new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(headDotPos, 3)),
    new THREE.PointsMaterial({ color: 0x7dd3fc, size: 0.018, transparent: true, opacity: 0.65, depthWrite: false })
  );
  headGroup.add(headDots);

  var brainRoot = new THREE.Group();
  subject.add(brainRoot);
  var zonePick = [];
  var zoneGlow = [];
  var pieceMeshes = [];
  var edgeGroup = new THREE.Group();
  brainRoot.add(edgeGroup);
  var pulseDots = [];
  var clock = new THREE.Clock();
  var camGoal = { pos: homePos.clone(), target: homeTarget.clone() };

  function zoneCenter(id) {
    var z = ZONE[id];
    return new THREE.Vector3(z.o[0], z.o[1], z.o[2]);
  }

  function makeZones() {
    window.GROUPS.forEach(function (g) {
      var z = ZONE[g.id];
      if (!z) return;
      var pick = new THREE.Mesh(
        new THREE.SphereGeometry(z.r, 12, 10),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      pick.position.set(z.o[0], z.o[1], z.o[2]);
      pick.userData.groupId = g.id;
      brainRoot.add(pick);
      zonePick.push(pick);
      var glow = new THREE.Mesh(
        new THREE.SphereGeometry(z.r * 0.92, 20, 16),
        new THREE.MeshStandardMaterial({
          color: hex(g.color),
          emissive: hex(g.color),
          emissiveIntensity: 0.08,
          transparent: true,
          opacity: 0.12,
          depthWrite: false
        })
      );
      glow.position.copy(pick.position);
      glow.userData.groupId = g.id;
      zoneGlow.push(glow);
      brainRoot.add(glow);
    });
  }

  function clearPieces() {
    pieceMeshes.forEach(function (m) { brainRoot.remove(m); });
    pieceMeshes = [];
    edgeGroup.clear();
    pulseDots.forEach(function (p) { subject.remove(p); });
    pulseDots = [];
  }

  function layoutPieces(groupId) {
    clearPieces();
    var g = window.groupOf(groupId);
    var members = window.membersOf(g);
    var center = zoneCenter(groupId);
    var cols = members.length > 9 ? 2 : 1;
    members.forEach(function (n, i) {
      var c = i % cols;
      var r = Math.floor(i / cols);
      var mesh = new THREE.Mesh(
        new THREE.SphereGeometry(0.045, 10, 8),
        new THREE.MeshStandardMaterial({
          color: hex(g.color),
          emissive: hex(g.color),
          emissiveIntensity: window.selected === n.id ? 0.85 : 0.35,
          metalness: 0.2,
          roughness: 0.35
        })
      );
      mesh.position.copy(center).add(new THREE.Vector3((c - (cols - 1) / 2) * 0.22, (r - (members.length / cols - 1) / 2) * -0.14, 0.18));
      mesh.userData.nodeId = n.id;
      brainRoot.add(mesh);
      pieceMeshes.push(mesh);
    });
  }

  function drawEdges() {
    edgeGroup.clear();
    if (!window.selected) return;
    var origin = pieceMeshes.find(function (m) { return m.userData.nodeId === window.selected; });
    if (!origin) return;
    var near = window.neighbors(window.selected);
    Object.keys(near).forEach(function (nid) {
      var target = pieceMeshes.find(function (m) { return m.userData.nodeId === nid; });
      if (!target) {
        var node = window.byId[nid];
        var z = zoneCenter(node.group);
        target = { position: z };
      } else target = { position: target.position };
      var pts = [origin.position.clone(), target.position.clone()];
      var curve = new THREE.CatmullRomCurve3(pts);
      var geo = new THREE.BufferGeometry().setFromPoints(curve.getPoints(24));
      var col = hex(window.colorOf(window.byId[window.selected]));
      var line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: 0.75 }));
      edgeGroup.add(line);
      if (reduced) return;
      var dot = new THREE.Mesh(
        new THREE.SphereGeometry(0.02, 6, 6),
        new THREE.MeshBasicMaterial({ color: 0xf8fafc })
      );
      dot.userData.t = Math.random();
      dot.userData.curve = curve;
      brainRoot.add(dot);
      pulseDots.push(dot);
    });
  }

  function refreshZones() {
    var q = window.query || "";
    var hot = window.shelfFocus;
    var sel = window.selected;
    zoneGlow.forEach(function (mesh) {
      var id = mesh.userData.groupId;
      var g = window.groupOf(id);
      var dim = q && !window.membersOf(g).some(window.matches);
      var on = hot === id || (sel && window.byId[sel].group === id);
      mesh.material.opacity = dim ? 0.04 : on ? 0.38 : 0.14;
      mesh.material.emissiveIntensity = on ? 0.55 : 0.1;
    });
    headWire.material.opacity = sel || hot ? 0.48 : 0.32;
  }

  function flyTo(target, dist) {
    var dir = camera.position.clone().sub(controls.target).normalize();
    camGoal.target.copy(target);
    camGoal.pos.copy(target).add(dir.multiplyScalar(dist));
  }

  function syncView() {
    refreshZones();
    if (window.shelfFocus) {
      layoutPieces(window.shelfFocus);
      flyTo(zoneCenter(window.shelfFocus), 1.55);
    } else if (window.selected) {
      layoutPieces(window.byId[window.selected].group);
      drawEdges();
      var z = zoneCenter(window.byId[window.selected].group);
      flyTo(z, 1.65);
    } else {
      clearPieces();
      camGoal.pos.copy(homePos);
      camGoal.target.copy(homeTarget);
    }
  }

  var loader = new GLTFLoader();
  var modelUrl = document.querySelector('meta[name="brain-model"]')?.getAttribute("content")
    || new URL("../assets/brain.glb", import.meta.url).href;
  loader.load(
    modelUrl,
    function (gltf) {
      var model = gltf.scene;
      var brainMeshes = [];
      model.traverse(function (child) {
        if (!child.isMesh) return;
        var b = new THREE.Box3().setFromObject(child);
        var size = b.getSize(new THREE.Vector3());
        if (size.y < 0.08 && b.max.y < 0.12) {
          child.visible = false;
          return;
        }
        child.material = new THREE.MeshStandardMaterial({
          color: 0xe8b4a8,
          roughness: 0.62,
          metalness: 0.08,
          emissive: 0x1a0a08,
          emissiveIntensity: 0.15
        });
        brainMeshes.push(child);
        child.castShadow = false;
        child.receiveShadow = false;
      });
      if (!brainMeshes.length) {
        model.traverse(function (child) {
          if (child.isMesh) child.visible = true;
        });
      }
      var box = new THREE.Box3().setFromObject(model);
      var center = box.getCenter(new THREE.Vector3());
      var size = box.getSize(new THREE.Vector3());
      model.position.sub(center);
      var scale = 2.15 / Math.max(size.x, size.y, size.z);
      model.scale.setScalar(scale);
      brainRoot.add(model);
      makeZones();
      syncView();
    },
    undefined,
    function () {
      var fallback = new THREE.Mesh(
        new THREE.IcosahedronGeometry(0.95, 3),
        new THREE.MeshStandardMaterial({ color: 0xe8b4a8, roughness: 0.6, wireframe: true })
      );
      brainRoot.add(fallback);
      makeZones();
      syncView();
    }
  );

  var raycaster = new THREE.Raycaster();
  var pointer = new THREE.Vector2();
  var dragStart = null;

  canvas.addEventListener("pointerdown", function (e) {
    if (e.button !== 0) return;
    dragStart = { x: e.clientX, y: e.clientY };
  });
  canvas.addEventListener("pointerup", function (e) {
    if (!dragStart) return;
    var dx = e.clientX - dragStart.x;
    var dy = e.clientY - dragStart.y;
    dragStart = null;
    if (dx * dx + dy * dy > 36) return;
    var rect = canvas.getBoundingClientRect();
    pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    var hits = raycaster.intersectObjects(pieceMeshes.concat(zonePick), true);
    if (!hits.length) {
      if (window.selected) window.choose(window.selected);
      return;
    }
    var o = hits[0].object;
    if (o.userData.nodeId) window.choose(o.userData.nodeId);
    else if (o.userData.groupId) window.focusShelf(o.userData.groupId);
  });

  function resize() {
    var rect = canvas.getBoundingClientRect();
    var w = Math.max(1, rect.width);
    var h = Math.max(1, rect.height);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  window.addEventListener("resize", resize);
  resize();

  window.__lab = {
    syncView: syncView,
    zoomBy: function (factor) {
      var offset = camera.position.clone().sub(controls.target);
      offset.multiplyScalar(factor);
      var len = offset.length();
      offset.setLength(Math.min(6.2, Math.max(1.35, len)));
      camGoal.pos.copy(controls.target).add(offset);
    },
    resetCamera: function () {
      camGoal.pos.copy(homePos);
      camGoal.target.copy(homeTarget);
      controls.target.copy(homeTarget);
    }
  };

  function animate() {
    requestAnimationFrame(animate);
    var t = clock.getElapsedTime();
    if (!reduced) {
      headWire.rotation.y = Math.sin(t * 0.15) * 0.02;
      pulseDots.forEach(function (dot) {
        dot.userData.t = (dot.userData.t + 0.012) % 1;
        var p = dot.userData.curve.getPoint(dot.userData.t);
        dot.position.copy(p);
      });
    }
    camera.position.lerp(camGoal.pos, 0.08);
    controls.target.lerp(camGoal.target, 0.1);
    controls.update();
    renderer.render(scene, camera);
  }
  animate();
}

mountLab(document.getElementById("graph"));
