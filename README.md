# MetaLens

MetaLens shows you every piece of hidden data stored inside an image, and lets you edit it, delete it and save a clean copy.

It's a **frontend-only, static Next.js site**. All parsing, editing, hashing and forensic analysis happens in your browser, and no image is ever uploaded anywhere.

Open the built-in sample photo from the home page to try it without using one of your own.

## Run it

Requires **Node.js 18.18+** (Node 20 or 22 recommended).

```bash
npm install
npm run dev          # http://localhost:3000
```

### Static build (deploy anywhere)

```bash
npm run build        # outputs a fully static site to ./out
npm start            # serves ./out locally (uses `npx serve`)
```

You can upload the `out/` folder to any static host, such as Netlify, Vercel, GitHub Pages, Cloudflare Pages or S3.
Serve it over **HTTPS or localhost**: the SHA hashes use the Web Crypto API, which browsers only enable in secure contexts.
Opening `out/index.html` directly with `file://` won't work, because Next.js uses absolute `/_next/` asset paths.

### Site address (SEO)

Canonical, sitemap and share-image URLs use your production domain automatically on Vercel. On another host, or to choose a custom domain, set `NEXT_PUBLIC_SITE_URL=https://example.com` when you build.

## What it extracts

| Area | Details |
|---|---|
| **EXIF** | Every tag in IFD0, Exif SubIFD, Interop, IFD1 and SubIFDs, with type, tag ID and human-readable values |
| **GPS & geolocation** | All 22 GPS fields (always listed, with *Not present* when missing), decimal/DMS coordinates, an OpenStreetMap map with camera-direction compass, links to Google/Apple/OSM maps and Street View, and an opt-in street-address lookup |
| **Camera & device** | Make, model, owner, firmware, inferred device type (phone, camera, drone…) |
| **Serial numbers** | Body, lens and DNG serials, ImageUniqueID, XMP `aux:` serials and the MakerNote |
| **Lens & optics** | Lens make/model/spec, focal length, 35 mm equivalent, computed crop factor and field of view |
| **Exposure** | Shutter, aperture, ISO, program, metering, flash, white balance, computed EV/EV100, Lightroom adjustments |
| **Date & time** | All 12 EXIF/GPS time fields, XMP/IPTC/PNG/ICC/C2PA timestamps, file last-modified, inferred time zone, UTC capture time, and edit-delay detection |
| **IPTC** | IIM records (APP13, TIFF, PNG raw profiles) plus IPTC Core/Extension in XMP |
| **XMP** | Full RDF parser (including Extended XMP in JPEG), grouped by namespace, with the raw packet |
| **ICC profiles** | Header, every tag, description, copyright, gamut identification |
| **Photoshop** | All 8BIM image resources (resolution, quality, version info, thumbnail, IPTC digest…) |
| **Software & editing history** | Software tags, CreatorTool, document IDs, `xmpMM:History` timeline, Camera Raw settings, Meta/Facebook FBMD marker |
| **AI-generation** | IPTC DigitalSourceType, C2PA actions, A1111/Forge parameters (prompt, negative prompt, seed, sampler…), ComfyUI graphs, NovelAI/InvokeAI, 50+ generator names, weak heuristics |
| **C2PA / Content Credentials** | JUMBF parsing (JPEG APP11, PNG caBX, WebP, HEIF, JXL), CBOR claims, assertions, actions, ingredients, signer certificate subject/issuer/validity, and claim thumbnails |
| **Thumbnails & previews** | EXIF IFD1, Photoshop, MPF, C2PA, HEIF thumbnails, and a byte scan for any embedded JPEG (RAW previews). It also flags a thumbnail that doesn't match the image, which is a sign of cropping |
| **Structure** | JPEG segments, quantization-based quality estimate, subsampling, progressive scans; PNG chunks with CRC check, text chunks, APNG; WebP chunks and VP8X flags; GIF blocks; HEIF/AVIF box tree, items, codec properties |
| **RAW** | DNG, CR2, CR3, NEF, ARW, ORF, RW2, RAF, PEF, SRW and other TIFF-based formats: sub-images, CFA, black/white levels, color matrices, embedded previews |
| **Depth & auxiliary** | Google GDepth/GImage, Ultra HDR / Motion Photo container items, MPF disparity/gain maps, HEIF depth/alpha/Apple mattes and HDR gain maps |
| **Filesystem** | Name, extension vs. real format (catches renamed files), MIME, size, last modified |
| **Hashes** | MD5, SHA-1, SHA-256, SHA-384, SHA-512, CRC-32, plus perceptual aHash/dHash/pHash |
| **Forensics** | Error Level Analysis, noise residual and edge maps (with a before/after slider), RGB and luma histogram, dominant colors, sharpness, noise σ, entropy, clipping, hidden data appended after the image (ZIP/PDF/video signatures) |

