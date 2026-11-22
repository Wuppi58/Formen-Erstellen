import * as THREE from "three";
import { FontLoader } from "three/addons/loaders/FontLoader.js";
import { SVGLoader } from "three/addons/loaders/SVGLoader.js";
import { TextGeometry } from "three/addons/geometries/TextGeometry.js";
import opentype from "opentype.js";
import helvetikerUrl from "./assets/fonts/helvetiker_regular.typeface.json?url";
import helvetikerBoldUrl from "./assets/fonts/helvetiker_bold.typeface.json?url";
import optimerUrl from "./assets/fonts/optimer_regular.typeface.json?url";
import gentilisUrl from "./assets/fonts/gentilis_regular.typeface.json?url";
import droidSansUrl from "./assets/fonts/droid/droid_sans_regular.typeface.json?url";
import droidSerifUrl from "./assets/fonts/droid/droid_serif_regular.typeface.json?url";
import droidMonoUrl from "./assets/fonts/droid/droid_sans_mono_regular.typeface.json?url";
import mplusRoundedUrl from "./assets/fonts/MPLUSRounded1c/MPLUSRounded1c-Regular.typeface.json?url";
import { createKeychain3mf } from "./keychain-3mf.js";

const fontUrls = {
  helvetiker: helvetikerUrl,
  helvetikerBold: helvetikerBoldUrl,
  optimer: optimerUrl,
  gentilis: gentilisUrl,
  droidSans: droidSansUrl,
  droidSerif: droidSerifUrl,
  droidMono: droidMonoUrl,
  mplusRounded: mplusRoundedUrl
};
const fontCache = new Map();
const fontLoader = new FontLoader();

function getFont(name) {
  if (!fontCache.has(name)) {
    const url = fontUrls[name];
    if (!url) {
      throw new Error("Die gewählte Schriftart ist nicht verfügbar.");
    }
    fontCache.set(name, fetch(url)
      .then((response) => {
        if (!response.ok) {
          throw new Error(`Schriftart konnte nicht geladen werden (${response.status}).`);
        }
        return response.json();
      })
      .then((data) => fontLoader.parse(data)));
  }
  return fontCache.get(name);
}

function readSvgShapes(svgText) {
  if (!svgText || /<!DOCTYPE|<!ENTITY/i.test(svgText)) {
    throw new Error("Die SVG-Datei ist leer oder enthält nicht unterstützte XML-Deklarationen.");
  }
  const document = new DOMParser().parseFromString(svgText, "image/svg+xml");
  if (document.querySelector("parsererror") || document.documentElement.localName !== "svg") {
    throw new Error("Die SVG-Datei ist ungültig.");
  }
  const allowedTags = new Set(["svg", "g", "path", "rect", "circle", "ellipse", "polygon", "polyline", "line", "title", "desc"]);
  for (const element of document.querySelectorAll("*")) {
    if (!allowedTags.has(element.localName)) {
      throw new Error(`Das SVG-Element <${element.localName}> wird nicht unterstützt.`);
    }
    for (const attribute of element.attributes) {
      if (/^on/i.test(attribute.name) || /^(href|xlink:href)$/i.test(attribute.name) || /url\s*\(/i.test(attribute.value)) {
        throw new Error("Externe Verweise und aktive SVG-Inhalte werden nicht unterstützt.");
      }
    }
  }
  const paths = new SVGLoader().parse(svgText).paths
    .filter((path) => path.userData.style?.fill && path.userData.style.fill !== "none");
  const shapes = paths.flatMap((path) => path.toShapes());
  if (shapes.length === 0) {
    throw new Error("Die SVG-Datei enthält keine gefüllten, geschlossenen Formen.");
  }
  return shapes;
}

function shapeBounds(shapes) {
  const points = shapes.flatMap((shape) => shape.getPoints(32));
  if (points.length < 3) {
    throw new Error("Die SVG-Form enthält zu wenige Konturpunkte.");
  }
  const bounds = points.reduce((result, point) => ({
    minX: Math.min(result.minX, point.x),
    maxX: Math.max(result.maxX, point.x),
    minY: Math.min(result.minY, point.y),
    maxY: Math.max(result.maxY, point.y)
  }), { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity });
  if (![bounds.minX, bounds.maxX, bounds.minY, bounds.maxY].every(Number.isFinite)
    || bounds.maxX <= bounds.minX || bounds.maxY <= bounds.minY) {
    throw new Error("Die SVG-Datei hat keine verwendbare Fläche.");
  }
  return bounds;
}

function pointInPolygon(point, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const a = polygon[i];
    const b = polygon[j];
    const crosses = (a.y > point.y) !== (b.y > point.y)
      && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x;
    if (crosses) inside = !inside;
  }
  return inside;
}

