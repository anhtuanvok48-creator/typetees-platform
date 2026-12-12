# Free Mockup Asset Research

Status: research only. Nothing here was uploaded to Shopify, published, or added to production.
Date: 2026-12-12. Licenses were read on the sources' own pages on that date. Re-check before any launch, because free-asset licenses change.

## 1. Summary

- No free, clearly licensed pack covers the Hawaiian shirt pilot as specified (blank white camp collar shirt, front, back, angled, model front, model back, fabric detail, all from one pack). Every source checked fails at least one of: shirt type, view coverage, model photography, or license clarity.
- **Recommended for the Hawaiian pilot: MockupNest "Free Short Sleeve Shirt Mockup"** (section 4). It has the clearest license of every source (no account, no attribution, explicitly allows print-on-demand product photos), a 4500×3000 PSD with a smart object, and an isolated shadow layer that suits automated rendering. It covers only the front view and the shirt has a chest pocket. Missing views are listed in section 4.2.
- For mug, tumbler and skateboard stickers, **Mockups Design** packs are good and were downloaded. Phone case and AirPods case have no free option that is both clearly licensed and downloadable without an account.
- Four packs were downloaded into `brand/mockup-assets/` (about 490 MB). They are git-ignored. Both Mockups Design and MockupNest forbid redistributing the PSD files, and pushing them to GitHub would count as redistribution.

## 2. How licenses were judged

An asset is eligible only if all of these hold:

1. Commercial use of the finished images is allowed in writing on the source's own license page.
2. The source is the original creator or the creator's own page, not a mirror.
3. No payment details, paid subscription, or trial is needed.
4. Nothing in the license blocks our use: rendering product photos from the template inside our own internal tool (Typetees Studio), with output used on our own store.

The fourth point matters because Studio will load a template and render artwork into it automatically. Some licenses forbid "imitating the working principles" of their products or building "mockup generators". Those are flagged as **automation risk** below. A template that the license allows us to use in an internal pipeline, without shipping the template to anyone, is marked "automation OK".

Note: no license here allows extracting the PSD layers into a public or customer-facing tool. Studio must keep source files server-side and private (private R2, as in `DATABASE_DESIGN.md`), and only publish flattened output images.

## 3. Sources checked

| Source | License page | Commercial | Attribution | Account needed | Redistribution of source | Automation in internal tool | Verdict |
|---|---|---|---|---|---|---|---|
| Mockups Design | https://mockups-design.com/license/ | Yes | No | No | Forbidden (PSD/TIF may not be shared, posted, or sold) | OK (no clause against it; only flattened output leaves the tool) | **Use** |
| MockupNest | https://mockupnest.com/license/ | Yes, incl. client work and "print-on-demand product photos, store listings" | No | No | Forbidden (no sharing/uploading the PSD, no reselling templates, no stock libraries, no AI training or look-alike mockups) | OK | **Use** |
| Unblast | https://unblast.com/license/ | Only for items by Unblast's own designers; others carry the author's license | Varies | No | Forbidden (no rehosting) | Depends on item | Use per item only, after checking the author |
| LS Graphics | https://www.ls.graphics/ (Terms) | Yes | No | **Yes (sign-in)** | Forbidden | **Risk**: terms forbid imitating or replicating the core principles of their products and derivative tools | Exclude |
| Mockup World | aggregator, no license of its own | n/a | n/a | n/a | n/a | n/a | Discovery only; each link judged at its source |
| Mockup Cloud | https://www.mockupcloud.com/license | Yes | No | **Yes (sign-in, checked 2026-12-12 on the iPhone 17 Pro case freebie)** | Forbidden | **Risk**: forbids imitating the work principles of their products | Exclude |
| Magnific (formerly Freepik) | free license | Yes | **Required** ("Designed by Magnific" + link) | Yes | Forbidden | Unclear | Exclude (attribution on every product photo is not workable) |
| Behance (individual creators) | per project | Varies | Varies | Yes (Adobe login) | Varies | Unclear | Exclude for now |
| newmockup.today (via Unblast) | FAQ | Yes | No | No | Unclear | Unclear | Exclude: page says the mockup was made with AI |
| mockupbee.com | n/a | n/a | n/a | n/a | n/a | n/a | Site returned HTTP 403; not assessed |
| Yellow Images, Design Cuts, Pacdora | paid | n/a | n/a | n/a | n/a | n/a | Exclude: paid or subscription |
| Pexels / Unsplash photos | free photo licenses | Yes | No | No | n/a | n/a | Exclude for model views: no blank white camp-collar shirt found, and no model releases, so implied-endorsement risk |

