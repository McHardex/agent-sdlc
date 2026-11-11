/* Shelf map — 7 scopes. Layout and edge rules match architecture-onion.html */

var byId = {};
NODES.forEach(function (n) { byId[n.id] = n; });
var selected = null;
var shelfFocus = null;
var focusPinned = false;
var query = "";
var reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
var COL = 252;
var ROW = 50;
var vx = 8, vy = 4, vw = 1600, vh = 900;
var home = { x: 8, y: 4, w: 1600, h: 900 };
var SVG = "http://www.w3.org/2000/svg";

function membersOf(g) {
  return NODES.filter(function (n) { return n.group === g.id; });
}
function groupOf(id) {
  return GROUPS.filter(function (g) { return g.id === id; })[0];
}
function colorOf(node) {
  for (var i = 0; i < GROUPS.length; i++) if (GROUPS[i].id === node.group) return GROUPS[i].color;
  return "#7dd3fc";
}
function neighbors(id) {
  var set = {};
  EDGES.forEach(function (e) {
    if (e[0] === id) set[e[1]] = true;
    if (e[1] === id) set[e[0]] = true;
  });
  return set;
}
function matches(n) {
  if (!query) return true;
  var q = query.toLowerCase();
  return n.label.toLowerCase().indexOf(q) >= 0 || n.file.toLowerCase().indexOf(q) >= 0 || n.story.toLowerCase().indexOf(q) >= 0;
}
function matchList() {
  return NODES.filter(matches);
}
function shelfName(g) {
  return (g.letter ? g.letter + " · " : "") + g.title;
}

function place() {
  var right = 0, bottom = 0;
  GROUPS.forEach(function (g, gi) {
    var members = membersOf(g);
    members.forEach(function (n, i) {
      n.x = 56 + gi * COL;
      n.y = 96 + i * ROW;
      if (n.x > right) right = n.x;
      if (n.y > bottom) bottom = n.y;
    });
    var m = membersOf(g);
    if (m.length) {
      g._x = m[0].x;
      g._y = m[0].y;
      g._h = (m.length - 1) * ROW + 48;
    }
  });
  vw = right + 220;
  vh = bottom + 88;
  vx = 8;
  vy = 4;
  home = { x: vx, y: vy, w: vw, h: vh };
}

function el(name) {
  return document.createElementNS(SVG, name);
}

function nodeAnchor(n) {
  return { x: n.x + 16, y: n.y };
}

function drawShelf(svg, g, members, span, hot, dim) {
  if (!members.length) return;
  var x0 = members[0].x;
  var y0 = members[0].y;
  var shelfW = COL - 36;
  var shelfX = x0 - 34;
  var shelfY = y0 - 44;
  var shelfH = Math.max((members.length - 1) * ROW + 36, span + 72);

  var shelf = el("g");
  shelf.setAttribute("class", "shelf" + (hot ? " is-hot" : "") + (dim ? " is-dim" : ""));

  var plate = el("rect");
  plate.setAttribute("class", "shelf-plate");
  plate.setAttribute("x", String(shelfX));
  plate.setAttribute("y", String(shelfY));
  plate.setAttribute("width", String(shelfW));
  plate.setAttribute("height", String(shelfH));
  plate.setAttribute("rx", "14");
  plate.setAttribute("fill", g.color);
  plate.setAttribute("fill-opacity", dim ? "0.02" : hot ? "0.07" : "0.04");
  plate.setAttribute("stroke", g.color);
  plate.setAttribute("stroke-opacity", dim ? "0.1" : hot ? "0.48" : "0.26");
  plate.style.cursor = "pointer";
  plate.addEventListener("click", function () { focusShelf(g.id); });
  shelf.appendChild(plate);

  var cap = el("line");
  cap.setAttribute("class", "shelf-cap");
  cap.setAttribute("x1", String(shelfX + 10));
  cap.setAttribute("x2", String(shelfX + shelfW - 10));
  cap.setAttribute("y1", String(shelfY + 4));
  cap.setAttribute("y2", String(shelfY + 4));
  cap.setAttribute("stroke", g.color);
  cap.setAttribute("stroke-opacity", hot ? "0.7" : "0.4");
  cap.setAttribute("stroke-width", "2");
  cap.setAttribute("stroke-linecap", "round");
  shelf.appendChild(cap);

  var title = el("text");
  title.setAttribute("class", "shelf-title");
  title.setAttribute("x", String(x0 - 22));
  title.setAttribute("y", String(shelfY - 12));
  title.setAttribute("fill", g.color);
  title.textContent = shelfName(g);
  shelf.appendChild(title);

  svg.appendChild(shelf);
}

