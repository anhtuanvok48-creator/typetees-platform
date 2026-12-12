// Shared fixtures for the mockup engine tests.

export function sampleView(over: Record<string, unknown> = {}) {
  return {
    version: 1,
    key: "mug-front",
    label: "Mug front",
    kind: "angled",
    canvas: { width: 64, height: 48 },
    background: "background.png",
    highlights: "highlights.png",
    colourFills: [{ key: "handle", mask: "fill-handle.png", defaultColour: "#ffffff" }],
    surfaces: [
      {
        key: "wrap",
        printAreaKey: "wrap",
        windowMm: { x: 0, y: 0, w: 50, h: 50 },
        fit: "width",
        artboard: { width: 32, height: 32 },
        uv: { asset: "uv.bin", box: { x: 16, y: 8, width: 32, height: 32 } },
        mask: "design-mask.png",
        shading: { asset: "shading.png", clipToArtwork: true },
      },
    ],
    subjectBox: [10, 4, 54, 44],
    sides: [
      { key: "left-panel", mirror: false },
      { key: "right-panel", mirror: true, windowMm: { wrap: { x: 50 } } },
    ],
    output: { size: 256, format: "jpeg", quality: 90 },
    provenance: { source: "test", license: "test" },
    ...over,
  };
}
