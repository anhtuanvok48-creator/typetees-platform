"""Typetees Studio pilot (not production code): turn one Mockups Design mug PSD into a render package.

Offline, one-time step per mockup view. Reads the PSD (never writes to it) and
writes a private template package that a renderer can use without Photoshop:

  background.png   canvas with the design stack hidden (mug, scene, shadows)
  shading.png      the 'Shadows' layer (multiplied over the artwork)
  highlights.png   the 'Highlights' layer (screened over everything)
  design-mask.png  the 'Design' group mask (where artwork may appear)
  uv.bin           Uint16 pairs (u, v) per pixel of the warp box; 65535 = no artwork
  template.json    sizes, warp box, fitted cylinder parameters, curves LUT

The smart object uses Photoshop's 'warpCylinder' warp, whose parameters are not
documented. We fit a cylinder model to it: the default artwork inside the
smart object is warped by our model and compared with the pixels Photoshop
rendered for that layer. The fit residual is reported in template.json.

Template fixes (Milestone 1.2, see docs/typetees-studio/MOCKUP_TEMPLATE_FIX_REPORT.md):

  * Limb fade. Near the left and right silhouette of the cylinder the surface
    turns away from the camera, and one canvas pixel covers 4-5x more artwork
    than at the centre (measured from the UV map: the u bands below/above
    LIMB_FADE). Artwork there is point-sampled into slivers and, at the very
    edge, single cells that collapse a whole u range. The design mask fades the
    artwork out across that band, so a neighbouring panel cannot show up as a
    thin line along the edge. Scale and position of the artwork are unchanged.
  * Handle mask. The handle is the Mug fill mask minus the UV-mapped body, but
    the body's edge is jagged row to row (up to ~16 px), so strips of the body
    silhouette were left in the handle mask and tinted by the handle colour.
    The mask is now opened (thin strips removed) and only the handle component
    is kept.

Usage:
  python -I extract_mug_template.py <psd> <out_dir>            full extraction
  python -I extract_mug_template.py --repair <psd> <out_dir>   rewrite only the
      design mask and the colour fill masks of an existing package (keeps its
      uv.bin, so the warp fit is untouched)
"""
import io
import json
import os
import sys

import numpy as np
from PIL import Image
from psd_tools import PSDImage
from scipy.optimize import minimize


def conv(v):
    if hasattr(v, "items"):
        return {(k.decode() if isinstance(k, bytes) else str(k)).strip(): conv(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)) or type(v).__name__ == "List":
        return [conv(x) for x in v]
    if type(v).__name__ == "Enumerated":
        return v.enum.decode() if isinstance(v.enum, bytes) else str(v.enum)
    if hasattr(v, "value"):
        return conv(v.value)
    return v


# ---------------------------------------------------------------- warp model
def cylinder_forward(u, v, quad, theta0, bulge_top, bulge_bottom):
    """Map artwork coords (u, v) in [0,1] to canvas pixels.

    quad = TL, TR, BR, BL corners of the placed artwork (Photoshop's
    nonAffineTransform). Horizontal position follows sin(theta) so the
    artwork compresses toward the mug's edges; the top and bottom edges bow
    along the side direction by bulge_* pixels at the centre (ellipse arcs).
    """
    tl, tr, br, bl = quad
    theta = theta0 * (2 * u - 1)
    s = 0.5 * (np.sin(theta) / np.sin(theta0) + 1)
    bow = (np.cos(theta) - np.cos(theta0)) / (1 - np.cos(theta0))
    s3 = s[..., None]
    v3 = v[..., None]
    top = tl * (1 - s3) + tr * s3
    bot = bl * (1 - s3) + br * s3
    p = top * (1 - v3) + bot * v3
    side_left = bl - tl
    side_right = br - tr
    side = side_left * (1 - s3) + side_right * s3
    side = side / np.linalg.norm(side, axis=-1, keepdims=True)
    amount = (bulge_top * (1 - v) + bulge_bottom * v) * bow
    return p + side * amount[..., None]


GRID_X, GRID_Y = 5, 4


def correction(u, v, grid):
    """Smooth residual offset (pixels) interpolated from a small control grid."""
    from scipy.ndimage import map_coordinates
    coords = [np.clip(v, 0, 1) * (GRID_Y - 1), np.clip(u, 0, 1) * (GRID_X - 1)]
    dx = map_coordinates(grid[..., 0], coords, order=1, mode="nearest")
    dy = map_coordinates(grid[..., 1], coords, order=1, mode="nearest")
    return np.stack([dx, dy], axis=-1)