function curve(a, b) {
  var sameShelf = Math.abs(a.x - b.x) < 44;
  if (sameShelf) {
    var my = (a.y + b.y) / 2;
    return "M " + a.x + " " + a.y + " Q " + (a.x + 42) + " " + my + " " + b.x + " " + b.y;
  }
  var gx = (a.x + b.x) / 2;
  return "M " + a.x + " " + a.y + " C " + gx + " " + a.y + ", " + gx + " " + b.y + ", " + b.x + " " + b.y;
}

function nodeVisible(n) {
  if (query && !matches(n)) return false;
  if (shelfFocus && n.group !== shelfFocus && !selected) return false;
  return true;
}

function shouldDrawEdge(e) {
  if (!selected) return false;
  return e[0] === selected || e[1] === selected;
}

function render() {
  var svg = document.getElementById("graph");
  svg.setAttribute("viewBox", vx + " " + vy + " " + vw + " " + vh);
  svg.replaceChildren();

  var defs = el("defs");
  var filter = el("filter");
  filter.setAttribute("id", "glow");
  filter.setAttribute("x", "-80%");
  filter.setAttribute("y", "-80%");
  filter.setAttribute("width", "260%");
  filter.setAttribute("height", "260%");
  var blur = el("feGaussianBlur");
  blur.setAttribute("stdDeviation", "2.4");
  blur.setAttribute("result", "b");
  var merge = el("feMerge");
  var n1 = el("feMergeNode");
  n1.setAttribute("in", "b");
  var n2 = el("feMergeNode");
  n2.setAttribute("in", "SourceGraphic");
  merge.appendChild(n1);
  merge.appendChild(n2);
  filter.appendChild(blur);
  filter.appendChild(merge);
  defs.appendChild(filter);
  svg.appendChild(defs);

  var span = 0;
  GROUPS.forEach(function (g) {
    var members = membersOf(g);
    if (members.length > 1) span = Math.max(span, members[members.length - 1].y - members[0].y);
  });

  GROUPS.forEach(function (g) {
    var members = membersOf(g);
    if (!members.length) return;
    if (query && !members.some(matches)) return;
    if (shelfFocus && g.id !== shelfFocus && !selected) return;
    var hot = shelfFocus === g.id;
    var dim = shelfFocus && !hot;
    drawShelf(svg, g, members, span, hot, dim);
  });

  var near = selected ? neighbors(selected) : null;

  if (selected) {
    EDGES.forEach(function (e) {
      if (!shouldDrawEdge(e)) return;
      var a = byId[e[0]], b = byId[e[1]];
      if (!a || !b) return;
      if (!nodeVisible(a) && a.id !== selected) return;
      if (!nodeVisible(b) && b.id !== selected) return;
      var path = el("path");
      path.setAttribute("d", curve(nodeAnchor(a), nodeAnchor(b)));
      path.setAttribute("class", "edge is-on");
      path.setAttribute("stroke", colorOf(a));
      path.setAttribute("stroke-width", "2.2");
      path.setAttribute("filter", "url(#glow)");
      svg.appendChild(path);
    });
  }

  NODES.forEach(function (n) {
    if (!nodeVisible(n)) return;
    var dim = selected && selected !== n.id && !(near && near[n.id]);
    if (query && matches(n)) dim = false;
    var gNode = el("g");
    gNode.setAttribute("class", "node" + (dim ? " is-dim" : ""));
    gNode.setAttribute("role", "button");
    gNode.setAttribute("tabindex", "0");
    gNode.setAttribute("aria-label", n.label);
    gNode.setAttribute("aria-pressed", selected === n.id ? "true" : "false");

    var on = selected === n.id;

    var hit = el("circle");
    hit.setAttribute("cx", n.x);
    hit.setAttribute("cy", n.y);
    hit.setAttribute("r", "15");
    hit.setAttribute("fill", "transparent");

    var dot = el("circle");
    dot.setAttribute("class", "node-dot");
    dot.setAttribute("cx", n.x);
    dot.setAttribute("cy", n.y);
    dot.setAttribute("r", on ? "9" : "7");
    dot.setAttribute("fill", colorOf(n));
    dot.setAttribute("stroke", on ? "#e7eef8" : "rgba(2, 6, 23, 0.75)");
    dot.setAttribute("stroke-width", on ? "2.2" : "1.4");
    if (!dim) dot.setAttribute("filter", "url(#glow)");

    var t = el("text");
    t.setAttribute("class", "node-label");
    t.setAttribute("x", n.x + 18);
    t.setAttribute("y", n.y + 4);
    t.textContent = n.label;

    gNode.appendChild(hit);
    gNode.appendChild(dot);
    gNode.appendChild(t);
    gNode.addEventListener("click", function (ev) { ev.stopPropagation(); choose(n.id); });
    gNode.addEventListener("keydown", function (ev) {
      if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); choose(n.id); }
    });
    svg.appendChild(gNode);

    var box = t.getBBox();
    var chip = el("rect");
    chip.setAttribute("class", "node-chip");
    chip.setAttribute("x", box.x - 6);
    chip.setAttribute("y", box.y - 3);
    chip.setAttribute("width", box.width + 12);
    chip.setAttribute("height", box.height + 6);
    chip.setAttribute("rx", "4");
    chip.setAttribute("stroke", colorOf(n));
    chip.setAttribute("stroke-opacity", on ? "0.65" : "0.28");
    gNode.insertBefore(chip, t);
  });
}