## Editing (JPEG, PNG, WebP)

All edits are **lossless**: only metadata blocks are rewritten, and pixels are never re-encoded.

- Edit any EXIF/GPS field inline. Dropdowns cover enum fields such as Orientation and Flash, and a date picker covers date fields.
- Add new fields, including owner, serials, lens, dates and Windows XP tags.
- Set, change or remove GPS. You can paste coordinates or a Google Maps link, or use your current location.
- Delete single fields, a whole group (all GPS), or whole blocks (XMP, IPTC, ICC, C2PA, comments, thumbnail, trailing data, any APP segment or PNG chunk).
- Add or edit PNG text chunks and the JPEG comment.
- **Remove all metadata** in one click, optionally keeping the color profile and orientation.
- **Undo / Redo** with a clickable change history (Ctrl/⌘ Z, Ctrl/⌘ Shift Z).
- **Save** downloads the edited image with all changes embedded (Ctrl/⌘ S).
- **Export report** as JSON, CSV or text.

Other formats such as HEIC, TIFF and RAW are read-only.

## Keyboard shortcuts

`/` search · `Ctrl/⌘ Z` undo · `Ctrl/⌘ Shift Z` or `Ctrl/⌘ Y` redo · `Ctrl/⌘ S` save · `Esc` close dialogs

## Project layout

```
app/            Next.js App Router (layout, page, global styles)
components/     UI (App state, SiteNav, Hero, Workspace, Section, Blocks, Dialogs, Toasts)
public/         Hero scene, sample photo, promo video (video/), and the favicons of the linked sites
lib/            Pure JS parsers and writers. These have no dependencies, so you can reuse them anywhere.
  analyze.js      orchestrator → report
  tiff.js         EXIF/TIFF reader + writer
  jpeg.js png.js webp.js gif.js isobmff.js   container parsers/writers
  xmp.js iptc.js icc.js c2pa.js ai.js        metadata decoders
  edit.js         lossless editing operations
  forensics.js    canvas-based pixel analysis
  sections.js     report → UI sections + exporters
  apps.js         links to the other sites (navbar, home page, footer)
```

## Notes & limits

- Browsers don't expose a file's creation or access time, only last-modified.
- C2PA signatures are decoded and shown but not cryptographically validated. Use contentcredentials.org/verify for that.
- Invisible AI watermarks (such as SynthID) can't be read in a browser. Missing AI metadata doesn't prove an image is authentic.
- Chrome and Firefox can't display HEIC or RAW pixels. Metadata is still fully extracted, and the largest embedded preview is shown instead.
- Proprietary MakerNotes are shown raw rather than decoded.
- Animations use GSAP and respect `prefers-reduced-motion`.

## More tools from the same maker

| | Site | What it does |
|---|---|---|
| <img src="public/apps/billuxe.svg" width="32" alt=""> | [Billuxe](https://billuxe-website.vercel.app/) | Design and send invoices, quotes and receipts from sixty editable templates, with GST worked out as you type. |
| <img src="public/apps/utlio.svg" width="32" alt=""> | [Utlio](https://utilio-six.vercel.app/) | More than 1,500 free tools for PDFs, images, text, calculations and unit conversions, all in your browser. |
| <img src="public/apps/postcraft.svg" width="32" alt=""> | [Postcraft](https://postcraft-plum.vercel.app/) | Start from a template or your own HTML, preview it live, then send from Gmail, Outlook or any SMTP inbox. |
| <img src="public/apps/fontstudio.svg" width="32" alt=""> | [Font Studio](https://fontstudio-website.vercel.app/) | Upload a photo of your letters, fine-tune every curve and download a font you can install. |
| <img src="public/apps/crawlora.svg" width="32" alt=""> | [Crawlora](https://crawlora-website.vercel.app/) | Crawl any site, find technical SEO, speed and accessibility issues, and get a prioritised fix plan. |
| <img src="public/apps/compress.svg" width="32" alt=""> | [Compress Studio](https://compress-studio-pi.vercel.app/) | Shrink JPG, PNG, WebP, AVIF, MP4 and MOV files in your browser, with no upload and no watermark. |
