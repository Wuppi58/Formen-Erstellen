import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { strFromU8, unzipSync } from "fflate";
import { createKeychain3mf } from "../src/keychain-3mf.js";

test("creates a 3MF archive with separate colored, closed parts", () => {
  const geometry = new THREE.BoxGeometry(10, 8, 3);
  const file = createKeychain3mf([
    { name: "Grundform & Öse", color: "#78b89a", geometry },
    { name: "Text", color: "#235c49", geometry }
  ]);
  const archive = unzipSync(file);
  const model = strFromU8(archive["3D/3dmodel.model"]);

  assert.ok(archive["[Content_Types].xml"]);
  assert.ok(archive["_rels/.rels"]);
  assert.match(model, /unit="millimeter"/);
  assert.match(model, /displaycolor="#78B89AFF"/);
  assert.match(model, /displaycolor="#235C49FF"/);
  assert.match(model, /name="Grundform &amp; Öse"/);
  assert.equal((model.match(/<object /g) ?? []).length, 2);
  assert.equal((model.match(/<item objectid=/g) ?? []).length, 2);
  assert.equal((model.match(/<vertex /g) ?? []).length, 16);
  assert.equal((model.match(/<triangle /g) ?? []).length, 24);
  geometry.dispose();
});

test("rejects empty or invalid 3MF parts", () => {
  assert.throws(() => createKeychain3mf([]), /keine Bauteile/);
  assert.throws(() => createKeychain3mf([{ color: "red", geometry: new THREE.BoxGeometry() }]), /gültige 3MF-Farbe/);
  assert.throws(() => createKeychain3mf([{ color: "#ffffff", geometry: new THREE.BufferGeometry() }]), /keine Dreiecke/);
});