function choose(id) {
  selected = selected === id ? null : id;
  if (selected) {
    shelfFocus = null;
    focusPinned = false;
  }
  paintShelves();
  render();
  paintPanel();
}

function focusShelf(id) {
  selected = null;
  if (shelfFocus === id) {
    shelfFocus = null;
    focusPinned = false;
  } else {
    shelfFocus = id;
    focusPinned = true;
  }
  paintShelves();
  render();
  paintPanel();
}

function paintShelves() {
  var row = document.getElementById("shelves");
  row.replaceChildren();
  GROUPS.forEach(function (g) {
    var count = membersOf(g).length;
    var b = document.createElement("button");
    b.type = "button";
    b.textContent = shelfName(g) + " · " + count;
    b.style.color = g.color;
    b.style.borderColor = shelfFocus === g.id ? g.color : "";
    if (shelfFocus === g.id) b.className = "is-on";
    b.setAttribute("aria-pressed", shelfFocus === g.id ? "true" : "false");
    b.addEventListener("click", function () { focusShelf(g.id); });
    row.appendChild(b);
  });
}

var ZOOM_MIN = 480;
var ZOOM_MAX = 2800;
var PAN_SCALE = 1.05;
var HALO_EASE = 0.52;
var HALO_DRAG_EASE = 0.92;
var DRIFT_EASE = 0.11;

function zoomBy(factor) {
  var nextW = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, vw * factor));
  var nextH = vh * (nextW / vw);
  vx += (vw - nextW) / 2;
  vy += (vh - nextH) / 2;
  vw = nextW;
  vh = nextH;
  render();
}

function wheelFactor(event) {
  var d = event.deltaY;
  if (event.deltaMode === 1) d *= 32;
  else if (event.deltaMode === 2) d *= 320;
  var z = Math.max(-0.06, Math.min(0.06, -d * 0.0012));
  return Math.exp(z);
}

function resetView() {
  selected = null;
  shelfFocus = null;
  focusPinned = false;
  vx = home.x;
  vy = home.y;
  vw = home.w;
  vh = home.h;
  paintShelves();
  render();
  paintPanel();
}