def model_forward(u, v, model):
    p = cylinder_forward(u, v, model["quad"], *model["cylinder"])
    if model.get("grid") is not None:
        p = p + correction(u, v, model["grid"])
    return p


def sample_bilinear(img, x, y):
    h, w = img.shape[:2]
    x = np.clip(x, 0, w - 1.001)
    y = np.clip(y, 0, h - 1.001)
    x0 = np.floor(x).astype(np.int64)
    y0 = np.floor(y).astype(np.int64)
    fx = (x - x0)[..., None]
    fy = (y - y0)[..., None]
    a = img[y0, x0]
    b = img[y0, x0 + 1]
    c = img[y0 + 1, x0]
    d = img[y0 + 1, x0 + 1]
    return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy


def fit_cylinder(so_rgba, layer_rgba, layer_off, quad):
    """Fit theta0 and the two bulges by matching Photoshop's rendered layer."""
    sh, sw = so_rgba.shape[:2]
    step = 6
    vs, us = np.mgrid[0:sh:step, 0:sw:step]
    src = so_rgba[vs, us].astype(np.float32) / 255
    keep = src[..., 3] > 0.9
    u = (us[keep] + 0.5) / sw
    v = (vs[keep] + 0.5) / sh
    src_rgb = src[keep][:, :3]
    lay = layer_rgba.astype(np.float32) / 255

    def loss(params):
        theta0, bt, bb = params
        if not (0.05 < theta0 < 3.1):
            return 10.0
        p = cylinder_forward(u, v, quad, theta0, bt, bb)
        got = sample_bilinear(lay, p[:, 0] - layer_off[0], p[:, 1] - layer_off[1])
        # Photoshop's layer pixels are already composited with alpha; compare
        # colour where the layer is opaque and penalise missing coverage.
        err = np.abs(got[:, :3] - src_rgb).mean(axis=1) * got[:, 3] + (1 - got[:, 3])
        return float(err.mean())

    best = None
    for theta0 in np.linspace(0.4, 2.6, 12):
        for bulge in (0, 60, 120, 200):
            r = loss((theta0, bulge * 0.6, bulge))
            if best is None or r < best[0]:
                best = (r, (theta0, bulge * 0.6, bulge))
    res = minimize(loss, best[1], method="Nelder-Mead",
                   options={"xatol": 1e-3, "fatol": 1e-5, "maxiter": 600})
    return res.x, float(res.fun), best[0]