function circleFitsShape(shape, x, y, radius, wall) {
  const outline = shape.getPoints(64);
  const sampleRadius = radius + wall;
  const center = new THREE.Vector2(x, y);
  if (!pointInPolygon(center, outline)) return false;
  const samples = [];
  for (let index = 0; index < 24; index += 1) {
    const angle = index * Math.PI * 2 / 24;
    samples.push(new THREE.Vector2(x + Math.cos(angle) * sampleRadius, y + Math.sin(angle) * sampleRadius));
  }
  if (samples.some((point) => !pointInPolygon(point, outline))) return false;
  for (const hole of shape.holes) {
    const holeOutline = hole.getPoints(32);
    if (pointInPolygon(center, holeOutline) || samples.some((point) => pointInPolygon(point, holeOutline))) {
      return false;
    }
  }
  return true;
}

function addKeyringHole(shape, x, y, diameter, wall = 1.2) {
  const radius = diameter / 2;
  if (!circleFitsShape(shape, x, y, radius, wall)) {
    throw new Error("Die Öse passt nicht in die Grundform. Passe Position oder Durchmesser an.");
  }
  const hole = new THREE.Path();
  hole.absarc(x, y, radius, 0, Math.PI * 2, true);
  shape.holes.push(hole);
}

function roundedRectangle(width, height, radius) {
  const shape = new THREE.Shape();
  const halfWidth = width / 2;
  const halfHeight = height / 2;
  const r = Math.min(radius, halfWidth, halfHeight);
  shape.moveTo(-halfWidth + r, -halfHeight);
  shape.lineTo(halfWidth - r, -halfHeight);
  shape.absarc(halfWidth - r, -halfHeight + r, r, -Math.PI / 2, 0, false);
  shape.lineTo(halfWidth, halfHeight - r);
  shape.absarc(halfWidth - r, halfHeight - r, r, 0, Math.PI / 2, false);
  shape.lineTo(-halfWidth + r, halfHeight);
  shape.absarc(-halfWidth + r, halfHeight - r, r, Math.PI / 2, Math.PI, false);
  shape.lineTo(-halfWidth, -halfHeight + r);
  shape.absarc(-halfWidth + r, -halfHeight + r, r, Math.PI, Math.PI * 1.5, false);
  shape.closePath();
  return shape;
}

function createPresetShape(kind, width, height) {
  if (kind === "circle") {
    const shape = new THREE.Shape();
    shape.absarc(0, 0, Math.min(width, height) / 2, 0, Math.PI * 2, false);
    return shape;
  }
  if (kind === "capsule") {
    return roundedRectangle(width, height, Math.min(width, height) / 2);
  }
  if (kind === "hexagon") {
    const shape = new THREE.Shape();
    const points = [
      [-width / 2, 0], [-width / 4, height / 2], [width / 4, height / 2],
      [width / 2, 0], [width / 4, -height / 2], [-width / 4, -height / 2]
    ];
    shape.moveTo(points[0][0], points[0][1]);
    points.slice(1).forEach(([x, y]) => shape.lineTo(x, y));
    shape.closePath();
    return shape;
  }
  return roundedRectangle(width, height, Math.min(width, height) * 0.18);
}

