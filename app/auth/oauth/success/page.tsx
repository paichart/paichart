import { redirect } from 'next/navigation';

/** Was the page after every sign-in (until v1.3.0). Kept for old links; how to connect is now the Get started panel and page. */
export default function OAuthSuccessPage() {
  redirect('/pov/list');
}
