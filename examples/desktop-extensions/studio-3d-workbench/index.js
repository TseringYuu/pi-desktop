export const meta = {
  name: "3D Modeling Workbench",
  version: "1.0.0",
  description:
    "Interactive parametric 3D CAD viewport mounted in the center panel with Pi chat docked on the right.",
};

function normalize(v) {
  const len = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / len, v[1] / len, v[2] / len];
}

function sub(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function cross(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function buildTorusKnotMesh(uSegs, vSegs, twistP, tubeRadius) {
  const p = Math.max(2, Math.round(twistP));
  const q = p === 2 ? 3 : p + 1;
  const R = 1.06;
  const r = tubeRadius;
  const verts = [];
  const quads = [];

  const curvePoint = (t) => {
    const phi = t * Math.PI * 2;
    const rad = R + 0.42 * Math.cos(q * phi);
    return [
      rad * Math.cos(p * phi),
      0.46 * Math.sin(q * phi),
      rad * Math.sin(p * phi),
    ];
  };

  // Precompute curve centers & smooth tangents
  const centers = [];
  const tangents = [];
  for (let i = 0; i < uSegs; i++) {
    const t = i / uSegs;
    const dt = 0.0005;
    const c = curvePoint(t);
    const prev = curvePoint(t - dt);
    const next = curvePoint(t + dt);
    centers.push(c);
    tangents.push(normalize(sub(next, prev)));
  }

  // Smooth parallel-transport (Bishop) frame — completely eliminates Frenet flip seams
  const normals = new Array(uSegs);
  const binormals = new Array(uSegs);
  const t0 = tangents[0];
  const initRef = Math.abs(t0[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  normals[0] = normalize(cross(t0, initRef));
  binormals[0] = normalize(cross(t0, normals[0]));

  for (let i = 1; i < uSegs; i++) {
    const tPrev = tangents[i - 1];
    const tCurr = tangents[i];
    const axis = cross(tPrev, tCurr);
    const axisLen = Math.hypot(axis[0], axis[1], axis[2]);
    let n = normals[i - 1];
    if (axisLen > 1e-6) {
      const k = [axis[0] / axisLen, axis[1] / axisLen, axis[2] / axisLen];
      const cosA = Math.max(-1, Math.min(1, dot(tPrev, tCurr)));
      const sinA = Math.sin(Math.acos(cosA));
      // Rodrigues' rotation formula
      const kCrossN = cross(k, n);
      const kDotN = dot(k, n);
      n = [
        n[0] * cosA + kCrossN[0] * sinA + k[0] * kDotN * (1 - cosA),
        n[1] * cosA + kCrossN[1] * sinA + k[1] * kDotN * (1 - cosA),
        n[2] * cosA + kCrossN[2] * sinA + k[2] * kDotN * (1 - cosA),
      ];
    }
    // Gram-Schmidt orthogonalize against current tangent
    const proj = dot(n, tCurr);
    n = normalize([n[0] - tCurr[0] * proj, n[1] - tCurr[1] * proj, n[2] - tCurr[2] * proj]);
    normals[i] = n;
    binormals[i] = normalize(cross(tCurr, n));
  }

  // Close the twist seamlessly between last ring and ring 0
  const lastN = normals[uSegs - 1];
  const projEnd = dot(lastN, t0);
  const alignedEndN = normalize([
    lastN[0] - t0[0] * projEnd,
    lastN[1] - t0[1] * projEnd,
    lastN[2] - t0[2] * projEnd,
  ]);
  const endCos = Math.max(-1, Math.min(1, dot(alignedEndN, normals[0])));
  const endSin = dot(alignedEndN, binormals[0]);
  const closureTwist = Math.atan2(endSin, endCos);

  for (let i = 0; i < uSegs; i++) {
    const c = centers[i];
    const N = normals[i];
    const B = binormals[i];
    const twistOffset = -(i / uSegs) * closureTwist;

    for (let j = 0; j < vSegs; j++) {
      const v = (j / vSegs) * Math.PI * 2 + twistOffset;
      const vLocal = (j / vSegs) * Math.PI * 2;
      // Subtle 6-flute machined grooves along the cross-section
      const flute = 1 + 0.068 * Math.cos(vLocal * 6);
      const rad = r * flute;
      const cv = Math.cos(v);
      const sv = Math.sin(v);
      verts.push([
        c[0] + rad * (cv * N[0] + sv * B[0]),
        c[1] + rad * (cv * N[1] + sv * B[1]),
        c[2] + rad * (cv * N[2] + sv * B[2]),
      ]);
    }
  }

  for (let i = 0; i < uSegs; i++) {
    const ni = (i + 1) % uSegs;
    for (let j = 0; j < vSegs; j++) {
      const nj = (j + 1) % vSegs;
      const a = i * vSegs + j;
      const b = ni * vSegs + j;
      const c = ni * vSegs + nj;
      const d = i * vSegs + nj;
      quads.push([a, d, c, b]);
    }
  }
  return { verts, quads };
}

function buildAeroImpellerMesh(bladeCount, detail, tubeRadius) {
  const verts = [];
  const quads = [];
  const hubSegs = Math.max(20, Math.round(detail * 0.45));
  const hubRings = 10;

  // Central precision tapered hub
  for (let r = 0; r <= hubRings; r++) {
    const t = r / hubRings;
    const y = -0.36 + t * 0.78;
    const radius = 0.48 - 0.24 * Math.pow(t, 1.35);
    for (let s = 0; s < hubSegs; s++) {
      const ang = (s / hubSegs) * Math.PI * 2;
      verts.push([Math.cos(ang) * radius, y, Math.sin(ang) * radius]);
    }
  }
  for (let r = 0; r < hubRings; r++) {
    for (let s = 0; s < hubSegs; s++) {
      const ns = (s + 1) % hubSegs;
      const a = r * hubSegs + s;
      const b = r * hubSegs + ns;
      const c = (r + 1) * hubSegs + ns;
      const d = (r + 1) * hubSegs + s;
      quads.push([a, d, c, b]);
    }
  }

  // Swept aerodynamic turbine blades
  const blades = Math.max(5, Math.min(9, Math.round(bladeCount + 4)));
  const rSteps = 10;
  const hSteps = 6;
  const thickness = 0.04 + tubeRadius * 0.16;

  for (let bIdx = 0; bIdx < blades; bIdx++) {
    const baseAngle = (bIdx / blades) * Math.PI * 2;
    const startIdx = verts.length;

    for (let ri = 0; ri <= rSteps; ri++) {
      const rt = ri / rSteps;
      const radius = 0.34 + rt * 1.18;
      const sweep = baseAngle + rt * 0.72;
      for (let hi = 0; hi <= hSteps; hi++) {
        const ht = hi / hSteps;
        const twistAngle = sweep + (ht - 0.5) * 0.46;
        const y = -0.32 + ht * 0.62 * (1 - rt * 0.32);
        const bulge = Math.sin(ht * Math.PI) * thickness;
        const nx = -Math.sin(twistAngle);
        const nz = Math.cos(twistAngle);
        verts.push([
          Math.cos(twistAngle) * radius + nx * bulge,
          y,
          Math.sin(twistAngle) * radius + nz * bulge,
        ]);
      }
    }

    const stride = hSteps + 1;
    for (let ri = 0; ri < rSteps; ri++) {
      for (let hi = 0; hi < hSteps; hi++) {
        const a = startIdx + ri * stride + hi;
        const b = startIdx + (ri + 1) * stride + hi;
        const c = startIdx + (ri + 1) * stride + (hi + 1);
        const d = startIdx + ri * stride + (hi + 1);
        quads.push([a, b, c, d]);
        quads.push([d, c, b, a]);
      }
    }
  }
  return { verts, quads };
}

function buildGeodesicCoreMesh(uSegs, vSegs, twist, radiusScale) {
  const verts = [];
  const quads = [];
  const latSteps = Math.max(12, Math.round(vSegs * 0.75));
  const lonSteps = Math.max(20, Math.round(uSegs * 0.5));
  const baseR = 1.05 + radiusScale * 0.75;

  for (let i = 0; i <= latSteps; i++) {
    const theta = (i / latSteps) * Math.PI;
    const st = Math.sin(theta);
    const ct = Math.cos(theta);
    for (let j = 0; j < lonSteps; j++) {
      const phi = (j / lonSteps) * Math.PI * 2;
      const ridge =
        1 +
        0.13 * Math.cos(phi * (twist + 3) + theta * 2) * Math.sin(theta) +
        0.06 * Math.cos(theta * 6);
      const r = baseR * ridge;
      verts.push([r * st * Math.cos(phi), r * ct, r * st * Math.sin(phi)]);
    }
  }

  for (let i = 0; i < latSteps; i++) {
    for (let j = 0; j < lonSteps; j++) {
      const nj = (j + 1) % lonSteps;
      const a = i * lonSteps + j;
      const b = (i + 1) * lonSteps + j;
      const c = (i + 1) * lonSteps + nj;
      const d = i * lonSteps + nj;
      quads.push([a, b, c, d]);
    }
  }
  return { verts, quads };
}

function render3DScene(canvas, opts) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = canvas.clientWidth || 640;
  const h = canvas.clientHeight || 480;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }

  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);

  const cx = w * 0.5;
  const cy = h * 0.49;
  const fov = Math.min(w, h) * 0.92 * opts.zoom;
  const camDist = 4.9;

  const cosY = Math.cos(opts.yaw);
  const sinY = Math.sin(opts.yaw);
  const cosX = Math.cos(opts.pitch);
  const sinX = Math.sin(opts.pitch);

  const transform = (pt) => {
    const x1 = pt[0] * cosY - pt[2] * sinY;
    const z1 = pt[0] * sinY + pt[2] * cosY;
    const y2 = pt[1] * cosX - z1 * sinX;
    const z2 = pt[1] * sinX + z1 * cosX;
    return [x1, y2, z2];
  };

  const project = (camPt) => {
    const z = camPt[2] + camDist;
    const scale = fov / Math.max(0.4, z);
    return [cx + camPt[0] * scale, cy - camPt[1] * scale, z];
  };

  // 1. Subtle radial studio floor glow & contact shadow
  const floorOrigin = project(transform([0, -1.32, 0]));
  const shadowGrad = ctx.createRadialGradient(
    floorOrigin[0],
    floorOrigin[1],
    8,
    floorOrigin[0],
    floorOrigin[1],
    Math.min(w, h) * 0.34 * opts.zoom
  );
  shadowGrad.addColorStop(0, "rgba(86, 196, 245, 0.14)");
  shadowGrad.addColorStop(0.48, "rgba(38, 72, 128, 0.06)");
  shadowGrad.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = shadowGrad;
  ctx.beginPath();
  ctx.ellipse(
    floorOrigin[0],
    floorOrigin[1],
    Math.min(w, h) * 0.34 * opts.zoom,
    Math.min(w, h) * 0.16 * opts.zoom,
    0,
    0,
    Math.PI * 2
  );
  ctx.fill();

  // 2. Perspective CAD Floor Grid
  const gridHalf = 3.2;
  const gridStep = 0.4;
  const gridY = -1.32;

  ctx.lineWidth = 1;
  for (let g = -gridHalf; g <= gridHalf + 0.001; g += gridStep) {
    const isOrigin = Math.abs(g) < 0.01;
    const isMajor = Math.abs(Math.round(g / 0.8) * 0.8 - g) < 0.01;
    const a1 = project(transform([g, gridY, -gridHalf]));
    const a2 = project(transform([g, gridY, gridHalf]));
    ctx.beginPath();
    ctx.moveTo(a1[0], a1[1]);
    ctx.lineTo(a2[0], a2[1]);
    ctx.strokeStyle = isOrigin
      ? "rgba(88, 168, 255, 0.5)"
      : isMajor
      ? "rgba(255, 255, 255, 0.075)"
      : "rgba(255, 255, 255, 0.032)";
    ctx.stroke();

    const b1 = project(transform([-gridHalf, gridY, g]));
    const b2 = project(transform([gridHalf, gridY, g]));
    ctx.beginPath();
    ctx.moveTo(b1[0], b1[1]);
    ctx.lineTo(b2[0], b2[1]);
    ctx.strokeStyle = isOrigin
      ? "rgba(242, 108, 108, 0.5)"
      : isMajor
      ? "rgba(255, 255, 255, 0.075)"
      : "rgba(255, 255, 255, 0.032)";
    ctx.stroke();
  }

  // 3. Transform & sort 3D mesh faces
  const { verts, quads } = opts.mesh;
  const camVerts = verts.map(transform);
  const projVerts = camVerts.map(project);

  const keyLight = normalize([0.62, 0.78, -0.52]);
  const rimLight = normalize([-0.82, 0.35, 0.55]);
  const fillLight = normalize([0.15, -0.65, -0.74]);

  const drawFaces = [];
  for (let i = 0; i < quads.length; i++) {
    const [ia, ib, ic, id] = quads[i];
    const ca = camVerts[ia];
    const cb = camVerts[ib];
    const cc = camVerts[ic];
    const cd = camVerts[id];

    const e1 = sub(cb, ca);
    const e2 = sub(cd, ca);
    const n = normalize(cross(e1, e2));

    // Backface culling in solid Shaded mode
    const center = [
      (ca[0] + cb[0] + cc[0] + cd[0]) * 0.25,
      (ca[1] + cb[1] + cc[1] + cd[1]) * 0.25,
      (ca[2] + cb[2] + cc[2] + cd[2]) * 0.25,
    ];
    const viewDir = normalize([-center[0], -center[1], -(center[2] + camDist)]);
    const facing = dot(n, viewDir);
    if (opts.shading === "shaded" && facing < -0.08) continue;

    const normal = facing >= 0 ? n : [-n[0], -n[1], -n[2]];
    const zAvg = center[2];
    drawFaces.push({ ia, ib, ic, id, normal, viewDir, zAvg });
  }

  drawFaces.sort((a, b) => b.zAvg - a.zAvg);

  for (let i = 0; i < drawFaces.length; i++) {
    const f = drawFaces[i];
    const pa = projVerts[f.ia];
    const pb = projVerts[f.ib];
    const pc = projVerts[f.ic];
    const pd = projVerts[f.id];

    ctx.beginPath();
    ctx.moveTo(pa[0], pa[1]);
    ctx.lineTo(pb[0], pb[1]);
    ctx.lineTo(pc[0], pc[1]);
    ctx.lineTo(pd[0], pd[1]);
    ctx.closePath();

    if (opts.shading === "wireframe") {
      const depthFade = Math.max(0.18, Math.min(0.95, 1.15 - (f.zAvg + 1.6) * 0.25));
      ctx.strokeStyle = `rgba(92, 206, 255, ${(depthFade * 0.72).toFixed(3)})`;
      ctx.lineWidth = 0.85;
      ctx.stroke();
    } else if (opts.shading === "xray") {
      const rim = Math.pow(1 - Math.max(0, dot(f.normal, f.viewDir)), 1.9);
      ctx.fillStyle = `rgba(82, 188, 255, ${(0.07 + rim * 0.26).toFixed(3)})`;
      ctx.fill();
      ctx.strokeStyle = `rgba(148, 224, 255, ${(0.18 + rim * 0.45).toFixed(3)})`;
      ctx.lineWidth = 0.6;
      ctx.stroke();
    } else {
      const diffKey = Math.max(0, dot(f.normal, keyLight));
      const diffRim = Math.max(0, dot(f.normal, rimLight));
      const diffFill = Math.max(0, dot(f.normal, fillLight));

      // Blinn-Phong studio specular highlight
      const halfVec = normalize([
        keyLight[0] + f.viewDir[0],
        keyLight[1] + f.viewDir[1],
        keyLight[2] + f.viewDir[2],
      ]);
      const spec = Math.pow(Math.max(0, dot(f.normal, halfVec)), 28) * 0.92;
      const fresnel = Math.pow(1 - Math.max(0, dot(f.normal, f.viewDir)), 2.8);

      const rCol = Math.min(
        255,
        Math.round(30 + diffKey * 138 + diffFill * 34 + diffRim * 18 + spec * 135 + fresnel * 28)
      );
      const gCol = Math.min(
        255,
        Math.round(36 + diffKey * 148 + diffFill * 40 + diffRim * 62 + spec * 146 + fresnel * 84)
      );
      const bCol = Math.min(
        255,
        Math.round(48 + diffKey * 164 + diffFill * 52 + diffRim * 102 + spec * 160 + fresnel * 136)
      );

      ctx.fillStyle = `rgb(${rCol},${gCol},${bCol})`;
      ctx.fill();
      ctx.strokeStyle = `rgba(186, 224, 255, ${(0.065 + fresnel * 0.14).toFixed(3)})`;
      ctx.lineWidth = 0.55;
      ctx.stroke();
    }
  }

  // 4. Top-Right XYZ Orientation Gizmo
  const gx = w - 44;
  const gy = 44;
  const gLen = 22;
  const axes = [
    { v: transform([1, 0, 0]), label: "X", color: "#f06e6e" },
    { v: transform([0, 1, 0]), label: "Y", color: "#65d292" },
    { v: transform([0, 0, 1]), label: "Z", color: "#62b5f7" },
  ].sort((a, b) => b.v[2] - a.v[2]);

  ctx.beginPath();
  ctx.arc(gx, gy, 30, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(12, 15, 22, 0.7)";
  ctx.fill();
  ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
  ctx.lineWidth = 1;
  ctx.stroke();

  for (const ax of axes) {
    const ex = gx + ax.v[0] * gLen;
    const ey = gy - ax.v[1] * gLen;
    ctx.beginPath();
    ctx.moveTo(gx, gy);
    ctx.lineTo(ex, ey);
    ctx.strokeStyle = ax.color;
    ctx.lineWidth = 1.6;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(ex, ey, 5.2, 0, Math.PI * 2);
    ctx.fillStyle = ax.color;
    ctx.fill();

    ctx.fillStyle = "#0a0c10";
    ctx.font = "600 7.5px ui-monospace, SFMono-Regular, monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(ax.label, ex, ey + 0.5);
  }

  ctx.restore();
}

export default function activate(api) {
  const { h, hooks, icons } = api;
  const { useState, useEffect, useMemo, useRef } = hooks;

  let externalModeSetter = null;

  const WorkbenchPanel = ({ locale }) => {
    const isZh = locale === "zh-CN";
    const [modelId, setModelId] = useState("toroid");
    const [shading, setShading] = useState("shaded");
    const [twist, setTwist] = useState(2);
    const [tube, setTube] = useState(0.31);
    const [detail, setDetail] = useState(80);
    const [camera, setCamera] = useState({ yaw: -0.62, pitch: 0.42, zoom: 1.08 });

    const canvasRef = useRef(null);
    const dragRef = useRef(null);

    externalModeSetter = (arg) => {
      const clean = String(arg || "").trim().toLowerCase();
      if (clean === "wireframe" || clean === "xray" || clean === "shaded") {
        setShading(clean);
      } else if (clean === "impeller" || clean === "geodesic" || clean === "toroid") {
        setModelId(clean);
      } else {
        setShading((s) => (s === "shaded" ? "wireframe" : s === "wireframe" ? "xray" : "shaded"));
      }
    };

    const mesh = useMemo(() => {
      if (modelId === "impeller") {
        return buildAeroImpellerMesh(twist, detail, tube);
      }
      if (modelId === "geodesic") {
        return buildGeodesicCoreMesh(detail, Math.round(detail * 0.42), twist, tube);
      }
      return buildTorusKnotMesh(detail, 24, twist, tube);
    }, [modelId, twist, tube, detail]);

    useEffect(() => {
      const onSetView = (e) => {
        const d = e?.detail;
        if (!d || typeof d !== "object") return;
        if (typeof d.shading === "string") setShading(d.shading);
        if (typeof d.modelId === "string") setModelId(d.modelId);
        if (
          typeof d.yaw === "number" ||
          typeof d.pitch === "number" ||
          typeof d.zoom === "number"
        ) {
          setCamera((prev) => ({
            yaw: typeof d.yaw === "number" ? d.yaw : prev.yaw,
            pitch: typeof d.pitch === "number" ? d.pitch : prev.pitch,
            zoom: typeof d.zoom === "number" ? d.zoom : prev.zoom,
          }));
        }
      };
      window.addEventListener("pi-3d:set-view", onSetView);
      return () => window.removeEventListener("pi-3d:set-view", onSetView);
    }, []);

    useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const draw = () =>
        render3DScene(canvas, {
          mesh,
          shading,
          yaw: camera.yaw,
          pitch: camera.pitch,
          zoom: camera.zoom,
        });
      draw();
      const ro = new ResizeObserver(draw);
      ro.observe(canvas);
      return () => ro.disconnect();
    }, [mesh, shading, camera]);

    const onPointerDown = (e) => {
      dragRef.current = {
        x: e.clientX,
        y: e.clientY,
        yaw: camera.yaw,
        pitch: camera.pitch,
      };
      e.currentTarget.setPointerCapture?.(e.pointerId);
    };

    const onPointerMove = (e) => {
      if (!dragRef.current) return;
      const dx = e.clientX - dragRef.current.x;
      const dy = e.clientY - dragRef.current.y;
      setCamera((c) => ({
        ...c,
        yaw: dragRef.current.yaw + dx * 0.008,
        pitch: Math.max(-1.25, Math.min(1.25, dragRef.current.pitch + dy * 0.008)),
      }));
    };

    const onPointerUp = () => {
      dragRef.current = null;
    };

    const onWheel = (e) => {
      e.preventDefault();
      const factor = e.deltaY > 0 ? 0.94 : 1.06;
      setCamera((c) => ({
        ...c,
        zoom: Math.max(0.55, Math.min(2.2, c.zoom * factor)),
      }));
    };

    const fileName =
      modelId === "impeller"
        ? "aero_impeller_v3.scad"
        : modelId === "geodesic"
        ? "geodesic_core_v1.scad"
        : "toroid_housing_v2.scad";

    const triCount = mesh.quads.length * 2;
    const vertCount = mesh.verts.length;

    const sceneNodes = [
      { id: "toroid", label: isZh ? "环面涡轮壳体" : "Toroid_Housing", tag: "NURBS" },
      { id: "impeller", label: isZh ? "航空径流叶轮" : "Aero_Impeller", tag: "CAD" },
      { id: "geodesic", label: isZh ? "测地穹顶晶核" : "Geodesic_Core", tag: "MESH" },
    ];

    const shadingTabs = [
      { id: "shaded", label: isZh ? "着色" : "Shaded" },
      { id: "wireframe", label: isZh ? "线框" : "Wireframe" },
      { id: "xray", label: isZh ? "透视" : "X-Ray" },
    ];

    const sendParamsToPi = () => {
      const prompt = isZh
        ? `请基于当前 3D 工作台参数更新 ${fileName}：几何体=${modelId}，扭转=${twist}，管径=${tube.toFixed(2)}，细分=${detail}，并优化倒角壁厚。`
        : `Update ${fileName} with current 3D workbench parameters: geometry=${modelId}, twist=${twist}, radius=${tube.toFixed(2)}, detail=${detail}, and refine wall bevel thickness.`;
      api.actions.setComposerText(prompt);
      api.actions.toast(
        isZh ? "已将当前 3D 参数填入输入框" : "Synced 3D parameters to composer",
        "info"
      );
    };

    return h(
      "section",
      { className: "pi-3d-workbench", "data-pi-extension": "studio-3d-workbench" },
      // Top Viewport Toolbar
      h(
        "div",
        { className: "pi-3d-topbar" },
        h(
          "div",
          { className: "pi-3d-topbar-left" },
          h("span", { className: "pi-3d-dot" }),
          h("span", { className: "pi-3d-title" }, fileName),
          h("span", { className: "pi-3d-badge" }, isZh ? "3D 工作台" : "3D STUDIO")
        ),
        h(
          "div",
          { className: "pi-3d-seg" },
          shadingTabs.map((tab) =>
            h(
              "button",
              {
                key: tab.id,
                type: "button",
                className: "pi-3d-seg-btn",
                "data-3d-shading": tab.id,
                "data-active": shading === tab.id ? "true" : "false",
                onClick: () => setShading(tab.id),
              },
              tab.label
            )
          )
        ),
        h(
          "div",
          { className: "pi-3d-cam-group" },
          h(
            "button",
            {
              type: "button",
              className: "pi-3d-cam-btn",
              onClick: () => setCamera({ yaw: -0.58, pitch: 0.44, zoom: 1.06 }),
            },
            isZh ? "等轴" : "ISO"
          ),
          h(
            "button",
            {
              type: "button",
              className: "pi-3d-cam-btn",
              onClick: () => setCamera({ yaw: 0, pitch: 0.08, zoom: 1.06 }),
            },
            isZh ? "前视" : "FRONT"
          ),
          h(
            "button",
            {
              type: "button",
              className: "pi-3d-cam-btn",
              onClick: () => setCamera({ yaw: -0.25, pitch: 1.18, zoom: 1.02 }),
            },
            isZh ? "顶视" : "TOP"
          )
        )
      ),

      // Interactive 3D Canvas Stage
      h(
        "div",
        {
          className: "pi-3d-stage",
          onPointerDown,
          onPointerMove,
          onPointerUp,
          onWheel,
        },
        h("canvas", { ref: canvasRef, className: "pi-3d-canvas" }),
        h(
          "div",
          {
            className: "pi-3d-outliner",
            onPointerDown: (e) => e.stopPropagation(),
          },
          h(
            "div",
            { className: "pi-3d-outliner-head" },
            h("span", null, isZh ? "场景大纲" : "Scene Graph"),
            h("span", null, "3")
          ),
          sceneNodes.map((node) =>
            h(
              "button",
              {
                key: node.id,
                type: "button",
                className: "pi-3d-node",
                "data-active": modelId === node.id ? "true" : "false",
                onClick: () => setModelId(node.id),
              },
              h("span", null, node.label),
              h("span", { className: "pi-3d-node-tag" }, node.tag)
            )
          )
        ),
        h(
          "div",
          { className: "pi-3d-hud-bottom" },
          h(
            "span",
            null,
            isZh ? `${triCount.toLocaleString()} 三角面` : `${triCount.toLocaleString()} tris`
          ),
          h("span", null, "·"),
          h(
            "span",
            null,
            isZh ? `${vertCount.toLocaleString()} 顶点` : `${vertCount.toLocaleString()} verts`
          ),
          h("span", null, "·"),
          h("span", null, isZh ? "左键旋转 · 滚轮缩放" : "Drag to orbit · Scroll to zoom")
        )
      ),

      // Bottom Parametric Controls Strip
      h(
        "div",
        { className: "pi-3d-inspector" },
        h(
          "div",
          { className: "pi-3d-sliders" },
          h(
            "label",
            { className: "pi-3d-slider-field" },
            h("span", null, isZh ? "扭转" : "Twist"),
            h("input", {
              type: "range",
              min: 2,
              max: 5,
              step: 1,
              value: twist,
              onChange: (e) => setTwist(Number(e.target.value)),
            }),
            h("span", { className: "pi-3d-slider-val" }, String(twist))
          ),
          h(
            "label",
            { className: "pi-3d-slider-field" },
            h("span", null, isZh ? "管径" : "Radius"),
            h("input", {
              type: "range",
              min: 0.18,
              max: 0.46,
              step: 0.02,
              value: tube,
              onChange: (e) => setTube(Number(e.target.value)),
            }),
            h("span", { className: "pi-3d-slider-val" }, tube.toFixed(2))
          ),
          h(
            "label",
            { className: "pi-3d-slider-field" },
            h("span", null, isZh ? "细分" : "Detail"),
            h("input", {
              type: "range",
              min: 40,
              max: 112,
              step: 8,
              value: detail,
              onChange: (e) => setDetail(Number(e.target.value)),
            }),
            h("span", { className: "pi-3d-slider-val" }, String(detail))
          )
        ),
        h(
          "button",
          {
            type: "button",
            className: "pi-3d-send-btn",
            onClick: sendParamsToPi,
          },
          h(icons.Sparkles, { size: 12 }),
          h("span", null, isZh ? "同步参数给 Pi" : "Sync to Pi")
        )
      )
    );
  };

  api.ui.registerSlot("layout.centerPanel", (props) => h(WorkbenchPanel, props));

  api.ui.registerSlot("header.right", () => {
    const isZh = api.state.get().locale === "zh-CN";
    return h(
      "span",
      { className: "pi-3d-header-pill" },
      isZh ? "CAD 同步" : "CAD Sync"
    );
  });

  api.commands.register({
    name: "3d",
    description: "Switch 3D workbench shading (shaded|wireframe|xray) or model (toroid|impeller|geodesic)",
    argumentHint: "[shaded|wireframe|xray|toroid|impeller|geodesic]",
    run: (arg) => {
      if (externalModeSetter) externalModeSetter(arg);
    },
  });

  return () => {
    externalModeSetter = null;
  };
}