function extrudeGeometry(shapes, depth) {
  const geometry = new THREE.ExtrudeGeometry(shapes, {
    depth,
    bevelEnabled: false,
    curveSegments: 20,
    steps: 1
  });
  geometry.computeVertexNormals();
  return geometry;
}

function makeCustomTextGeometry(font, text, size, config) {
  const path = font.getPath(text, 0, 0, size);
  const pathData = path.toPathData({ flipY: true, decimalPlaces: 4 });
  const shapes = readSvgShapes(`<svg xmlns="http://www.w3.org/2000/svg"><path d="${pathData}" fill="#000"/></svg>`);
  const geometry = extrudeGeometry(shapes, 0.8);
  geometry.rotateX(Math.PI);
  geometry.computeBoundingBox();
  const bounds = geometry.boundingBox;
  const textWidth = bounds.max.x - bounds.min.x;
  const textHeight = bounds.max.y - bounds.min.y;
  if (textWidth > config.width - 3 || textHeight > config.height - 3) {
    geometry.dispose();
    throw new Error("Der Text ist größer als die Grundform. Verkleinere Schrift oder Text.");
  }
  geometry.translate(
    -((bounds.min.x + bounds.max.x) / 2) + config.textX,
    -((bounds.min.y + bounds.max.y) / 2) + config.textY,
    config.thickness - 0.03
  );
  geometry.computeVertexNormals();
  return geometry;
}

function makeBaseGeometry(config, svgShapes) {
  if (config.useSvgSilhouette) {
    const bounds = shapeBounds(svgShapes);
    const scale = Math.min(config.width / (bounds.maxX - bounds.minX), config.height / (bounds.maxY - bounds.minY));
    const centerX = (bounds.minX + bounds.maxX) / 2;
    const centerY = (bounds.minY + bounds.maxY) / 2;
    const holeX = centerX + config.holeX / scale;
    const holeY = centerY - config.holeY / scale;
    const candidate = svgShapes.find((shape) => circleFitsShape(shape, holeX, holeY, config.holeDiameter / (2 * scale), 1.2 / scale));
    if (!candidate) {
      throw new Error("An dieser Stelle passt die Öse nicht in den SVG-Umriss. Verschiebe sie oder passe die SVG-Form an.");
    }
    const hole = new THREE.Path();
    hole.absarc(holeX, holeY, config.holeDiameter / (2 * scale), 0, Math.PI * 2, true);
    candidate.holes.push(hole);
    const geometry = extrudeGeometry(svgShapes, config.thickness);
    geometry.rotateX(Math.PI);
    geometry.scale(scale, scale, 1);
    geometry.translate(-centerX * scale, centerY * scale, config.thickness);
    geometry.computeVertexNormals();
    return geometry;
  }

  const shape = createPresetShape(config.shape, config.width, config.height);
  addKeyringHole(shape, config.holeX, config.holeY, config.holeDiameter);
  return extrudeGeometry([shape], config.thickness);
}

function normalizeSvgGeometry(shapes, targetWidth, offsetX, offsetY, z) {
  const bounds = shapeBounds(shapes);
  const scale = targetWidth / (bounds.maxX - bounds.minX);
  const centerX = (bounds.minX + bounds.maxX) / 2;
  const centerY = (bounds.minY + bounds.maxY) / 2;
  const geometry = extrudeGeometry(shapes, 0.8);
  geometry.rotateX(Math.PI);
  geometry.scale(scale, scale, 1);
  geometry.translate(-centerX * scale + offsetX, centerY * scale + offsetY, z + 0.75);
  geometry.computeVertexNormals();
  return geometry;
}

function readNumeric(input, label, min, max) {
  const value = input.valueAsNumber;
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new Error(`${label}: Wert muss zwischen ${min} und ${max} mm liegen.`);
  }
  return value;
}

