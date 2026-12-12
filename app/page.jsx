import App from '@/components/App';
import { FAQ } from '@/lib/faq';
import { VIDEO } from '@/lib/video';
import { SITE_DESCRIPTION, SITE_NAME, SITE_URL } from '@/lib/site';

const JSON_LD = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'WebApplication',
      name: SITE_NAME,
      description: SITE_DESCRIPTION,
      ...(SITE_URL && { url: `${SITE_URL}/`, image: `${SITE_URL}/opengraph-image.png` }),
      applicationCategory: 'MultimediaApplication',
      operatingSystem: 'Any',
      browserRequirements: 'Requires JavaScript',
      isAccessibleForFree: true,
      offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
      featureList: ['View EXIF, IPTC, XMP and ICC metadata', 'Edit metadata without re-encoding', 'Remove EXIF data and GPS location', 'Detect AI-generation metadata and C2PA Content Credentials'],
    },
    // Google needs absolute URLs for video results
    ...(SITE_URL ? [{
      '@type': 'VideoObject',
      name: VIDEO.title,
      description: VIDEO.description,
      thumbnailUrl: `${SITE_URL}${VIDEO.poster}`,
      contentUrl: `${SITE_URL}${VIDEO.src}`,
      uploadDate: VIDEO.uploadDate,
      duration: `PT${Math.round(VIDEO.duration)}S`,
    }] : []),
    {
      '@type': 'FAQPage',
      mainEntity: FAQ.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })),
    },
  ],
};

export default function Page() {
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(JSON_LD) }} />
      <App />
    </>
  );
}