def refine_fit(so_rgba, layer_rgba, layer_off, quad, cylinder):
    """Least-squares refinement on blurred alpha, coarse to fine.

    Free parameters: theta0, both bulges, and an offset for each of the four
    quad corners (Photoshop insets the wrapped artwork inside the placed box).
    Returns the refined quad and cylinder parameters.
    """
    from scipy.ndimage import gaussian_filter
    from scipy.optimize import least_squares
    sh, sw = so_rgba.shape[:2]
    step = 8
    vs, us = np.mgrid[0:sh:step, 0:sw:step]
    u = ((us + 0.5) / sw).ravel()
    v = ((vs + 0.5) / sh).ravel()
    lo = np.concatenate([[0.1, -600, -600], np.full(8, -250.0)])
    hi = np.concatenate([[3.1, 600, 600], np.full(8, 250.0)])
    scale = np.concatenate([[0.05, 20, 20], np.full(8, 20.0)])

    def stage(x, sigma, nfev):
        src_a = gaussian_filter(so_rgba[..., 3].astype(np.float32) / 255, sigma)
        lay_a = gaussian_filter(layer_rgba[..., 3].astype(np.float32) / 255, sigma)[..., None]
        target = src_a[vs, us].ravel()

        def resid(params):
            q = quad + params[3:].reshape(4, 2)
            p = cylinder_forward(u, v, q, *params[:3])
            got = sample_bilinear(lay_a, p[:, 0] - layer_off[0], p[:, 1] - layer_off[1])[:, 0]
            return got - target

        return least_squares(resid, np.clip(x, lo + 1e-6, hi - 1e-6), bounds=(lo, hi), method="trf",
                             x_scale=scale, max_nfev=nfev)

    # Repeated placeholder text has many local minima, so try several starts
    # at a heavy blur and keep the best before refining.
    starts = [np.concatenate([np.array(cylinder, dtype=np.float64), np.zeros(8)])]
    for theta0 in (1.2, 1.6):
        for bt, bb in ((0, 0), (100, 150), (250, 300), (-100, 150)):
            starts.append(np.concatenate([[theta0, bt, bb], np.zeros(8)]))
    trials = [stage(x0, 25, 80) for x0 in starts]
    res = min(trials, key=lambda r: r.cost)
    x = res.x
    for sigma in (10, 4, 2):
        res = stage(x, sigma, 200)
        x = res.x
    fitted_quad = quad + x[3:].reshape(4, 2)
    cyl = tuple(float(t) for t in x[:3])
    cyl_rms = float(np.sqrt(np.mean(res.fun ** 2)))

    # Bounded residual grid: absorbs what the simple cylinder model misses on
    # tilted views (at most 60 px anywhere).
    base = cylinder_forward(u, v, fitted_quad, *cyl)
    g = np.zeros(GRID_Y * GRID_X * 2)
    for sigma in (6, 2):
        src_a = gaussian_filter(so_rgba[..., 3].astype(np.float32) / 255, sigma)
        lay_a = gaussian_filter(layer_rgba[..., 3].astype(np.float32) / 255, sigma)[..., None]
        target = src_a[vs, us].ravel()

        def resid_grid(flat):
            p = base + correction(u, v, flat.reshape(GRID_Y, GRID_X, 2))
            got = sample_bilinear(lay_a, p[:, 0] - layer_off[0], p[:, 1] - layer_off[1])[:, 0]
            return np.concatenate([got - target, 0.002 * flat])

        r = least_squares(resid_grid, g, bounds=(-60, 60), method="trf", x_scale=10.0, max_nfev=60)
        g = r.x
    grid = g.reshape(GRID_Y, GRID_X, 2)
    grid_rms = float(np.sqrt(np.mean(r.fun[:-g.size] ** 2)))
    return fitted_quad, cyl, cyl_rms, grid, grid_rms


def invert_map(model, box):
    """Per-pixel (u, v) for the canvas box, by Newton iteration on the model."""
    x0, y0, x1, y1 = box
    ys, xs = np.mgrid[y0:y1, x0:x1]
    target = np.stack([xs + 0.5, ys + 0.5], axis=-1).astype(np.float64)
    tl, tr, br, bl = model["quad"]
    # Start from the inverse of the affine frame TL, TR, BL.
    m = np.stack([tr - tl, bl - tl], axis=1)
    minv = np.linalg.inv(m)
    uv = (target - tl) @ minv.T
    u, v = uv[..., 0], uv[..., 1]
    eps = 1e-4
    for _ in range(12):
        u = np.clip(u, -0.2, 1.2)
        v = np.clip(v, -0.2, 1.2)
        f = model_forward(u, v, model) - target
        fu = (model_forward(u + eps, v, model) - target - f) / eps
        fv = (model_forward(u, v + eps, model) - target - f) / eps
        det = fu[..., 0] * fv[..., 1] - fu[..., 1] * fv[..., 0]
        det = np.where(np.abs(det) < 1e-9, 1e-9, det)
        du = (f[..., 0] * fv[..., 1] - f[..., 1] * fv[..., 0]) / det
        dv = (fu[..., 0] * f[..., 1] - fu[..., 1] * f[..., 0]) / det
        u = u - du
        v = v - dv
    final = model_forward(np.clip(u, 0, 1), np.clip(v, 0, 1), model) - target
    ok = (u >= 0) & (u <= 1) & (v >= 0) & (v <= 1) & (np.linalg.norm(final, axis=-1) < 0.75)
    return u, v, ok


# ---------------------------------------------------------------- template fixes

# u bands (fraction of the artboard width) where the artwork fades out at the
# cylinder limbs: fully visible between 0.095 and 0.905, hidden below 0.065 and
# above 0.935. On all four MD1231 views the foreshortening reaches 1/4 of the
# centre value at u ~0.09 / ~0.91 (see the fix report).
LIMB_FADE = (0.065, 0.095, 0.905, 0.935)

HANDLE_OPEN_RADIUS = 8      # px: strips narrower than ~17 px are not handle
HANDLE_MIN_SHARE = 0.25     # keep components at least this share of the largest