function readConfig(elements) {
  const shape = elements.shape.value;
  const width = readNumeric(elements.width, "Breite", 15, 120);
  const height = readNumeric(elements.height, "Höhe", 15, 120);
  const thickness = readNumeric(elements.thickness, "Dicke", 1, 10);
  const holeDiameter = readNumeric(elements.holeDiameter, "Ösendurchmesser", 2, 12);
  const holeX = readNumeric(elements.holeX, "Ösenposition X", -60, 60);
  const holeY = readNumeric(elements.holeY, "Ösenposition Y", -60, 60);
  const textSize = readNumeric(elements.textSize, "Schriftgröße", 2, 25);
  const svgWidth = readNumeric(elements.svgWidth, "SVG-Breite", 5, 120);
  const textX = readNumeric(elements.textX, "Textposition X", -60, 60);
  const textY = readNumeric(elements.textY, "Textposition Y", -60, 60);
  const svgX = readNumeric(elements.svgX, "Grafikposition X", -60, 60);
  const svgY = readNumeric(elements.svgY, "Grafikposition Y", -60, 60);
  const text = elements.text.value.trim();
  const svgMode = elements.svgMode.value;
  if (text && elements.font.value === "custom" && !elements.customFont) {
    throw new Error("Bitte zuerst eine TTF- oder OTF-Schriftdatei auswählen.");
  }
  const useSvgSilhouette = shape === "customSvg" || svgMode === "silhouette";
  if (useSvgSilhouette && !elements.svgText) {
    throw new Error("Für den SVG-Umriss bitte zuerst eine SVG-Datei auswählen.");
  }
  if (holeDiameter + 2.4 >= Math.min(width, height)) {
    throw new Error("Die Öse ist für diese Grundform zu groß.");
  }
  for (const [label, color] of [
    ["Grundfarbe", elements.baseColor.value],
    ["Textfarbe", elements.textColor.value],
    ["Grafikfarbe", elements.svgColor.value]
  ]) {
    if (!/^#[0-9a-f]{6}$/i.test(color)) {
      throw new Error(`${label} ist ungültig.`);
    }
  }
  return {
    shape,
    width,
    height,
    thickness,
    holeDiameter,
    holeX,
    holeY,
    text,
    textSize,
    textX,
    textY,
    font: elements.font.value,
    customFont: elements.customFont,
    svgText: elements.svgText,
    svgMode,
    useSvgSilhouette,
    svgWidth,
    svgX,
    svgY,
    baseColor: elements.baseColor.value,
    textColor: elements.textColor.value,
    svgColor: elements.svgColor.value
  };
}

function disposeGroup(group) {
  group.traverse((object) => {
    if (!object.isMesh) return;
    object.geometry.dispose();
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    materials.forEach((material) => material.dispose());
  });
}

