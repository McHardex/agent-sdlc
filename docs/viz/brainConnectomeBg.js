/* Procedural brain connectome for architecture shelf stage — decorative only */

function brainZone(x, y) {
  function ell(cx, cy, rx, ry) {
    var dx = (x - cx) / rx;
    var dy = (y - cy) / ry;
    return dx * dx + dy * dy <= 1;
  }
  if (ell(0.355, 0.4, 0.19, 0.25)) return 1;
  if (ell(0.645, 0.4, 0.19, 0.25)) return 1;
  if (ell(0.5, 0.54, 0.09, 0.14)) return 2;
  if (ell(0.5, 0.7, 0.08, 0.06)) return 3;
  return 0;
}

function buildBrainConnectome() {
  var nodes = [];
  var tries = 0;
  while (nodes.length < 78 && tries < 4000) {
    tries++;
    var x = 0.16 + Math.random() * 0.68;
    var y = 0.2 + Math.random() * 0.55;
    if (!brainZone(x, y)) continue;
    nodes.push({
      x: x,
      y: y,
      z: Math.random(),
      seed: Math.random() * Math.PI * 2,
      zone: brainZone(x, y)
    });
  }

  var fibers = [];
  for (var i = 0; i < nodes.length; i++) {
    var near = [];
    for (var j = 0; j < nodes.length; j++) {
      if (i >= j) continue;
      var dx = nodes[i].x - nodes[j].x;
      var dy = nodes[i].y - nodes[j].y;
      var d = Math.sqrt(dx * dx + dy * dy);
      if (d < 0.2) near.push({ j: j, d: d });
    }
    near.sort(function (a, b) { return a.d - b.d; });
    for (var k = 0; k < Math.min(2, near.length); k++) {
      var j = near[k].j;
      var heat = (nodes[i].y + nodes[j].y) * 0.5;
      fibers.push({ a: i, b: j, heat: heat, wobble: Math.random() * Math.PI * 2 });
    }
  }

  var pulses = [];
  for (var p = 0; p < 22; p++) {
    pulses.push({
      fi: Math.floor(Math.random() * fibers.length),
      t: Math.random(),
      speed: 0.04 + Math.random() * 0.09,
      warm: Math.random() > 0.55
    });
  }

  return { nodes: nodes, fibers: fibers, pulses: pulses };
}

function quadPoint(ax, ay, cpx, cpy, bx, by, t) {
  var u = 1 - t;
  return {
    x: u * u * ax + 2 * u * t * cpx + t * t * bx,
    y: u * u * ay + 2 * u * t * cpy + t * t * by
  };
}

function createBrainConnectome(canvas) {
  var ctx = canvas.getContext("2d");
  var dpr = Math.min(2, window.devicePixelRatio || 1);
  var w = 1, h = 1;
  var graph = buildBrainConnectome();
  var t0 = performance.now();

  function resize(width, height) {
    w = Math.max(1, width);
    h = Math.max(1, height);
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    canvas.style.width = w + "px";
    canvas.style.height = h + "px";
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function nodePos(n, time, swayX, swayY) {
    var breathe = Math.sin(time * 0.55 + n.seed) * 1.2;
    return {
      x: (n.x * w + swayX + breathe * (n.z - 0.5)) ,
      y: (n.y * h + swayY + Math.cos(time * 0.45 + n.seed) * 0.8)
    };
  }

  function draw(smooth, now, dt) {
    var time = (now - t0) * 0.001;
    if (!dt || dt < 0) dt = 0.016;
    var swayX = (smooth.x - 0.5) * 14;
    var swayY = (smooth.y - 0.5) * 10;
    var nodes = graph.nodes;
    var fibers = graph.fibers;

    ctx.clearRect(0, 0, w, h);

    var vig = ctx.createRadialGradient(w * 0.5, h * 0.45, h * 0.12, w * 0.5, h * 0.45, h * 0.72);
    vig.addColorStop(0, "rgba(3, 8, 18, 0)");
    vig.addColorStop(0.55, "rgba(3, 8, 18, 0.08)");
    vig.addColorStop(1, "rgba(2, 6, 14, 0.42)");
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, w, h);

    var pos = nodes.map(function (n) { return nodePos(n, time, swayX, swayY); });

    for (var f = 0; f < fibers.length; f++) {
      var fiber = fibers[f];
      var a = pos[fiber.a];
      var b = pos[fiber.b];
      var dx = b.x - a.x;
      var dy = b.y - a.y;
      var wob = Math.sin(time * 0.7 + fiber.wobble) * 6;
      var cpx = (a.x + b.x) / 2 + dy * 0.12 + wob;
      var cpy = (a.y + b.y) / 2 - dx * 0.1;
      var warm = fiber.heat > 0.48;
      var col = warm ? "251, 146, 60" : "34, 211, 238";
      var alpha = warm ? 0.1 : 0.14;

      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.lineCap = "round";
      ctx.strokeStyle = "rgba(" + col + ", " + (alpha * 0.55) + ")";
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.quadraticCurveTo(cpx, cpy, b.x, b.y);
      ctx.stroke();

      ctx.strokeStyle = "rgba(" + col + ", " + alpha + ")";
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.quadraticCurveTo(cpx, cpy, b.x, b.y);
      ctx.stroke();
      ctx.restore();

      fiber._cpx = cpx;
      fiber._cpy = cpy;
      fiber._ax = a.x;
      fiber._ay = a.y;
      fiber._bx = b.x;
      fiber._by = b.y;
    }

    for (var i = 0; i < graph.pulses.length; i++) {
      var pulse = graph.pulses[i];
      pulse.t += pulse.speed * dt;
      if (pulse.t > 1) {
        pulse.t = 0;
        pulse.fi = Math.floor(Math.random() * fibers.length);
        pulse.warm = Math.random() > 0.5;
      }
      var fib = fibers[pulse.fi];
      if (!fib || fib._ax == null) continue;
      var pt = quadPoint(fib._ax, fib._ay, fib._cpx, fib._cpy, fib._bx, fib._by, pulse.t);
      var rgb = pulse.warm || fib.heat > 0.5 ? "255, 200, 120" : "180, 240, 255";
      var rad = 5 + Math.sin(time * 3 + i) * 1.5;
      var g = ctx.createRadialGradient(pt.x, pt.y, 0, pt.x, pt.y, rad * 2.2);
      g.addColorStop(0, "rgba(" + rgb + ", 0.85)");
      g.addColorStop(0.35, "rgba(" + rgb + ", 0.25)");
      g.addColorStop(1, "rgba(" + rgb + ", 0)");
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, rad * 2.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    for (var n = 0; n < pos.length; n++) {
      var flicker = Math.sin(time * 1.8 + nodes[n].seed * 3);
      if (flicker < 0.82) continue;
      var p = pos[n];
      var node = nodes[n];
      var g2 = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, 4 + node.z * 3);
      g2.addColorStop(0, "rgba(200, 230, 255, " + (0.08 + node.z * 0.14) + ")");
      g2.addColorStop(1, "rgba(200, 230, 255, 0)");
      ctx.fillStyle = g2;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 4 + node.z * 3, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  return { resize: resize, draw: draw };
}
