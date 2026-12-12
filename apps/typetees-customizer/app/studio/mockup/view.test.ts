import { describe, expect, it } from "vitest";
import { sampleView } from "./test-fixtures";
import { MockupViewError, parseMockupView, surfaceWindow, viewAssetKeys } from "./view";

describe("parseMockupView", () => {
  it("accepts a valid view and fills defaults", () => {
    const v = parseMockupView(sampleView({ output: undefined }));
    expect(v.surfaces[0].uv.box).toEqual({ x: 16, y: 8, width: 32, height: 32 });
    expect(v.output).toEqual({ size: 2048, format: "jpeg", quality: 90 });
    expect(v.sides.map((s) => s.mirror)).toEqual([false, true]);
  });

  it("rejects the wrong version", () => {
    expect(() => parseMockupView(sampleView({ version: 2 }))).toThrow(MockupViewError);
  });

  it("rejects a UV box outside the canvas", () => {
    const view = sampleView();
    view.surfaces[0].uv.box = { x: 40, y: 8, width: 32, height: 32 };
    expect(() => parseMockupView(view)).toThrow(/inside the canvas/);
  });

  it("rejects asset paths that climb out of the package", () => {
    expect(() => parseMockupView(sampleView({ background: "views/../secret.png" }))).toThrow(/\.\./);
    expect(() => parseMockupView(sampleView({ background: "../secret.png" }))).toThrow(MockupViewError);
    expect(() => parseMockupView(sampleView({ background: "/etc/passwd" }))).toThrow(MockupViewError);
  });

  it("rejects duplicate keys and unknown surfaces in sides", () => {
    const dup = sampleView();
    dup.surfaces.push({ ...dup.surfaces[0] });
    expect(() => parseMockupView(dup)).toThrow(/duplicate/);
    expect(() => parseMockupView(sampleView({ sides: [{ key: "a", mirror: false, windowMm: { nope: { x: 1 } } }] }))).toThrow(/unknown surface/);
  });

  it("rejects a curves LUT of the wrong length", () => {
    expect(() => parseMockupView(sampleView({ curvesLut: [0, 1, 2] }))).toThrow(/256/);
  });

  it("requires provenance", () => {
    expect(() => parseMockupView(sampleView({ provenance: { source: "", license: "x" } }))).toThrow(/provenance/);
  });

  it("applies side window overrides", () => {
    const v = parseMockupView(sampleView());
    expect(surfaceWindow(v.surfaces[0], v.sides[1])).toEqual({ x: 50, y: 0, w: 50, h: 50 });
    expect(surfaceWindow(v.surfaces[0], v.sides[0])).toEqual({ x: 0, y: 0, w: 50, h: 50 });
  });

  it("lists every asset once", () => {
    expect(viewAssetKeys(parseMockupView(sampleView()))).toEqual([
      "background.png",
      "design-mask.png",
      "fill-handle.png",
      "highlights.png",
      "shading.png",
      "uv.bin",
    ]);
  });
});
