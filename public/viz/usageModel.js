/* Turns a usage report into the rows and graph the operator desk draws. */
(function (root) {
  function empty(text, selectedId) {
    return {
      rows: [],
      picks: {},
      mix: [],
      cube: null,
      graph: {
        mode: "force",
        nodes: [],
        links: [],
        emptyText: text || "Nothing measured on this face yet.",
        selectedId: selectedId || "",
      },
    };
  }

  function rowMatches(face, fact, rowKey) {
    if (face === "ticket") {
      if (rowKey === "__untagged__") return !fact.ticketId && fact.kind === "coder_run";
      return fact.ticketId === rowKey;
    }
    if (face === "stage") return fact.stage === rowKey;
    if (rowKey === "Judge") return fact.kind.indexOf("judge") === 0;
    return fact.kind.indexOf("coder") === 0;
  }

  function factsFor(data, face, day, rowKey) {
    return (data.facts || []).filter(function (fact) {
      if (day && (!fact.at || fact.at.slice(0, 10) !== day)) return false;
      return rowMatches(face, fact, rowKey);
    });
  }

  function buildCube(data, face, format) {
    var days = (data.trend || []).map(function (d) { return d.day; });
    var rows = [];
    if (face === "ticket") {
      (data.byTicket || []).forEach(function (ticket) {
        rows.push({
          key: ticket.ticketId,
          label: format.shortId(ticket.ticketId),
          total: ticket.usd,
        });
      });
      (data.facts || []).forEach(function (fact) {
        if (!fact.ticketId || rows.some(function (row) { return row.key === fact.ticketId; })) return;
        rows.push({ key: fact.ticketId, label: format.shortId(fact.ticketId), total: 0 });
      });
      if ((data.facts || []).some(function (fact) { return fact.kind === "coder_run" && !fact.ticketId && fact.usd; })) {
        rows.push({ key: "__untagged__", label: "Untagged", total: 0 });
      }
    }
    var bars = [];
    var untimed = false;
    rows.forEach(function (row, yi) {
      var placed = 0;
      days.forEach(function (day, xi) {
        var matched = factsFor(data, face, day, row.key);
        var value = matched.reduce(function (sum, fact) { return sum + (fact.usd || 0); }, 0);
        if (value > 0) {
          bars.push({ value: [xi, yi, value], day: day, rowKey: row.key });
          placed += value;
        }
      });
      if (face === "ticket" && placed === 0 && row.total > 0) {
        untimed = true;
        bars.push({
          value: [days.length, yi, row.total],
          day: "",
          rowKey: row.key,
          untimed: true,
        });
      }
    });
    return { days: untimed ? days.concat(["recorded"]) : days, rows: rows, bars: bars };
  }

  function addPick(built, id, pick) {
    built.picks[id] = pick;
  }

  function ticketModel(data, format, selectedId) {
    var cube = buildCube(data, "ticket", format);
    if (!cube.rows.length) return empty("Nothing measured on this face yet.", selectedId);
    var built = empty("", selectedId);
    built.cube = cube;
    var dayWeight = {};
    cube.bars.forEach(function (bar) {
      if (!bar.day) return;
      dayWeight[bar.day] = (dayWeight[bar.day] || 0) + bar.value[2];
    });
    cube.days.forEach(function (day) {
      if (day === "recorded") {
        var recordedId = "day:recorded";
        var recordedWeight = cube.bars.reduce(function (sum, bar) {
          return bar.untimed ? sum + bar.value[2] : sum;
        }, 0);
        built.graph.nodes.push({
          id: recordedId,
          label: "Recorded",
          valueText: format.usd(recordedWeight),
          weight: recordedWeight,
          role: "day",
        });
        addPick(built, recordedId, { id: recordedId, day: "", rowKey: "", scope: "recorded", untimed: false });
        return;
      }
      var id = "day:" + day;
      var weight = dayWeight[day] || 0;
      if (!weight) return;
      built.graph.nodes.push({
        id: id,
        label: day.slice(5),
        valueText: format.usd(weight),
        weight: weight,
        role: "day",
      });
      addPick(built, id, { id: id, day: day, rowKey: "", scope: "day", untimed: false });
    });
    cube.rows.forEach(function (row) {
      var id = "ticket:" + row.key;
      var untimed = cube.bars.some(function (bar) { return bar.untimed && bar.rowKey === row.key; });
      var item = {
        id: id,
        label: row.label,
        valueText: format.usd(row.total),
        weight: row.total,
        role: "spend",
        pick: { id: id, day: "", rowKey: row.key, scope: "", untimed: untimed },
      };
      built.rows.push(item);
      built.graph.nodes.push({
        id: id,
        label: row.label,
        valueText: format.usd(row.total),
        weight: row.total,
        role: "spend",
      });
      addPick(built, id, item.pick);
    });
    cube.bars.forEach(function (bar) {
      var source = bar.untimed || !bar.day ? "day:recorded" : "day:" + bar.day;
      built.graph.links.push({
        source: source,
        target: "ticket:" + bar.rowKey,
        weight: bar.value[2],
      });
    });
    built.graph.mode = "force";
    built.graph.selectedId = selectedId || "";
    built.graph.emptyText = "";
    return built;
  }

  function toolModel(data, format, selectedId) {
    var tools = data.tools || [];
    var alive = tools.some(function (tool) { return tool.calls || tool.costUsd || tool.errors; });
    if (!alive) return empty("Nothing measured on this face yet.", selectedId);
    var built = empty("", selectedId);
    var hub = "hub:tools";
    built.graph.nodes.push({ id: hub, label: "This window", valueText: "", weight: 1, role: "neutral", hub: true });
    tools.forEach(function (tool) {
      var judge = tool.name === "Judge";
      var id = "tool:" + tool.name;
      var calls = tool.calls || 0;
      var text = judge
        ? calls + (calls === 1 ? " call" : " calls")
        : format.usd(tool.costUsd || 0) + " · " + calls + (calls === 1 ? " run" : " runs");
      if (tool.errors) text += " · " + tool.errors + (tool.errors === 1 ? " error" : " errors");
      var weight = judge ? calls : (tool.costUsd || 0);
      var item = {
        id: id,
        label: tool.name,
        valueText: text,
        weight: weight,
        pick: { id: id, day: "", rowKey: tool.name, scope: "", untimed: false },
      };
      built.rows.push(item);
      built.graph.nodes.push({
        id: id,
        label: tool.name,
        valueText: text,
        weight: weight,
        role: tool.errors ? "error" : "spend",
      });
      addPick(built, id, item.pick);
      built.graph.links.push({ source: hub, target: id, weight: weight || calls || 1 });
    });
    built.graph.selectedId = selectedId || "";
    return built;
  }

  function stageModel(data, format, selectedId) {
    var stages = data.stages || [];
    var alive = stages.some(function (stage) { return stage.entered || stage.waitMs || stage.failures; });
    if (!alive) return empty("Nothing measured on this face yet.", selectedId);
    var built = empty("", selectedId);
    var bottleneck = data.bottleneck && data.bottleneck.stage;
    stages.forEach(function (stage, index) {
      var id = "stage:" + stage.stage;
      var name = format.stageLabel(stage.stage);
      var bits = [format.dur(stage.waitMs)];
      if (stage.entered) bits.push(stage.entered + (stage.entered === 1 ? " ticket" : " tickets"));
      if (stage.failures) bits.push(stage.failures + " failed");
      var item = {
        id: id,
        label: name,
        valueText: bits.join(" · "),
        weight: stage.waitMs || 0,
        pick: { id: id, day: "", rowKey: stage.stage, scope: "", untimed: false },
      };
      built.rows.push(item);
      built.graph.nodes.push({
        id: id,
        label: name,
        valueText: bits.join(" · "),
        weight: stage.waitMs || 0,
        role: stage.stage === bottleneck ? "bottleneck" : "stage",
      });
      addPick(built, id, item.pick);
      if (index > 0) {
        var prev = stages[index - 1];
        built.graph.links.push({
          source: "stage:" + prev.stage,
          target: id,
          weight: prev.entered || 0,
        });
      }
    });
    built.graph.mode = "pipeline";
    built.graph.selectedId = selectedId || "";
    return built;
  }

  function mixModel(data, face, format, selectedId) {
    var spec = mixRows(data, face, format);
    if (!spec.rows.length) return empty("Nothing measured on this face yet.", selectedId);
    var built = empty("", selectedId);
    built.mix = spec.rows;
    var hubRole = face === "route" ? "jev" : "neutral";
    var hubLabel = face === "route" ? "Jev" : face === "model" ? "Models" : "Outcomes";
    var hub = "hub:" + face;
    built.graph.nodes.push({ id: hub, label: hubLabel, valueText: "", weight: 1, role: hubRole, hub: true });
    spec.rows.forEach(function (row) {
      var id = "mix:" + row.key;
      var text = spec.xName === "USD" ? format.usd(row.value) : String(row.value);
      var item = {
        id: id,
        label: row.label,
        valueText: text,
        weight: row.value || 0,
        pick: { id: id, day: "", rowKey: row.key, scope: "", untimed: false },
      };
      built.rows.push(item);
      built.graph.nodes.push({
        id: id,
        label: row.label,
        valueText: text,
        weight: row.value || 0,
        role: face === "route" ? "jev" : "spend",
      });
      addPick(built, id, item.pick);
      built.graph.links.push({ source: hub, target: id, weight: row.value || 0 });
    });
    built.graph.selectedId = selectedId || "";
    return built;
  }

  function mixRows(data, face, format) {
    if (face === "model") {
      var hasUsd = (data.modelMix || []).some(function (row) { return row.usd > 0; });
      return {
        xName: hasUsd ? "USD" : "Picks",
        rows: (data.modelMix || []).map(function (row) {
          return {
            key: row.modelId,
            label: row.modelId,
            value: hasUsd ? row.usd : row.calls,
            by: "model",
            note: row.calls + (row.calls === 1 ? " pick" : " picks") + " · " + format.usd(row.usd),
          };
        }),
      };
    }
    if (face === "route") {
      var routed = data.routing || [];
      if (routed.length) {
        return {
          xName: "Picks",
          rows: routed.map(function (row) {
            return {
              key: row.modelId + "\n" + row.reason,
              label: row.modelId,
              value: row.count,
              by: "model",
              modelId: row.modelId,
              reason: row.reason,
              note: row.count + (row.count === 1 ? " pick" : " picks") + " · " + format.reasonLabel(row.reason) + (row.band ? " · " + row.band : ""),
            };
          }),
        };
      }
      return {
        xName: "Starts",
        rows: (data.byReason || []).map(function (row) {
          return {
            key: row.reason,
            label: format.reasonLabel(row.reason),
            value: row.count,
            by: "reason",
            note: row.count + (row.count === 1 ? " start" : " starts"),
          };
        }),
      };
    }
    var outcomes = data.outcomes || {};
    var waste = data.waste || {};
    return {
      xName: "Count",
      rows: [
        { key: "started", label: "Started", value: outcomes.ticketsStarted || 0, by: "outcome", note: "Tickets that entered coding or a seat." },
        { key: "finished", label: "Finished", value: outcomes.ticketsFinished || 0, by: "outcome", note: "Tickets that opened or closed a pull request." },
        { key: "needs_you", label: "Stopped for you", value: outcomes.needsYouStops || 0, by: "outcome", note: "Times a ticket paused because it needed you." },
        { key: "extra", label: "Extra agents", value: waste.extraAgents || 0, by: "outcome", note: "Agents beyond the first one on a ticket." },
        { key: "no_pr", label: "No pull request", value: waste.ticketsWithoutPr || 0, by: "outcome", note: "Tickets that started an agent and have not opened a pull request." },
      ],
    };
  }

  function build(data, face, format, selectedId) {
    if (!data) return empty("Nothing measured on this face yet.", selectedId);
    if (face === "ticket") return ticketModel(data, format, selectedId);
    if (face === "tool") return toolModel(data, format, selectedId);
    if (face === "stage") return stageModel(data, format, selectedId);
    return mixModel(data, face, format, selectedId);
  }

  root.AgentUsage = { build: build, mixRows: mixRows };
})(typeof window !== "undefined" ? window : globalThis);