## 4. Hawaiian shirt pilot

### 4.1 Candidates

| Field | **MockupNest Free Short Sleeve Shirt** (recommended) | Unblast / newmockup.today Camp Collar Shirt | Behance "Button Down Shirt V.2 (1 free)" | Magnific "view-hawaiian-shirt-with-pattern" series |
|---|---|---|---|---|
| Download page | https://mockupnest.com/free-short-sleeve-shirt-mockup/ | https://unblast.com/short-sleeve-camp-collar-shirt-mockup/ | https://www.behance.net/gallery/135720591/Button-Down-Shirt-V2-Mockup-(1-free) | magnific.com (search "hawaiian shirt") |
| Creator / source | MockupNest (original) | newmockup.today (original), listed on Unblast | Dald Sgh (Behance) | Magnific |
| Format | PSD in ZIP (119 MB) | PSD | PSD | JPG / PSD |
| Resolution | 4500×3000 px | not verified | 300 DPI, px not stated | varies |
| Smart object | Yes | Yes | Yes | Some |
| Editable artwork area | Whole shirt surface via smart object | Shirt body | Shirt body | Mostly pre-patterned, not blank |
| Blank product | Yes, white | No: white with green collar and cuff trim | Yes | No, already patterned |
| Shirt type | Short-sleeve button-up **with chest pocket** | Camp collar, short sleeve | Oversized button-down | Hawaiian |
| Views | Front only, flat studio | Front only, beach scene | Front free; back only in paid full version | Mixed single shots |
| Model photography | No | No | No | Some |
| Shadow / background layers | Isolated shadow and background | Scene baked in | Basic | n/a |
| Commercial use | Yes, explicitly incl. POD product photos | Yes per FAQ | Standard commercial license | Yes with attribution |
| Attribution | No | No | No | **Required** |
| Redistribution | PSD may not be shared or resold | Unclear | Not allowed | Not allowed |
| Account needed | No | No | Adobe login | Yes |
| Automation OK | Yes | Unclear | Unclear | Unclear |
| Downloaded | **No** (see 4.3) | No | No | No |
| Verdict | **Recommend for engine proof** | Exclude (AI-made, trim colour, beach scene) | Exclude (login, back view paid) | Exclude (attribution, not blank) |

### 4.2 What the recommended pack does not cover

Against the six views in `HAWAIIAN_SHIRT_PILOT.md`:

| Pilot view | Covered by MockupNest pack? | Gap and proposed fill |
|---|---|---|
| flat-front (blank white, front) | Yes, with a chest pocket | Our product (PD 2254) has no pocket. The pocket can be painted out of the base image once, or the artwork can be rendered over it. Acceptable for an engine proof, not ideal for a live listing. |
| flat-back | **No** | No free clearly licensed back view found. Fill by photographing a blank sample shirt, or with a paid pack later. |
| hanger-angled | **No** | Same as above. |
| detail-badge / fabric detail | **No** | Best filled by our own macro photo of a printed sample. This is also the most honest view for print quality. |
| model-front | **No** | No free model photography with a release that covers product use. Needs our own shoot or a paid licensed pack. |
| model-back | **No** | Same as model-front. |

Also missing: a true camp (Cuban) collar. The MockupNest shirt has a standard point collar. This is visible on close inspection only.

