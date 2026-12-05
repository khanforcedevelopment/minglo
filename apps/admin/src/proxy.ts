import { type NextRequest, NextResponse } from 'next/server';

/**
 * Sends anyone without an admin session cookie to the sign-in page. The
 * dashboard layout then checks the session with the API on every request.
 */
export function proxy(request: NextRequest) {
  if (request.nextUrl.pathname.startsWith('/login')) return NextResponse.next();
  if (!request.cookies.get('minglo_admin')?.value) {
    return NextResponse.redirect(new URL('/login', request.url));
  }
  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
