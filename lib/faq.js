// Shown on the home page and mirrored in its FAQ structured data.
export const FAQ = [
  ['What is image metadata?', 'It is information saved inside an image file next to the picture itself. It can include the time and place a photo was taken, the camera and its serial number, the software used to edit it, captions and copyright. The most common kinds are EXIF, IPTC and XMP.'],
  ['How do I remove EXIF data and GPS location from a photo?', 'Open the photo in MetaLens, choose Remove all metadata, then save the image. To remove only the location, delete the GPS fields and keep the rest. This works for JPEG, PNG and WebP files.'],
  ['Are my photos uploaded to a server?', 'No. MetaLens reads and edits files inside your browser, so your photos stay on your device. Showing the map for a geotagged photo contacts OpenStreetMap with the coordinates, but never the image.'],
  ['Does removing metadata reduce image quality?', 'No. MetaLens rewrites only the metadata blocks and never re-encodes the pixels, so the picture stays exactly the same.'],
  ['Can MetaLens tell if an image was made with AI?', 'It can find traces that AI tools leave in a file, such as prompts, model names and C2PA Content Credentials. If a file has no traces, that does not prove the image is real, because metadata is easy to remove.'],
  ['Which image formats are supported?', 'MetaLens reads JPEG, PNG, WebP, HEIC, AVIF, TIFF, GIF, PSD, SVG and most camera RAW files, including DNG, CR2, CR3, NEF and ARW. Editing is available for JPEG, PNG and WebP.'],
];