Practical path: use the MockupNest front view to prove the Studio mockup engine (Milestone 1 in `IMPLEMENTATION_ROADMAP.md`). For the live pilot listing, plan a small photo shoot of one blank white sample (flat back, hanger angle, fabric macro, and model front/back with a signed model release). That covers every missing view, matches the real product, and avoids licensing questions entirely.

### 4.3 Download status

The MockupNest download button builds its file link in JavaScript after a form post, and I could not get a direct file URL from the page without running their scripts. Ryan can download it by hand in under a minute: open https://mockupnest.com/free-short-sleeve-shirt-mockup/, click the free download button, and save the ZIP into `brand/mockup-assets/hawaiian-shirt/mockupnest-free-short-sleeve-shirt/`.

## 5. Other categories

All Mockups Design entries share these fields: creator Mockups Design (original), PSD in ZIP with a JPG preview of each shot and a license PDF (`!MD_Licence.pdf`, `MD_Licence.pdf` or `license.pdf`), commercial use allowed, no attribution, no account, PSD redistribution forbidden, no model photography, automation OK, blank product (smart object starts empty or with a placeholder design).

### 5.1 Ceramic mug

| Field | **Mockups Design Glossy White Ceramic Mug** (downloaded) | MockupNest ceramic mugs (3 packs) | Mockup Cloud Minimal Ceramic Mug |
|---|---|---|---|
| Page | https://mockups-design.com/glossy-white-ceramic-mug-mockup/ | https://mockupnest.com/free-ceramic-mug-mockup-in-studio-light/ , /free-simple-mug-mockup/ , /free-ceramic-mug-mockup/ | via Mockup World |
| Files | MD1231_Clean_Mug_Mockup.zip (230 MB), 4 PSDs | 168 / 222 / 198 MB | PSD |
| Resolution | 4000×3000 (all 4 checked) | 4500×3000 | 6000×4000 |
| Smart object | Yes, wrap-around | Yes | Yes |
| Views | Front and angled | Studio front / angled | Single |
| Verdict | **Use** | Good backup, same clear license | Exclude (sign-in, automation clause) |

### 5.2 Insulated tumbler

| Field | **Mockups Design Free Tumbler** (downloaded) | Creatoom tumbler bottle (via Unblast) | Mockup Cloud Basic Tumbler |
|---|---|---|---|
| Page | https://mockups-design.com/free-tumbler-mockup/ | https://unblast.com/tumbler-bottle-mockup/ → creatoom | via Mockup World |
| Files | MD585_Free_Tumbler_Mockup.zip (85 MB), 4 PSDs | PSD | PSD |
| Resolution | 4000×3000 (all 4 checked) | 2000×2600 | 6000×4500 |
| Smart object | Yes, whole surface; metal colour editable | Yes | Yes |
| Shape fit | Straight tumbler with lid, no handle | Bottle, not tumbler | Tumbler |
| Verdict | **Use** | Exclude (wrong shape, Creatoom license not checked) | Exclude (sign-in, automation clause) |

### 5.3 Skateboard stickers

| Field | **Mockups Design Square Sticker Collection** (downloaded) | **Mockups Design Free Skateboard** (downloaded) | Mockups Design Flat Square Sticker | MockupNest laptop / rounded square stickers |
|---|---|---|---|---|
| Page | https://mockups-design.com/sticker-mockups-collection-square/ | https://mockups-design.com/free-skateboard-mockup/ | https://mockups-design.com/flat-square-sticker-mockup/ | https://mockupnest.com/free-laptop-sticker-mockup/ , /free-rounded-corner-psd-square-sticker-mockup/ |
| Files | MD860_Square_Sticker_Mockup.zip (63 MB), 5 shots | MD339_Free_Skateboard_Mockup.zip (115 MB), 7 PSDs | 3 PSDs | 163 MB / 136 MB (3 PSDs) |
| Resolution | 4000×3000 (all 5 checked) | 3000×2250 (4), 2250×3000 (2), 3000×3000 (1), all checked | not checked | 4500×3000 |
| Use | Sticker on its own, peel and angle shots | Deck with artwork; can show a sticker placed on a board | Flat lay | Sticker in context |
| Verdict | **Use** | **Use** for "on a skateboard" context shots | Backup | Backup |

