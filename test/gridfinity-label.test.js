import test from "node:test";
import assert from "node:assert/strict";
import { getGridfinityLabelLayout, getGridfinityScoopCornerPaths } from "../src/gridfinity-label.js";

const box = { shape: "container", width: 41.5, depth: 41.5, height: 40, base: 2, wall: 2 };

test("Gridfinity label layout creates a rounded scoop and a shallow label recess", () => {
  const layout = getGridfinityLabelLayout(box);
  assert.equal(layout.scoop.radius, layout.scoop.depth);
  assert.ok(layout.scoop.wallSkin >= 1.5);
  assert.ok(layout.scoop.wallSkin <= box.wall - 0.3);
  assert.ok(layout.scoop.depth <= 12);
  assert.equal(layout.scoop.width, box.width);
  assert.equal(layout.panel.width, box.width - 2 * (box.wall + 0.02));
  assert.equal(layout.panel.height, 13);
  assert.equal(layout.panel.centerCoord, layout.wall.innerCoord + layout.wall.inwardSign * 6.5);
  assert.ok(Math.abs((layout.panel.width - layout.panel.innerWidth) / 2 - layout.panel.depth) < 1e-8);
  assert.ok(Math.abs((layout.panel.height - layout.panel.innerHeight) / 2 - layout.panel.depth) < 1e-8);
  assert.ok(layout.panel.bottomZ > box.base);
  assert.equal(layout.panel.centerCoord, layout.wall.innerCoord + layout.wall.inwardSign * layout.panel.height / 2);
  assert.equal(layout.panel.surfaceZ, box.height);
  assert.equal(layout.text, undefined);
});

test("scoop keeps a stronger wall skin while still cutting into thinner walls", () => {
  const thinWall = { ...box, wall: 1.2 };
  const layout = getGridfinityLabelLayout(thinWall);
  assert.ok(layout.scoop.wallSkin <= thinWall.wall - 0.3);
  assert.ok(layout.scoop.wallSkin >= thinWall.wall * 0.75);
});

test("label support overlaps the intact wall skin on every selected side", () => {
  for (const wall of ["front", "back", "left", "right"]) {
    const layout = getGridfinityLabelLayout(box, "", 0, wall);
    const scoopCutEdge = layout.wall.outerCoord + layout.wall.inwardSign * layout.scoop.wallSkin;
    const overlap = (scoopCutEdge - layout.supportWallCoord) * layout.wall.inwardSign;
    const supportDepth = (layout.supportWallCoord - layout.wall.outerCoord) * layout.wall.inwardSign;
    assert.ok(Math.abs(overlap - 0.5) < 1e-8);
    assert.ok(supportDepth > 0 && supportDepth < box.wall);
  }
});

test("label surface extends 13 mm into a narrow gridfinity box", () => {
  const layout = getGridfinityLabelLayout({ ...box, width: 13.5, depth: 13.5 });
  assert.equal(layout.panel.height, 13);
  assert.equal(layout.panel.centerCoord, layout.wall.innerCoord + 6.5);
  assert.equal(layout.panel.bottomZ, box.height - 13);
});

test("scoop and label span the selected wall length on all four sides", () => {
  const rectangularBox = { ...box, width: 83.5, depth: 41.5 };
  const front = getGridfinityLabelLayout(rectangularBox, "", 0, "front");
  const right = getGridfinityLabelLayout(rectangularBox, "", 0, "right");
  assert.equal(front.scoop.width, rectangularBox.width);
  assert.equal(right.scoop.width, rectangularBox.depth);
  for (const wall of ["front", "back", "left", "right"]) {
    const layout = getGridfinityLabelLayout(rectangularBox, "", 0, wall);
    assert.equal(layout.wall.axis, wall === "front" || wall === "back" ? "x" : "y");
    assert.equal(layout.panel.width, layout.wall.wallLength - 2 * (rectangularBox.wall + 0.02));
  }
});