def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def limb_fade(u, ok):
    """Artwork opacity per UV cell: 1 on the face of the cylinder, 0 at the limbs."""
    a0, a1, b1, b0 = LIMB_FADE
    fade = smoothstep(a0, a1, u) * (1.0 - smoothstep(b1, b0, u))
    return np.where(ok, fade, 0.0)


def apply_limb_fade(mask, u, ok, box):
    """mask: float32 [0, 1], full canvas. Returns a copy faded inside the UV box."""
    out = mask.copy()
    x0, y0, x1, y1 = box
    region = out[y0:y1, x0:x1]
    out[y0:y1, x0:x1] = np.where(ok, region * limb_fade(u, ok), region)
    return out


def disk(r):
    yy, xx = np.mgrid[-r:r + 1, -r:r + 1]
    return xx * xx + yy * yy <= r * r


def handle_mask(mug_m, inside_m, body_ok, box, size):
    """Mug silhouette minus the printable body and the inside, without body-edge strips."""
    from scipy.ndimage import binary_dilation, binary_opening, gaussian_filter, label

    body = np.zeros((size[1], size[0]), bool)
    x0, y0, x1, y1 = box
    body[y0:y1, x0:x1] = body_ok
    body = binary_dilation(body, iterations=6)
    handle = mug_m * (1 - gaussian_filter(body.astype(np.float32), 1.5))
    if inside_m is not None:
        handle *= 1 - inside_m
    handle = np.where(handle > 0.02, handle, 0)

    # Remove strips along the body silhouette: open, keep the big component(s),
    # then grow back so the handle keeps its own soft edge.
    se = disk(HANDLE_OPEN_RADIUS)
    opened = binary_opening(handle > 0.02, structure=se)
    lab, n = label(opened)
    if n == 0:
        return handle * 0
    sizes = np.bincount(lab.ravel())[1:]
    keep = np.isin(lab, np.nonzero(sizes >= HANDLE_MIN_SHARE * sizes.max())[0] + 1)
    keep = binary_dilation(binary_dilation(keep, structure=se), iterations=2)
    return handle * keep


def read_fill_mask(layers, size, name):
    l = next((x for x in layers if x.kind == "solidcolorfill" and x.name == name), None)
    if l is None or not l.mask:
        return None
    m = Image.new("L", size, l.mask.background_color)
    m.paste(l.mask.topil(), (l.mask.left, l.mask.top))
    return np.array(m).astype(np.float32) / 255


def read_design_mask(design_group, size):
    mask = Image.new("L", size, design_group.mask.background_color if design_group.mask else 255)
    if design_group.mask:
        mask.paste(design_group.mask.topil(), (design_group.mask.left, design_group.mask.top))
    return np.array(mask).astype(np.float32) / 255


def write_masks(layers, design_group, size, u, ok, box, out_dir):
    """design-mask.png (with limb fade), fill-inside.png and fill-handle.png."""
    to_png = lambda a: Image.fromarray((np.clip(a, 0, 1) * 255).round().astype(np.uint8))
    to_png(apply_limb_fade(read_design_mask(design_group, size), u, ok, box)).save(os.path.join(out_dir, "design-mask.png"))
    mug_m = read_fill_mask(layers, size, "Mug")
    inside_m = read_fill_mask(layers, size, "Inside")
    if inside_m is not None:
        to_png(inside_m).save(os.path.join(out_dir, "fill-inside.png"))
    if mug_m is not None:
        to_png(handle_mask(mug_m, inside_m, ok, box, size)).save(os.path.join(out_dir, "fill-handle.png"))


def repair(psd_path, out_dir):
    """Rewrites only the masks of an existing package, from the PSD and its uv.bin."""
    psd = PSDImage.open(psd_path)
    size = (psd.width, psd.height)
    layers = list(psd.descendants())
    so_layer = next(l for l in layers if l.name == "Design" and l.kind == "smartobject" and l.is_visible())
    with open(os.path.join(out_dir, "view.json")) as f:
        b = json.load(f)["surfaces"][0]["uv"]["box"]
    box = (b["x"], b["y"], b["x"] + b["width"], b["y"] + b["height"])
    raw = np.fromfile(os.path.join(out_dir, "uv.bin"), "<u2").reshape(b["height"], b["width"], 2)
    ok = raw[..., 0] != 65535
    u = np.where(ok, raw[..., 0] / 65534.0, 0.0)
    write_masks(layers, so_layer.parent, size, u, ok, box, out_dir)
    print(json.dumps({"repaired": out_dir, "limbFade": LIMB_FADE}))