Our sticker shapes are die-cut, not only square. The square packs prove the engine; die-cut outlines need a mask per sticker, which Studio can generate from the artwork alpha.

### 5.4 Phone case

| Candidate | Source | Resolution | Issue | Verdict |
|---|---|---|---|---|
| iPhone 17 Pro Custom Case | Mockup Cloud | 6000×4500 | Download needs sign-in (checked); automation clause | Exclude |
| iPhone case mockups | GraphicBurger | 4480×4480 | Older iPhone model; license not re-read | Not recommended |
| Free iPhone case | mrmockup (via Unblast) | not checked | License not verified | Not checked |
| Free phone case | graphicpear (via Unblast) | not checked | License not verified | Not checked |
| iPhone 15 Pro case | mockupbee (via Unblast) | n/a | Site returned 403 | Not assessed |

No clearly licensed, current-model, no-account phone case mockup was found. Mockups Design's "iPhone 18 Pro Max" item is a screen mockup, not a case. Recommendation: render phone cases from our own flat case template (the print file outline) with a simple 3D-look shading layer made in-house, or shoot one blank case. This is not a blocker for the Hawaiian pilot.

### 5.5 AirPods case

| Candidate | Source | Resolution | Issue | Verdict |
|---|---|---|---|---|
| AirPods 4 Custom Case | Mockup Cloud (River Visual), PSD 26.7 MB, 2 smart layers | 6000×4500 | Sign-in; automation clause; AirPods 4 shape differs from our gen 1/2 case | Exclude |
| Free Apple AirPods 2 | Unblast-hosted ZIP, credited to an outside designer | not checked | License owner unclear | Exclude |

Same recommendation as phone case: own photo or in-house render. Not a pilot blocker.

## 6. Downloaded files

All under `brand/mockup-assets/`. ZIPs are kept unopened as the original source files; each ZIP contains the creator's license PDF. A `LICENSE-SOURCE.md` next to each ZIP records the source page, license URL and download date. The folder's `.gitignore` keeps everything except those notes out of git.

| Path | Bytes | Source |
|---|---|---|
| ceramic-mug/mockups-design-glossy-white-ceramic-mug/MD1231_Clean_Mug_Mockup.zip | 229,974,087 | https://mockups-design.com/glossy-white-ceramic-mug-mockup/ |
| insulated-tumbler/mockups-design-free-tumbler/MD585_Free_Tumbler_Mockup.zip | 84,548,546 | https://mockups-design.com/free-tumbler-mockup/ |
| skateboard-stickers/mockups-design-square-sticker-collection/MD860_Square_Sticker_Mockup.zip | 63,013,069 | https://mockups-design.com/sticker-mockups-collection-square/ |
| skateboard-stickers/mockups-design-free-skateboard/MD339_Free_Skateboard_Mockup.zip | 114,512,481 | https://mockups-design.com/free-skateboard-mockup/ |

Not downloaded: MockupNest shirt (manual download needed, section 4.3), anything behind a sign-in, anything with unclear rights.

## 7. Rules for using these files in Studio

1. Keep source PSDs local or in private R2 only. Never commit them, never serve them from a public URL, never upload them to Shopify.
2. Only flattened rendered images leave Studio (to Shopify as product media, after review).
3. Do not offer the templates, or a tool that lets others make mockups from them, to customers or third parties.
4. Do not use the files to train AI models (MockupNest forbids it explicitly).
5. Record each template's source and license in `MockupTemplate` (proposed fields: `sourceUrl`, `licenseUrl`, `licenseNote`, `downloadedAt`), so each product image can be traced back.
6. Sharp cannot read layered PSDs. Before use, each chosen shot must be exported once (by hand, in Photoshop or Photopea) into a base image, a shadow/highlight layer and a displacement map, as described in `MOCKUP_RENDERING_DESIGN.md`. Exported layers are derived files under the same license and stay private too.
