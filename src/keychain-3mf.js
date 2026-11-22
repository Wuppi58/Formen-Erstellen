import { strToU8, zipSync } from "fflate";

function xmlEscape(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&apos;"
  })[character]);
}

function formatNumber(value) {
  if (!Number.isFinite(value)) {
    throw new Error("Die Geometrie enthält ungültige Koordinaten.");
  }
  const rounded = Number(value.toFixed(5));
  return String(Object.is(rounded, -0) ? 0 : rounded);
}

function geometryTriangles(geometry) {
  const positions = geometry?.getAttribute("position");
  if (!positions || positions.count < 3) {
    throw new Error("Ein 3MF-Bauteil enthält keine Dreiecke.");
  }
  const index = geometry.getIndex();
  const count = index ? index.count : positions.count;
  if (count % 3 !== 0) {
    throw new Error("Die Geometrie enthält unvollständige Dreiecke.");
  }
  const vertices = [];
  const triangles = [];
  const vertexIndices = new Map();
  const vertexAt = (offset) => {
    const vertexIndex = index ? index.getX(offset) : offset;
    return [positions.getX(vertexIndex), positions.getY(vertexIndex), positions.getZ(vertexIndex)];
  };
  const indexForVertex = (vertex) => {
    const formatted = vertex.map(formatNumber);
    const key = formatted.join(",");
    if (!vertexIndices.has(key)) {
      vertexIndices.set(key, vertexIndices.size);
      vertices.push(`<vertex x="${formatted[0]}" y="${formatted[1]}" z="${formatted[2]}"/>`);
    }
    return vertexIndices.get(key);
  };
  for (let offset = 0; offset < count; offset += 3) {
    const triangle = [];
    for (let corner = 0; corner < 3; corner += 1) {
      triangle.push(indexForVertex(vertexAt(offset + corner)));
    }
    triangles.push(`<triangle v1="${triangle[0]}" v2="${triangle[1]}" v3="${triangle[2]}"/>`);
  }
  return { vertices, triangles };
}

export function createKeychain3mf(parts) {
  if (!Array.isArray(parts) || parts.length === 0) {
    throw new Error("Es gibt keine Bauteile für den 3MF-Export.");
  }
  const colors = [...new Set(parts.map((part) => String(part.color ?? "").toUpperCase()))];
  if (colors.some((color) => !/^#[0-9A-F]{6}$/.test(color))) {
    throw new Error("Ein Bauteil hat keine gültige 3MF-Farbe.");
  }
  const colorIndices = new Map(colors.map((color, index) => [color, index]));
  const objects = [];
  const buildItems = [];

  parts.forEach((part, index) => {
    const objectId = index + 2;
    const colorIndex = colorIndices.get(String(part.color).toUpperCase());
    const { vertices, triangles } = geometryTriangles(part.geometry);
    objects.push(`<object id="${objectId}" name="${xmlEscape(part.name || `Bauteil ${index + 1}`)}" type="model" pid="1" pindex="${colorIndex}"><mesh><vertices>${vertices.join("")}</vertices><triangles>${triangles.join("")}</triangles></mesh></object>`);
    buildItems.push(`<item objectid="${objectId}"/>`);
  });

  const materialItems = colors.map((color, index) => `<base name="Material ${index + 1}" displaycolor="${color}FF"/>`).join("");
  const model = `<?xml version="1.0" encoding="UTF-8"?>
<model xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" unit="millimeter" xml:lang="en">
  <metadata name="Application">Formen erstellen</metadata>
  <resources><basematerials id="1">${materialItems}</basematerials>${objects.join("")}</resources>
  <build>${buildItems.join("")}</build>
</model>`;
  const relationships = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>`;
  const contentTypes = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
</Types>`;

  return zipSync({
    "[Content_Types].xml": strToU8(contentTypes),
    "_rels/.rels": strToU8(relationships),
    "3D/3dmodel.model": strToU8(model)
  });
}
