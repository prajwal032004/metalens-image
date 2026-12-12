import { SITE_URL } from '@/lib/site';

export const dynamic = 'force-static';

export default function sitemap() {
  return SITE_URL ? [{ url: `${SITE_URL}/` }] : [];
}