function initAtmosphere() {
  if (reduced) return;
  var stage = document.getElementById("stage");
  var brainCanvas = document.getElementById("brainNet");
  var canvas = document.getElementById("atmosphere");
  var mapLayer = document.getElementById("mapLayer");
  var halo = document.getElementById("cursorHalo");
  if (!stage || !canvas || !mapLayer || !halo) return;

  var brain = brainCanvas && typeof createBrainConnectome === "function"
    ? createBrainConnectome(brainCanvas)
    : null;

  var ctx = canvas.getContext("2d");
  var dpr = Math.min(2, window.devicePixelRatio || 1);
  var w = 0, h = 0;
  var dust = [];
  var target = { x: 0.5, y: 0.5, px: -200, py: -200, rgb: "199, 210, 254" };
  var smooth = { x: 0.5, y: 0.5, px: -200, py: -200, ox: 0, oy: 0, ox2: 0, oy2: 0 };

  function seed() {
    dust = [];
    for (var i = 0; i < 96; i++) {
      dust.push({
        x: Math.random(),
        y: Math.random(),
        z: 0.25 + Math.random() * 0.75,
        r: 0.4 + Math.random() * 1.6,
        a: 0.05 + Math.random() * 0.45
      });
    }
  }

  function resize() {
    var rect = stage.getBoundingClientRect();
    w = Math.max(1, rect.width);
    h = Math.max(1, rect.height);
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    canvas.style.width = w + "px";
    canvas.style.height = h + "px";
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!dust.length) seed();
    if (brain) brain.resize(w, h);
  }

  function pickTint(event) {
    var node = event.target.closest && event.target.closest(".node");
    if (!node) {
      target.rgb = "199, 210, 254";
      return;
    }
    var dot = node.querySelector(".node-dot");
    if (!dot) return;
    var fill = dot.getAttribute("fill") || "#c7d2fe";
    var hex = fill.replace("#", "");
    if (hex.length !== 6) return;
    var r = parseInt(hex.slice(0, 2), 16);
    var g = parseInt(hex.slice(2, 4), 16);
    var b = parseInt(hex.slice(4, 6), 16);
    if (isNaN(r)) return;
    target.rgb = r + ", " + g + ", " + b;
  }

  function onPointerMove(event) {
    var rect = stage.getBoundingClientRect();
    target.x = (event.clientX - rect.left) / rect.width;
    target.y = (event.clientY - rect.top) / rect.height;
    target.px = event.clientX - rect.left;
    target.py = event.clientY - rect.top;
    pickTint(event);
    stage.classList.add("is-hover");
  }

  stage.addEventListener("pointermove", onPointerMove);
  stage.addEventListener("pointerenter", onPointerMove);
  stage.addEventListener("pointerleave", function () {
    stage.classList.remove("is-hover");
    target.x = 0.5;
    target.y = 0.5;
    target.rgb = "199, 210, 254";
  });

  if (window.ResizeObserver) {
    new ResizeObserver(resize).observe(stage);
  } else {
    window.addEventListener("resize", resize);
  }
  resize();

  function draw() {
    ctx.clearRect(0, 0, w, h);
    var driftX = (smooth.x - 0.5) * 36;
    var driftY = (smooth.y - 0.5) * 24;
    var bandX = w * (0.32 + (smooth.x - 0.5) * 0.08);
    var bandY = h * (0.48 + (smooth.y - 0.5) * 0.06);
    var grd = ctx.createLinearGradient(bandX - w * 0.4, bandY, bandX + w * 0.5, bandY + h * 0.15);
    grd.addColorStop(0, "rgba(148, 163, 184, 0)");
    grd.addColorStop(0.45, "rgba(199, 210, 254, 0.045)");
    grd.addColorStop(0.55, "rgba(34, 211, 238, 0.04)");
    grd.addColorStop(1, "rgba(148, 163, 184, 0)");
    ctx.fillStyle = grd;
    ctx.fillRect(0, 0, w, h);

    for (var i = 0; i < dust.length; i++) {
      var s = dust[i];
      var sx = (s.x * w + driftX * s.z) % w;
      var sy = (s.y * h + driftY * s.z * 0.85) % h;
      if (sx < 0) sx += w;
      if (sy < 0) sy += h;
      ctx.beginPath();
      ctx.arc(sx, sy, s.r * (0.6 + s.z * 0.5), 0, Math.PI * 2);
      ctx.fillStyle = "rgba(210, 225, 248, " + s.a + ")";
      ctx.fill();
    }
  }

  var lastFrame = performance.now();

  function tick(now) {
    if (!now) now = performance.now();
    var dt = Math.min(0.05, (now - lastFrame) / 1000);
    lastFrame = now;

    var dragging = stage.classList.contains("is-drag");
    var haloEase = dragging ? HALO_DRAG_EASE : HALO_EASE;
    smooth.x += (target.x - smooth.x) * DRIFT_EASE;
    smooth.y += (target.y - smooth.y) * DRIFT_EASE;
    smooth.px += (target.px - smooth.px) * haloEase;
    smooth.py += (target.py - smooth.py) * haloEase;
    smooth.ox += (target.px - smooth.ox) * 0.08;
    smooth.oy += (target.py - smooth.oy) * 0.08;

    var parx = (smooth.x - 0.5) * 52;
    var pary = (smooth.y - 0.5) * 36;
    stage.style.setProperty("--parx", parx.toFixed(2) + "px");
    stage.style.setProperty("--pary", pary.toFixed(2) + "px");
    stage.style.setProperty("--grid-x", (-parx * 0.35).toFixed(2) + "px");
    stage.style.setProperty("--grid-y", (-pary * 0.35).toFixed(2) + "px");
    stage.style.setProperty("--halo-rgb", target.rgb);

    halo.style.transform = "translate(" + smooth.px.toFixed(2) + "px," + smooth.py.toFixed(2) + "px)";

    var lagX = (smooth.ox - smooth.px) * 0.025;
    var lagY = (smooth.oy - smooth.py) * 0.025;
    mapLayer.style.transform = "translate(" + (parx * 0.08 + lagX).toFixed(2) + "px," + (pary * 0.06 + lagY).toFixed(2) + "px)";

    if (brain) brain.draw(smooth, now, dt);
    draw();
    requestAnimationFrame(tick);
  }

  requestAnimationFrame(tick);
}

