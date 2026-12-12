// Public address of the site, used for canonical, sitemap and share-image URLs.
// Vercel provides the production domain at build time; set NEXT_PUBLIC_SITE_URL for other hosts or a custom domain.
const raw = process.env.NEXT_PUBLIC_SITE_URL || process.env.VERCEL_PROJECT_PRODUCTION_URL || '';
export const SITE_URL = raw ? (/^https?:/.test(raw) ? raw : `https://${raw}`).replace(/\/+$/, '') : null;

export const SITE_NAME = 'MetaLens';
export const SITE_TITLE = 'Image Metadata Viewer, Editor & EXIF Remover | MetaLens';
export const SITE_DESCRIPTION = 'Free online EXIF viewer and metadata remover. See the GPS location, camera, edits and AI data hidden in a photo, then edit or erase it. No upload, no sign-up.';
