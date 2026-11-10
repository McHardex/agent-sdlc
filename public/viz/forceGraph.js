/* Force graph for the operator Usage tab. Later canvases can call AgentViz.mount with their own nodes. */
(function (root) {
  var ROLES = {
    spend: "#22d3ee",
    stage: "#67e8f9",
    bottleneck: "#fbbf24",
    jev: "#a78bfa",
    error: "#f87171",
    day: "#94a3b8",
    neutral: "#7dd3fc",
  };

  function colorFor(role) {
    return ROLES[role] || ROLES.neutral;
  }

  function symbolSize(weight, maxWeight) {
    var max = maxWeight > 0 ? maxWeight : 1;
    var w = weight > 0 ? weight : 0;
    var t = Math.sqrt(w) / Math.sqrt(max);
    if (t > 1) t = 1;
    return Math.round(28 + t * 36);
  }

  function edgeWidth(weight, maxWeight) {
    var max = maxWeight > 0 ? maxWeight : 1;
    var t = weight > 0 ? weight / max : 0;
    if (t > 1) t = 1;
    return 1 + t * 5;
  }

  function anchor(id, x, y) {
    return {
      id: id,
      name: id,
      value: 0,
      hub: true,
      x: x,
      y: y,
      fixed: true,
      symbolSize: 0,
      itemStyle: { opacity: 0 },
      label: { show: false },
    };
  }

  // A flat row has no height, and ECharts then stretches circles into bars.
  // Invisible corners keep the data box the same shape as the chart.
  function aspectBox(points, width, height) {
    var minX = Infinity;
    var maxX = -Infinity;
    var minY = Infinity;
    var maxY = -Infinity;
    var i;
    for (i = 0; i < points.length; i++) {
      minX = Math.min(minX, points[i].x);
      maxX = Math.max(maxX, points[i].x);
      minY = Math.min(minY, points[i].y);
      maxY = Math.max(maxY, points[i].y);
    }
    var pad = 48;
    minX -= pad;
    maxX += pad;
    minY -= pad;
    maxY += pad;
    var bw = Math.max(1, maxX - minX);
    var bh = Math.max(1, maxY - minY);
    var target = width / Math.max(1, height);
    if (bw / bh > target) {
      var extraY = (bw / target - bh) / 2;
      minY -= extraY;
      maxY += extraY;
    } else {
      var extraX = (bh * target - bw) / 2;
      minX -= extraX;
      maxX += extraX;
    }
    return { minX: minX, maxX: maxX, minY: minY, maxY: maxY };
  }

  function buildOption(model, size, pins, view) {
    var nodes = model.nodes || [];
    var links = model.links || [];
    var width = size && size.width ? size.width : 800;
    var height = size && size.height ? size.height : 480;
    var selectedId = model.selectedId || "";
    var reduced = !!model.reducedMotion;
    var settled = !!(view && view.settled);
    var looseId = view && view.looseId;
    var pipeline = model.mode === "pipeline";
    var maxW = 0;
    var maxL = 0;
    var i;
    for (i = 0; i < nodes.length; i++) if ((nodes[i].weight || 0) > maxW) maxW = nodes[i].weight;
    for (i = 0; i < links.length; i++) if ((links[i].weight || 0) > maxL) maxL = links[i].weight;

    var data = [];
    for (i = 0; i < nodes.length; i++) {
      var node = nodes[i];
      var pin = pins && pins[node.id];
      var x;
      var y;
      var fixed = false;
      if (pipeline) {
        var gap = nodes.length <= 1 ? 0 : (width - 160) / (nodes.length - 1);
        x = pin ? pin.x : 80 + i * gap;
        y = pin ? pin.y : height / 2;
        fixed = true;
      } else if (pin && node.id !== looseId) {
        x = pin.x;
        y = pin.y;
        fixed = true;
      } else {
        var angle = nodes.length ? (i / nodes.length) * Math.PI * 2 : 0;
        var radius = Math.min(width, height) * 0.28;
        x = width / 2 + Math.cos(angle) * radius;
        y = height / 2 + Math.sin(angle) * radius;
      }
      var color = colorFor(node.role);
      var selected = node.id === selectedId;
      var label = node.label || "";
      var detail = node.valueText ? label + "\n" + node.valueText : label;
      if (!pipeline && node.valueText) label = detail;
      data.push({
        id: node.id,
        name: node.id,
        value: node.weight || 0,
        labelText: label,
        tooltipText: detail,
        hub: !!node.hub,
        x: x,
        y: y,
        fixed: fixed,
        symbolSize: Math.max(28, symbolSize(node.weight || 0, maxW)),
        itemStyle: {
          color: color,
          borderColor: selected ? "#e7eef8" : "rgba(2, 6, 23, 0.7)",
          borderWidth: selected ? 3 : 1,
          shadowBlur: selected ? 28 : 18,
          shadowColor: color,
          opacity: node.weight > 0 || node.hub || pipeline ? 1 : 0.5,
        },
        label: pipeline ? { position: i % 2 === 0 ? "bottom" : "top" } : undefined,
      });
    }
    if (pipeline && nodes.length) {
      var box = aspectBox(data, width, height);
      data.push(anchor("__anchor_nw", box.minX, box.minY));
      data.push(anchor("__anchor_se", box.maxX, box.maxY));
    }

    var graphLinks = [];
    for (i = 0; i < links.length; i++) {
      var link = links[i];
      graphLinks.push({
        source: link.source,
        target: link.target,
        value: link.weight || 0,
        lineStyle: {
          width: edgeWidth(link.weight || 0, maxL),
          curveness: 0.28,
          opacity: 0.72,
        },
      });
    }

    var useForce = !pipeline && data.some(function (d) { return !d.fixed; });
    var series = {
      id: "usage",
      type: "graph",
      name: "Usage",
      left: 48,
      right: 88,
      top: 28,
      bottom: 64,
      layout: useForce ? "force" : "none",
      roam: "move",
      draggable: true,
      cursor: "pointer",
      scaleLimit: { min: 0.45, max: 2.6 },
      zoom: view && view.zoom ? view.zoom : 1,
      selectedMode: "single",
      label: {
        show: true,
        position: "bottom",
        distance: 6,
        color: "#e7eef8",
        fontFamily: "IBM Plex Mono, ui-monospace, monospace",
        fontSize: 11,
        lineHeight: 14,
        backgroundColor: "rgba(2, 6, 23, 0.88)",
        padding: [3, 5],
        borderRadius: 4,
        formatter: function (p) { return (p.data && p.data.labelText) || ""; },
      },
      labelLayout: { hideOverlap: !pipeline },
      lineStyle: { color: "source", curveness: 0.28, opacity: 0.72 },
      emphasis: {
        focus: "adjacency",
        scale: 1.05,
        itemStyle: { shadowBlur: 28 },
        lineStyle: { width: 3, opacity: 1 },
      },
      select: {
        itemStyle: { borderColor: "#e7eef8", borderWidth: 3, shadowBlur: 28 },
      },
      force: {
        repulsion: 280,
        edgeLength: [80, 160],
        gravity: 0.08,
        friction: 0.6,
        layoutAnimation: !reduced && useForce && !settled,
      },
      data: data,
      links: graphLinks,
    };
    if (view && view.center) series.center = view.center;

    var option = {
      backgroundColor: "transparent",
      animationDuration: reduced ? 0 : 900,
      animationDurationUpdate: reduced ? 0 : 200,
      animationEasing: "cubicOut",
      tooltip: {
        backgroundColor: "#0b1220",
        borderColor: "rgba(148, 163, 184, 0.4)",
        textStyle: { color: "#e7eef8", fontFamily: "Outfit, sans-serif", fontSize: 13 },
        formatter: function (p) {
          if (!p || p.dataType === "edge" || !p.data) return "";
          return String((p.data && (p.data.tooltipText || p.data.labelText)) || "").split("\n").join("<br>");
        },
      },
      series: data.length ? [series] : [],
    };
    if (!data.length) {
      option.graphic = [{
        type: "text",
        left: "center",
        top: "middle",
        style: {
          text: model.emptyText || "Nothing measured on this face yet.",
          fill: "#b7c3d4",
          font: "15px Outfit, sans-serif",
        },
      }];
    }
    return option;
  }

  var states = typeof WeakMap !== "undefined" ? new WeakMap() : null;

  function motionOff() {
    return !!(root.matchMedia && root.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }

  function readView(chart) {
    var model = chart.getModel && chart.getModel();
    var series = model && model.getSeriesByIndex(0);
    var coord = series && series.coordinateSystem;
    if (!coord || !coord.getZoom) return { zoom: 1, center: null };
    return { zoom: coord.getZoom() || 1, center: coord.getCenter() };
  }

  function snapshot(chart, state) {
    var model = chart.getModel();
    var series = model && model.getSeriesByIndex(0);
    if (!series || !series.getData) return false;
    var data = series.getData();
    var count = data.count();
    if (!count) return false;
    var next = {};
    var minX = Infinity;
    var maxX = -Infinity;
    var minY = Infinity;
    var maxY = -Infinity;
    for (var i = 0; i < count; i++) {
      var layout = data.getItemLayout(i);
      if (!layout || !isFinite(layout[0]) || !isFinite(layout[1])) return false;
      var raw = data.getRawDataItem(i);
      var id = raw && raw.id ? raw.id : data.getId(i);
      var point = state.userPinned[id] && state.pins[id] ? state.pins[id] : { x: layout[0], y: layout[1] };
      next[id] = point;
      if (point.x < minX) minX = point.x;
      if (point.x > maxX) maxX = point.x;
      if (point.y < minY) minY = point.y;
      if (point.y > maxY) maxY = point.y;
    }
    if (count > 1 && maxX - minX < 1 && maxY - minY < 1) return false;
    state.pins = next;
    return true;
  }

  function render(el, state) {
    var model = state.model;
    var key = (model.mode || "force") + "|" + (model.nodes || []).map(function (n) { return n.id; }).join("|");
    var fresh = key !== state.layoutKey;
    if (fresh) {
      state.layoutKey = key;
      state.pins = {};
      state.userPinned = {};
      state.looseId = "";
      state.settled = model.mode === "pipeline";
    }
    var view = fresh ? { zoom: 1, center: null } : readView(state.chart);
    state.chart.resize();
    var option = buildOption(
      model,
      { width: el.clientWidth || 800, height: el.clientHeight || 480 },
      state.pins,
      {
        settled: state.settled || model.mode === "pipeline",
        looseId: state.looseId,
        zoom: view.zoom,
        center: fresh ? null : view.center,
      },
    );
    state.freezeLock = true;
    state.chart.setOption(option, true);
    state.freezeLock = false;
    if (model.mode === "pipeline") state.settled = true;
    if (!model.selectedId) return;
    var series = state.chart.getModel().getSeriesByIndex(0);
    if (!series || !series.getData) return;
    var idx = series.getData().indexOfName(model.selectedId);
    if (idx >= 0) state.chart.dispatchAction({ type: "select", seriesIndex: 0, dataIndex: idx });
  }

  function ensure(el) {
    var state = states.get(el);
    if (state) return state;
    var chart = root.echarts.init(el, null, { renderer: "canvas" });
    state = {
      chart: chart,
      pins: {},
      userPinned: {},
      layoutKey: "",
      settled: false,
      looseId: "",
      handlers: null,
      model: null,
      freezeLock: false,
      drag: null,
    };
    states.set(el, state);
    chart.on("click", function (params) {
      if (!params || params.dataType !== "node" || !params.data || params.data.hub) return;
      if (state.handlers && state.handlers.onSelect) state.handlers.onSelect(params.data.id);
    });
    chart.on("dblclick", function (params) {
      if (!params || params.dataType !== "node" || !params.data) return;
      var id = params.data.id;
      delete state.userPinned[id];
      delete state.pins[id];
      if (!state.model || state.model.mode === "pipeline") {
        render(el, state);
        return;
      }
      state.looseId = id;
      state.settled = false;
      render(el, state);
    });
    chart.on("mousedown", function (params) {
      if (!params || params.dataType !== "node" || !params.data || !params.event) return;
      var ev = params.event.event || params.event;
      state.drag = { id: params.data.id, x: ev.offsetX, y: ev.offsetY };
    });
    chart.on("mouseup", function (params) {
      var drag = state.drag;
      state.drag = null;
      if (!drag || !params || params.dataType !== "node" || !params.data || !params.event) return;
      var ev = params.event.event || params.event;
      var dx = ev.offsetX - drag.x;
      var dy = ev.offsetY - drag.y;
      if (dx * dx + dy * dy < 16) return;
      var series = chart.getModel().getSeriesByIndex(0);
      if (!series) return;
      var data = series.getData();
      var idx = typeof params.dataIndex === "number" ? params.dataIndex : data.indexOfName(drag.id);
      var layout = data.getItemLayout(idx);
      if (!layout || !isFinite(layout[0]) || !isFinite(layout[1])) return;
      state.pins[drag.id] = { x: layout[0], y: layout[1] };
      state.userPinned[drag.id] = true;
      state.looseId = "";
    });
    chart.on("finished", function () {
      if (state.freezeLock || state.settled || !state.model || state.model.mode === "pipeline") return;
      if (!snapshot(chart, state)) return;
      state.settled = true;
      state.looseId = "";
      render(el, state);
    });
    return state;
  }

  function mount(el, model, handlers) {
    if (!root.echarts) {
      el.textContent = "The chart library did not load.";
      return;
    }
    var state = ensure(el);
    state.handlers = handlers || null;
    state.model = {
      mode: model.mode || "force",
      nodes: model.nodes || [],
      links: model.links || [],
      emptyText: model.emptyText,
      selectedId: model.selectedId || "",
      reducedMotion: !!(model.reducedMotion || motionOff()),
    };
    render(el, state);
  }

  function select(el, id) {
    var state = states.get(el);
    if (!state || !state.model) return;
    state.model.selectedId = id || "";
    render(el, state);
  }

  function zoom(el, factor) {
    var state = states.get(el);
    if (!state) return;
    var view = readView(state.chart);
    var next = Math.max(0.45, Math.min(2.6, (view.zoom || 1) * factor));
    state.chart.setOption({ series: [{ zoom: next, center: view.center }] });
  }

  function reset(el) {
    var state = states.get(el);
    if (!state) return;
    state.chart.setOption({ series: [{ zoom: 1, center: ["50%", "50%"] }] });
  }

  function resize(el) {
    var state = states.get(el);
    if (state) state.chart.resize();
  }

  root.AgentViz = {
    buildOption: buildOption,
    symbolSize: symbolSize,
    mount: mount,
    select: select,
    zoom: zoom,
    reset: reset,
    resize: resize,
  };
})(typeof window !== "undefined" ? window : globalThis);
