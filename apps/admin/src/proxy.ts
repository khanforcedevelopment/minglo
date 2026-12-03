import { type NextRequest, NextResponse } from 'next/server';
import { isDevPreviewAllowed } from './lib/access';

/** Blocks every dashboard route unless the local dev preview is explicitly enabled. */
export function proxy(request: NextRequest) {
  if (request.nextUrl.pathname.startsWith('/login')) return NextResponse.next();
  if (!isDevPreviewAllowed()) {
    return NextResponse.redirect(new URL('/login', request.url));
  }
  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