function boot() {
  place();
  paintShelves();
  render();
  paintPanel();
  initAtmosphere();

  document.getElementById("zoomIn").addEventListener("click", function () { zoomBy(0.86); });
  document.getElementById("zoomOut").addEventListener("click", function () { zoomBy(1.16); });
  document.getElementById("zoomReset").addEventListener("click", resetView);

  var find = document.getElementById("find");
  find.addEventListener("input", function () {
    query = find.value.trim();
    var list = query ? matchList() : [];
    document.getElementById("findCount").textContent = query ? (list.length + (list.length === 1 ? " piece" : " pieces")) : "";
    render();
  });
  find.addEventListener("keydown", function (event) {
    if (event.key !== "Enter") return;
    var list = matchList();
    if (!list.length || !query) return;
    event.preventDefault();
    choose(list[0].id);
  });

  var stage = document.getElementById("stage");
  var drag = null;
  stage.addEventListener("pointerdown", function (event) {
    if (event.target.closest && (event.target.closest(".node") || event.target.closest("button"))) return;
    drag = { x: event.clientX, y: event.clientY, vx: vx, vy: vy };
    stage.classList.add("is-drag");
    stage.setPointerCapture(event.pointerId);
  });
  window.addEventListener("pointermove", function (event) {
    if (!drag) return;
    var rect = stage.getBoundingClientRect();
    vx = drag.vx - (event.clientX - drag.x) * (vw / rect.width) * PAN_SCALE;
    vy = drag.vy - (event.clientY - drag.y) * (vh / rect.height) * PAN_SCALE;
    render();
  });
  window.addEventListener("pointerup", function () {
    drag = null;
    stage.classList.remove("is-drag");
  });
  stage.addEventListener("wheel", function (event) {
    event.preventDefault();
    var factor = wheelFactor(event);
    var nextW = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, vw * factor));
    var nextH = vh * (nextW / vw);
    var rect = stage.getBoundingClientRect();
    var px = (event.clientX - rect.left) / rect.width;
    var py = (event.clientY - rect.top) / rect.height;
    vx += (vw - nextW) * px;
    vy += (vh - nextH) * py;
    vw = nextW;
    vh = nextH;
    render();
  }, { passive: false });

  document.getElementById("graph").addEventListener("click", function (event) {
    if (event.target.closest && event.target.closest(".node")) return;
    if (selected) {
      selected = null;
      render();
      paintPanel();
      return;
    }
    if (shelfFocus) focusShelf(shelfFocus);
  });

  if (document.fonts && document.fonts.ready) document.fonts.ready.then(render);
}