export function setupKeychainGenerator({ setModel, setStatus, setInfo }) {
  const elements = {
    shape: document.querySelector("#keychain-shape"),
    width: document.querySelector("#keychain-width"),
    height: document.querySelector("#keychain-height"),
    thickness: document.querySelector("#keychain-thickness"),
    holeDiameter: document.querySelector("#keychain-hole"),
    holeX: document.querySelector("#keychain-hole-x"),
    holeY: document.querySelector("#keychain-hole-y"),
    baseColor: document.querySelector("#keychain-base-color"),
    text: document.querySelector("#keychain-text"),
    font: document.querySelector("#keychain-font"),
    fontFile: document.querySelector("#keychain-font-file"),
    fontFileGroup: document.querySelector("#keychain-font-file-group"),
    textSize: document.querySelector("#keychain-text-size"),
    textX: document.querySelector("#keychain-text-x"),
    textY: document.querySelector("#keychain-text-y"),
    textColor: document.querySelector("#keychain-text-color"),
    svgFile: document.querySelector("#keychain-svg-file"),
    svgMode: document.querySelector("#keychain-svg-mode"),
    svgWidth: document.querySelector("#keychain-svg-width"),
    svgX: document.querySelector("#keychain-svg-x"),
    svgY: document.querySelector("#keychain-svg-y"),
    svgColor: document.querySelector("#keychain-svg-color"),
    exportButton: document.querySelector("#export-keychain-3mf")
  };
  let svgText = "";
  let customFont = null;
  let currentParts = [];
  let buildVersion = 0;
  let rebuildTimer;

  function scheduleUpdate() {
    clearTimeout(rebuildTimer);
    buildVersion += 1;
    elements.exportButton.disabled = true;
    rebuildTimer = setTimeout(() => {
      void rebuild();
    }, 180);
  }

  function cancel() {
    clearTimeout(rebuildTimer);
    buildVersion += 1;
    currentParts = [];
    elements.exportButton.disabled = true;
  }

  function update() {
    clearTimeout(rebuildTimer);
    return rebuild();
  }

  async function rebuild() {
    const version = ++buildVersion;
    let group;
    try {
      const config = readConfig({ ...elements, svgText, customFont });
      setStatus("Schlüsselanhänger wird aufgebaut …");
      const svgShapes = config.svgText ? readSvgShapes(config.svgText) : [];
      const parts = [];
      group = new THREE.Group();
      const baseGeometry = makeBaseGeometry(config, svgShapes);
      parts.push({ name: "Grundform", color: config.baseColor, geometry: baseGeometry });
      group.add(new THREE.Mesh(baseGeometry, new THREE.MeshStandardMaterial({ color: config.baseColor, roughness: 0.65 })));

      if (config.text) {
        let textGeometry;
        if (config.font === "custom") {
          textGeometry = makeCustomTextGeometry(config.customFont.font, config.text, config.textSize, config);
        } else {
          const font = await getFont(config.font);
          textGeometry = new TextGeometry(config.text, {
            font,
            size: config.textSize,
            depth: 0.8,
            curveSegments: 8,
            bevelEnabled: false
          });
          textGeometry.computeBoundingBox();
          const textBounds = textGeometry.boundingBox;
          const textWidth = textBounds.max.x - textBounds.min.x;
          const textHeight = textBounds.max.y - textBounds.min.y;
          if (textWidth > config.width - 3 || textHeight > config.height - 3) {
            textGeometry.dispose();
            throw new Error("Der Text ist größer als die Grundform. Verkleinere Schrift oder Text.");
          }
          textGeometry.translate(
            -((textBounds.min.x + textBounds.max.x) / 2) + config.textX,
            -((textBounds.min.y + textBounds.max.y) / 2) + config.textY,
            config.thickness - 0.03
          );
          textGeometry.computeVertexNormals();
        }
        parts.push({ name: "Text", color: config.textColor, geometry: textGeometry });
        group.add(new THREE.Mesh(textGeometry, new THREE.MeshStandardMaterial({ color: config.textColor, roughness: 0.55 })));
      }

      if (config.svgText && config.svgMode === "graphic" && config.shape !== "customSvg") {
        const svgGeometry = normalizeSvgGeometry(svgShapes, config.svgWidth, config.svgX, config.svgY, config.thickness);
        parts.push({ name: "SVG-Grafik", color: config.svgColor, geometry: svgGeometry });
        group.add(new THREE.Mesh(svgGeometry, new THREE.MeshStandardMaterial({ color: config.svgColor, roughness: 0.55 })));
      }

      if (version !== buildVersion) {
        disposeGroup(group);
        return;
      }
      currentParts = parts;
      setModel(group);
      setInfo(`${config.useSvgSilhouette ? "SVG-Umriss" : "Schlüsselanhänger"} · ${config.width} × ${config.height} × ${config.thickness} mm · ${parts.length} Farbteile`);
      setStatus("Modell bereit – Farben und getrennte Bauteile im Slicer prüfen.", "success");
      elements.exportButton.disabled = false;
    } catch (error) {
      if (group) disposeGroup(group);
      if (version !== buildVersion) return;
      currentParts = [];
      elements.exportButton.disabled = true;
      const detail = error instanceof Error ? error.message : String(error);
      setStatus(`Schlüsselanhänger konnte nicht erstellt werden: ${detail}`, "error");
    }
  }

  elements.svgFile.addEventListener("change", async () => {
    const file = elements.svgFile.files?.[0];
    if (!file) {
      svgText = "";
      scheduleUpdate();
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      svgText = "";
      currentParts = [];
      elements.svgFile.value = "";
      elements.exportButton.disabled = true;
      setStatus("SVG-Datei ist zu groß. Erlaubt sind höchstens 2 MB.", "error");
      return;
    }
    try {
      const contents = await file.text();
      if (elements.svgFile.files?.[0] !== file) return;
      svgText = contents;
      scheduleUpdate();
    } catch (error) {
      if (elements.svgFile.files?.[0] !== file) return;
      svgText = "";
      currentParts = [];
      elements.svgFile.value = "";
      elements.exportButton.disabled = true;
      const detail = error instanceof Error ? error.message : String(error);
      setStatus(`SVG-Datei konnte nicht gelesen werden: ${detail}`, "error");
    }
  });

  elements.font.addEventListener("change", () => {
    const useCustomFont = elements.font.value === "custom";
    elements.fontFileGroup.hidden = !useCustomFont;
    if (!useCustomFont) {
      customFont = null;
      elements.fontFile.value = "";
    }
    scheduleUpdate();
  });

  elements.fontFile.addEventListener("change", async () => {
    const file = elements.fontFile.files?.[0];
    if (!file) {
      customFont = null;
      scheduleUpdate();
      return;
    }
    elements.font.value = "custom";
    elements.fontFileGroup.hidden = false;
    if (file.size > 20 * 1024 * 1024) {
      customFont = null;
      elements.fontFile.value = "";
      elements.exportButton.disabled = true;
      currentParts = [];
      setStatus("Schriftdatei ist zu groß. Erlaubt sind höchstens 20 MB.", "error");
      return;
    }
    try {
      const font = opentype.parse(await file.arrayBuffer());
      if (elements.fontFile.files?.[0] !== file || elements.font.value !== "custom") return;
      customFont = { font };
      scheduleUpdate();
    } catch (error) {
      if (elements.fontFile.files?.[0] !== file) return;
      customFont = null;
      elements.fontFile.value = "";
      currentParts = [];
      elements.exportButton.disabled = true;
      const detail = error instanceof Error ? error.message : String(error);
      setStatus(`Schriftdatei konnte nicht geladen werden: ${detail}`, "error");
    }
  });

  elements.shape.addEventListener("change", () => {
    if (elements.shape.value !== "circle") return;
    const diameter = Math.min(elements.width.valueAsNumber, elements.height.valueAsNumber);
    if (Number.isFinite(diameter)) {
      elements.width.value = String(diameter);
      elements.height.value = String(diameter);
    }
  });
  const keychainEditorElement = document.querySelector("#keychain-editor");
  keychainEditorElement.addEventListener("input", (event) => {
    if (elements.shape.value === "circle" && (event.target === elements.width || event.target === elements.height)) {
      const diameter = event.target.valueAsNumber;
      if (Number.isFinite(diameter)) {
        const pairedInput = event.target === elements.width ? elements.height : elements.width;
        pairedInput.value = String(diameter);
      }
    }
    if (event.target !== elements.svgFile && event.target !== elements.fontFile) scheduleUpdate();
  });
  keychainEditorElement.addEventListener("change", (event) => {
    if (event.target !== elements.svgFile && event.target !== elements.fontFile) scheduleUpdate();
  });

  elements.exportButton.addEventListener("click", () => {
    if (elements.exportButton.disabled || currentParts.length === 0) return;
    try {
      const bytes = createKeychain3mf(currentParts);
      const url = URL.createObjectURL(new Blob([bytes], { type: "model/3mf" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = "schluesselanhaenger.3mf";
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setStatus("Mehrfarbige 3MF-Datei wurde lokal heruntergeladen.", "success");
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      setStatus(`3MF-Export fehlgeschlagen: ${detail}`, "error");
    }
  });

  return { scheduleUpdate, update, cancel };
}