test("scoop spans wall-to-wall independent of corner radius on long and short sides", () => {
  const rectangularBox = { ...box, width: 83.5, depth: 41.5 };
  for (const wall of ["front", "right"]) {
    const sharp = getGridfinityLabelLayout(rectangularBox, "", 0, wall);
    const rounded = getGridfinityLabelLayout(rectangularBox, "", 3.5, wall);
    assert.equal(sharp.scoop.width, rounded.wall.wallLength);
    assert.equal(rounded.scoop.width, rounded.wall.wallLength);
    assert.equal(rounded.panel.width, rounded.wall.wallLength - 2 * (3.5 + 0.02));
  }
});

test("rounded scoop paths follow the selected wall corners into adjacent walls", () => {
  const edges = [
    "vertical-front-left",
    "vertical-front-right",
    "vertical-back-left",
    "vertical-back-right"
  ];
  const expected = {
    front: ["vertical-front-left", "vertical-front-right"],
    back: ["vertical-back-left", "vertical-back-right"],
    left: ["vertical-front-left", "vertical-back-left"],
    right: ["vertical-front-right", "vertical-back-right"]
  };
  const outerSkin = 1.3;
  for (const wall of Object.keys(expected)) {
    const paths = getGridfinityScoopCornerPaths(box, wall, 3.5, edges, outerSkin);
    assert.deepEqual(paths.map(({ edge }) => edge), expected[wall]);
    for (const path of paths) {
      assert.equal(path.radius, 2.2);
      for (const angle of [path.start, path.end]) {
        const x = path.x + path.radius * Math.cos(angle);
        const y = path.y + path.radius * Math.sin(angle);
        assert.ok(Math.abs(Math.hypot(x - path.x, y - path.y) - path.radius) < 1e-8);
      }
    }
  }
  const frontLeft = getGridfinityScoopCornerPaths(box, "front", 3.5, edges, outerSkin)[0];
  const frontLeftStartY = frontLeft.y + frontLeft.radius * Math.sin(frontLeft.start);
  assert.ok(Math.abs(frontLeftStartY + box.depth / 2 - outerSkin) < 1e-8);
  const frontLeftEndX = frontLeft.x + frontLeft.radius * Math.cos(frontLeft.end);
  assert.ok(Math.abs(frontLeftEndX + box.width / 2 - outerSkin) < 1e-8);
  assert.equal(getGridfinityScoopCornerPaths(box, "front", 3.5, ["vertical-front-left"], outerSkin).length, 1);
  assert.deepEqual(getGridfinityScoopCornerPaths(box, "front", outerSkin, edges, outerSkin), []);
});

test("label panel leaves clearance for the rounded side-wall corners", () => {
  const layout = getGridfinityLabelLayout({ ...box, width: 83.5, depth: 41.5 }, "", 3.5);
  assert.equal(layout.panel.width, layout.wall.wallLength - 2 * (3.5 + 0.02));
});

test("label text is normalized and fitted as printable block pixels", () => {
  const layout = getGridfinityLabelLayout(box, "m3 ä");
  assert.equal(layout.text.value, "M3 AE");
  assert.ok(layout.text.pixelSize >= 0.5);
  assert.ok(layout.text.runs.length > 0);
  assert.ok(getGridfinityLabelLayout({ ...box, width: 13.5, depth: 13.5 }, "M").text.pixelSize >= 0.5);
  assert.throws(() => getGridfinityLabelLayout({ ...box, width: 13.5, depth: 13.5 }, "M3 AE"), /Text kürzen/);
  assert.throws(() => getGridfinityLabelLayout(box, "TOO LONG LABEL"), /Text kürzen/);
  assert.throws(() => getGridfinityLabelLayout(box, "M3!"), /unterstützen/);
});

test("small box and excessive corner radius report when the grip and label do not fit", () => {
  assert.throws(() => getGridfinityLabelLayout({ ...box, height: 12 }), /zu klein/);
  const narrow = getGridfinityLabelLayout({ ...box, width: 13.5, wall: 3 }, "", 3.1);
  assert.equal(narrow.scoop.width, 13.5);
  assert.throws(() => getGridfinityLabelLayout(box, "", 20), /zu klein/);
  assert.throws(() => getGridfinityLabelLayout(box, "M3", 18), /Text kürzen/);
});