# ---------------------------------------------------------------- curves
def curves_lut(points_out_in):
    """Photoshop stores curve points as (output, input). Monotone cubic LUT."""
    from scipy.interpolate import PchipInterpolator
    pts = sorted((p[1], p[0]) for p in points_out_in)
    xs, ys = zip(*pts)
    f = PchipInterpolator(xs, ys)
    return [int(round(min(255, max(0, float(f(i)))))) for i in range(256)]


def full_canvas(img, off, size):
    canvas = Image.new("RGBA", size, (0, 0, 0, 0))
    canvas.paste(img, off)
    return canvas


def main(psd_path, out_dir):
    os.makedirs(out_dir, exist_ok=True)
    psd = PSDImage.open(psd_path)
    size = (psd.width, psd.height)
    layers = list(psd.descendants())

    def visible_named(name, kind=None):
        for l in layers:
            if l.name == name and l.is_visible() and (kind is None or l.kind == kind):
                return l
        raise SystemExit(f"layer {name!r} not found")

    so_layer = visible_named("Design", "smartobject")
    design_group = so_layer.parent
    shading = next(l for l in design_group if l.name == "Shadows")
    highlights = visible_named("Highlights", "pixel")
    mockup_group = next(l for l in layers if l.kind == "group" and l.name == "Mockup")
    curves = next((l for l in layers if l.kind == "curves" and l.is_visible()), None)

    placed = conv(so_layer.tagged_blocks.get_data(b"SoLd").data)
    warp_style = placed["warp"]["warpStyle"]
    q = placed["nonAffineTransform"]
    quad = np.array([[q[0], q[1]], [q[2], q[3]], [q[4], q[5]], [q[6], q[7]]], dtype=np.float64)
    art_w, art_h = int(placed["Sz"]["Wdth"]), int(placed["Sz"]["Hght"])

    so_psd = PSDImage.open(io.BytesIO(so_layer.smart_object.data))
    so_rgba = np.array(so_psd.composite().convert("RGBA"))
    layer_img = so_layer.topil().convert("RGBA")
    layer_rgba = np.array(layer_img)
    layer_off = (so_layer.bbox[0], so_layer.bbox[1])

    params, residual, coarse = fit_cylinder(so_rgba, layer_rgba, layer_off, quad)
    theta0, bt, bb = (float(x) for x in params)
    placed_quad = quad
    quad, (theta0, bt, bb), alpha_rms, grid, grid_rms = refine_fit(so_rgba, layer_rgba, layer_off, quad, (theta0, bt, bb))

    # Warp box: the placed quad's bounds plus the bulge, clipped to canvas.
    pad = int(max(abs(bt), abs(bb))) + 70
    box = (
        max(0, int(np.floor(quad[:, 0].min())) - pad),
        max(0, int(np.floor(quad[:, 1].min())) - pad),
        min(size[0], int(np.ceil(quad[:, 0].max())) + pad),
        min(size[1], int(np.ceil(quad[:, 1].max())) + pad),
    )
    u, v, ok = invert_map({"quad": quad, "cylinder": (theta0, bt, bb), "grid": grid}, box)
    uv = np.stack([np.where(ok, np.round(u * 65534), 65535), np.where(ok, np.round(v * 65534), 65535)], axis=-1)
    uv.astype("<u2").tofile(os.path.join(out_dir, "uv.bin"))

    # Background: everything with the design stack hidden.
    hidden = [mockup_group] + [l for l in layers if l.name == "Delete this layer"]
    for l in hidden:
        l.visible = False
    background = psd.composite(force=True).convert("RGB")
    for l in hidden:
        l.visible = True
    background.save(os.path.join(out_dir, "background.png"))

    full_canvas(shading.topil().convert("RGBA"), (shading.bbox[0], shading.bbox[1]), size).save(
        os.path.join(out_dir, "shading.png"))
    full_canvas(highlights.topil().convert("RGBA"), (highlights.bbox[0], highlights.bbox[1]), size).save(
        os.path.join(out_dir, "highlights.png"))


    # The pack's own placeholder artwork, kept only to check the renderer
    # against the creator's preview JPG.
    Image.fromarray(so_rgba).save(os.path.join(out_dir, "calibration-artwork.png"))
    mug_fill = next((l for l in layers if l.kind == "solidcolorfill" and l.name == "Mug"), None)
    subject = list(mug_fill.mask.bbox) if mug_fill is not None and mug_fill.mask else list(box)

    # Design mask (with limb fade) and two-tone colour masks: the pack masks
    # the inside, but not the handle, which is derived (see handle_mask).
    write_masks(layers, design_group, size, np.where(ok, u, 0.0), ok, box, out_dir)

    lut = None
    if curves is not None:
        lut = curves_lut(curves.data.data[0])

    meta = {
        "source": os.path.basename(psd_path),
        "canvas": {"width": size[0], "height": size[1]},
        "artwork": {"width": art_w, "height": art_h, "aspect": art_w / art_h},
        "warp": {
            "photoshopStyle": warp_style,
            "model": "cylinder-fit + bounded residual grid",
            "quad": quad.round(2).tolist(),
            "theta0": theta0,
            "wrapDegrees": float(np.degrees(2 * theta0)),
            "bulgeTop": bt,
            "bulgeBottom": bb,
            "fitResidual": residual,
            "coarseResidual": coarse,
            "placedQuad": placed_quad.round(2).tolist(),
            "alphaRms": alpha_rms,
            "residualGrid": grid.round(2).tolist(),
            "residualGridMaxPx": float(np.abs(grid).max()),
            "alphaRmsWithGrid": grid_rms,
        },
        "subjectBox": subject,
        "uvBox": {"x": box[0], "y": box[1], "width": box[2] - box[0], "height": box[3] - box[1]},
        "stack": [
            "background",
            "artwork (normal, clipped by design-mask)",
            "shading (multiply, clipped to artwork alpha)",
            "highlights (screen)",
            "curves (master)",
        ],
        "curvesLut": lut,
        "ignoredAdjustments": ["Color and vibrance 1 (vibrance +3, saturation +3)"],
    }
    with open(os.path.join(out_dir, "template.json"), "w") as f:
        json.dump(meta, f, indent=2)

    # View config in the app's mockup-engine format (app/studio/mockup/view.ts).
    # The mm windows are the Daily Mood Club mug mapping (11 oz, 225 x 96.4 mm
    # wrap, ~129 mm visible); see MUG_MOCKUP_PILOT.md §2.4 for the assumption.
    view_key = os.path.splitext(os.path.basename(psd_path))[0].lower().replace("_", "-")
    fills = []
    if os.path.exists(os.path.join(out_dir, "fill-inside.png")):
        fills.append({"key": "inside", "mask": "fill-inside.png", "defaultColour": "#ffffff"})
    if os.path.exists(os.path.join(out_dir, "fill-handle.png")):
        fills.append({"key": "handle", "mask": "fill-handle.png", "defaultColour": "#ffffff"})
    view = {
        "version": 1,
        "key": view_key,
        "label": view_key,
        "kind": "angled",
        "canvas": meta["canvas"],
        "background": "background.png",
        "highlights": "highlights.png",
        "colourFills": fills,
        "surfaces": [{
            "key": "wrap",
            "printAreaKey": "wrap",
            "windowMm": {"x": 0, "y": 0, "w": 129, "h": 96.4},
            "fit": "width",
            "artboard": {"width": art_w, "height": art_h},
            "uv": {"asset": "uv.bin", "box": meta["uvBox"]},
            "mask": "design-mask.png",
            "shading": {"asset": "shading.png", "clipToArtwork": True},
        }],
        "curvesLut": lut,
        "subjectBox": [int(x) for x in subject],
        "sides": [
            {"key": "left-panel", "mirror": False},
            {"key": "right-panel", "mirror": True, "windowMm": {"wrap": {"x": 96}}},
        ],
        "output": {"size": 2048, "format": "jpeg", "quality": 90},
        "provenance": {
            "source": "Mockups Design, Glossy White Ceramic Mug (MD1231), " + os.path.basename(psd_path),
            "license": "https://mockups-design.com/license/",
            "fit": {"model": meta["warp"]["model"], "alphaRms": round(grid_rms, 4)},
        },
    }
    with open(os.path.join(out_dir, "view.json"), "w") as f:
        json.dump(view, f, indent=2)
    print(json.dumps({k: meta[k] for k in ("source", "warp", "uvBox")}, indent=2))


if __name__ == "__main__":
    if sys.argv[1] == "--repair":
        repair(sys.argv[2], sys.argv[3])
    else:
        main(sys.argv[1], sys.argv[2])
