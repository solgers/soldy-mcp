(function buildComposition(data) {
  var s = data.scene,
    folder = data.dir,
    nodes = {},
    report = [],
    active = false,
    original = new File(data.original);
  function color(hex) {
    return [
      parseInt(hex.substr(0, 2), 16) / 255,
      parseInt(hex.substr(2, 2), 16) / 255,
      parseInt(hex.substr(4, 2), 16) / 255,
    ];
  }
  function shape(points, closed) {
    var a = new Shape(),
      t = [],
      i;
    for (i = 0; i < points.length; i++) t.push([0, 0]);
    a.vertices = points;
    a.inTangents = t;
    a.outTangents = t;
    a.closed = closed;
    return a;
  }
  function track(prop, values, linear, scale) {
    var i, t, v, ease, arr;
    if (!values) return;
    for (i = 0; i < values.length; i++) {
      t = values[i][0];
      v = values[i][1];
      prop.setValueAtTime(t, scale ? [v, v, 100] : v);
      if (!linear && values.length > 1) {
        ease = new KeyframeEase(0, 46);
        arr = scale ? [ease, ease, ease] : [ease];
        prop.setTemporalEaseAtKey(i + 1, arr, arr);
      }
    }
  }
  function add(c, a) {
    var g = a.geometry,
      l,
      k = a.keys || {},
      t,
      style,
      h,
      v,
      control,
      ratio,
      size,
      offset;
    if (g.type === "group") {
      l = c.layers.addNull();
      l.enabled = false;
    } else if (g.type === "text") {
      l = c.layers.addText(g.value);
      t = l.property("ADBE Text Properties").property("ADBE Text Document");
      style = t.value;
      style.font = g.font;
      style.fontSize = g.size;
      style.applyFill = true;
      style.fillColor = color(a.fill || "FFFFFF");
      style.applyStroke = false;
      style.justification = ParagraphJustification.LEFT_JUSTIFY;
      t.setValue(style);
      if (g.changes) {
        t.setValueAtTime(0, style);
        for (h = 0; h < g.changes.length; h++) {
          style.text = g.changes[h][1];
          t.setValueAtTime(g.changes[h][0], style);
        }
      }
      t = l.sourceRectAtTime(0, false);
      report.push(a.name + "=" + Math.round(t.width));
    } else {
      l = c.layers.addShape();
      v = l.property("ADBE Root Vectors Group");
      if (g.type === "rect") {
        t = v.addProperty("ADBE Vector Shape - Rect");
        t.property("ADBE Vector Rect Size").setValue(g.size);
        t.property("ADBE Vector Rect Roundness").setValue(g.radius || 0);
        if (g.widthFromPercent) {
          // Layer Control tracks reordering and renames. No client text enters expression code.
          control = l
            .property("ADBE Effect Parade")
            .addProperty("ADBE Layer Control");
          control.name = "Metric";
          control.property(1).setValue(nodes["_" + g.widthFromPercent].index);
          ratio =
            'var n=parseFloat(effect("Metric")(1).text.sourceText.toString()); var ratio=isNaN(n)?0:clamp(n/100,0,1); ';
          size = t.property("ADBE Vector Rect Size");
          offset = t.property("ADBE Vector Rect Position");
          size.expression = ratio + "[value[0]*ratio,value[1]]";
          offset.expression = ratio + "[" + g.size[0] + "*ratio/2,0]";
          if (size.expressionError || offset.expressionError)
            throw Error("Metric binding failed");
        }
      } else if (g.type === "ellipse") {
        t = v.addProperty("ADBE Vector Shape - Ellipse");
        t.property("ADBE Vector Ellipse Size").setValue(g.size);
      } else {
        t = v.addProperty("ADBE Vector Shape - Group");
        t.property("ADBE Vector Shape").setValue(shape(g.points, g.closed));
      }
      if (a.fill)
        v.addProperty("ADBE Vector Graphic - Fill")
          .property("ADBE Vector Fill Color")
          .setValue(color(a.fill));
      if (a.stroke) {
        t = v.addProperty("ADBE Vector Graphic - Stroke");
        t.property("ADBE Vector Stroke Color").setValue(color(a.stroke));
        t.property("ADBE Vector Stroke Width").setValue(a.weight || 2);
        t.property("ADBE Vector Stroke Line Cap").setValue(2);
        t.property("ADBE Vector Stroke Line Join").setValue(2);
      }
      if (k.reveal) {
        t = v.addProperty("ADBE Vector Filter - Trim");
        track(t.property("ADBE Vector Trim End"), k.reveal, a.linear, false);
      }
    }
    l.name = a.name;
    if (a.mask)
      l.property("ADBE Mask Parade")
        .addProperty("ADBE Mask Atom")
        .property("ADBE Mask Shape")
        .setValue(shape(a.mask, true));
    if (a.parent) l.setParentWithJump(nodes["_" + a.parent]);
    var tr = l.property("ADBE Transform Group"),
      pos = tr.property("ADBE Position");
    tr.property("ADBE Anchor Point").setValue(a.pivot || [0, 0]);
    pos.setValue(a.position);
    if (k.x || k.y) {
      pos.dimensionsSeparated = true;
      track(pos.getSeparationFollower(0), k.x, a.linear, false);
      track(pos.getSeparationFollower(1), k.y, a.linear, false);
    }
    track(tr.property("ADBE Rotate Z"), k.rotate, a.linear, false);
    track(tr.property("ADBE Scale"), k.scale, a.linear, true);
    track(tr.property("ADBE Opacity"), k.alpha, a.linear, false);
    nodes["_" + a.name] = l;
  }
  function finish(message) {
    var log = new File(folder + "/status.txt");
    log.encoding = "UTF-8";
    log.open("w");
    log.write(message);
    log.close();
    return message;
  }
  function restore() {
    if (active) {
      if (
        app.project &&
        app.project.file &&
        app.project.file.fsName !== dest.fsName
      )
        throw Error("Project changed");
      if (app.project) app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES);
      app.open(original);
      if (!app.project.file || app.project.file.fsName !== original.fsName)
        throw Error("Verify original");
    }
  }
  var current = app.project,
    items,
    c,
    i,
    j,
    found,
    it;
  if (
    !current ||
    !current.file ||
    current.file.fsName !== original.fsName ||
    current.dirty !== false ||
    current.renderQueue.rendering
  )
    return finish("STOP: unexpected or modified project");
  app.beginSuppressDialogs();
  var answer = "";
  var dest = new File(folder + "/edit.aep");
  try {
    if (dest.exists) throw Error("Output exists");
    if (!current.close(CloseOptions.DO_NOT_SAVE_CHANGES))
      throw Error("Could not release clean project");
    active = true;
    app.newProject();
    items = app.project.items;
    c = items.addComp(s.title, s.width, s.height, 1, s.duration, s.fps);
    c.bgColor = color(s.background);
    for (i = 0; i < s.layers.length; i++) {
      try {
        add(c, s.layers[i]);
      } catch (ex) {
        throw Error(s.layers[i].name + " L" + ex.line + " " + ex.toString());
      }
    }
    app.project.save(dest);
    if (
      !app.project.file ||
      app.project.file.fsName !== dest.fsName ||
      app.project.dirty
    )
      throw Error("Save failed");
    app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES);
    app.open(dest);
    found = null;
    for (j = 1; j <= app.project.numItems; j++) {
      it = app.project.item(j);
      if (it instanceof CompItem && it.name === s.title) found = it;
    }
    if (!found || found.numLayers !== s.layers.length)
      throw Error("Reopen mismatch");
    answer =
      "OK AE " +
      app.version +
      " layers " +
      found.numLayers +
      " reopened. " +
      report.join(", ");
  } catch (err) {
    answer = "ERROR " + err.line + " " + err.toString();
  } finally {
    try {
      restore();
    } catch (e) {
      answer = "RESTORE ERROR " + e.toString() + " " + answer;
    }
    app.endSuppressDialogs(false);
  }
  return finish(answer);
})(SOLDY_SCENE);
